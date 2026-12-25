import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";

const fsp = fs.promises;

const DEFAULT_DISCOVERY_CONCURRENCY = 12;
const DEFAULT_SIZE_TTL_MS = 8000;

/**
 * Bounded async concurrency limiter for non-reentrant leaf filesystem ops.
 * @param {number} maxConcurrency
 */
export function createConcurrencyLimiter(maxConcurrency = DEFAULT_DISCOVERY_CONCURRENCY) {
  const limit = Math.max(1, Math.floor(Number(maxConcurrency) || DEFAULT_DISCOVERY_CONCURRENCY));
  let active = 0;
  /** @type {Array<() => void>} */
  const queue = [];

  // A waiting task inherits the finished task's slot, so a caller arriving in between cannot exceed the limit.
  const release = () => {
    const resume = queue.shift();
    if (resume) resume();
    else active -= 1;
  };

  /**
   * @template T
   * @param {() => Promise<T>} task
   * @returns {Promise<T>}
   */
  return async function run(task) {
    if (active >= limit) {
      await new Promise((resolve) => {
        queue.push(() => resolve(undefined));
      });
    } else {
      active += 1;
    }
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/**
 * Run an async mapper over items with bounded concurrency, preserving order.
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} mapper
 * @returns {Promise<R[]>}
 */
async function mapBounded(items, concurrency, mapper) {
  if (!items.length) return [];
  const results = new Array(items.length);
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await mapper(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * Async recursive directory size calculation with bounded concurrency.
 * Symlinks are never followed so a linked cache cannot double-count or escape.
 * @param {string} root
 * @param {{ concurrency?: number, limiter?: <T>(task: () => Promise<T>) => Promise<T> }} [opts]
 * @returns {Promise<number>}
 */
export async function dirSizeBytes(root, opts = {}) {
  const concurrency = Math.max(1, Math.floor(Number(opts.concurrency) || DEFAULT_DISCOVERY_CONCURRENCY));
  const limiter = opts.limiter ?? createConcurrencyLimiter(concurrency);
  const pendingDirs = [root];
  let total = 0;

  /** @param {string} dir */
  const scanDir = async (dir) => {
    let entries;
    try {
      entries = await limiter(() => fsp.readdir(dir, { withFileTypes: true }));
    } catch {
      return;
    }
    /** @type {string[]} */
    const filePaths = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        pendingDirs.push(abs);
      } else if (entry.isFile()) {
        filePaths.push(abs);
      }
    }
    if (!filePaths.length) return;
    const sizes = await mapBounded(filePaths, concurrency, async (filePath) => {
      try {
        const st = await limiter(() => fsp.lstat(filePath));
        return st.isFile() && !st.isSymbolicLink() ? st.size : 0;
      } catch {
        return 0;
      }
    });
    for (const size of sizes) total += size;
  };

  while (pendingDirs.length > 0) {
    const batch = pendingDirs.splice(0, concurrency);
    await Promise.all(batch.map((dir) => scanDir(dir)));
  }

  return total;
}

/**
 * True when anything in the project changed at or after `cutoffMs`; the manifest alone misses page,
 * media and note edits. Synchronous so a caller can delete right after without a save slipping in.
 * Throws when part of the tree cannot be read, so a project that cannot be checked is kept.
 * @param {string} projectRoot
 * @param {number} cutoffMs
 */
export function projectChangedSince(projectRoot, cutoffMs) {
  // Snapshots are immutable and adding one updates the .versions directory itself.
  const versionsDir = path.join(projectRoot, ".versions");
  const pending = [projectRoot];
  for (let target = pending.pop(); target !== undefined; target = pending.pop()) {
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.mtimeMs >= cutoffMs) return true;
    if (!stat.isDirectory() || target === versionsDir) continue;
    for (const name of fs.readdirSync(target)) pending.push(path.join(target, name));
  }
  return false;
}

/**
 * Incremental saves leave the manifest untouched. Reuse page names, never their mtimes.
 * @param {string} projectRoot
 * @param {unknown[]} pages
 * @param {{ concurrency: number, limiter: <T>(task: () => Promise<T>) => Promise<T> }} ctx
 * @returns {Promise<number>}
 */
async function latestDeckWriteMs(projectRoot, pages, ctx) {
  const paths = [path.join(".versions", "manifest.json"), ...pages];
  const times = await mapBounded(paths, ctx.concurrency, (rel) => readProjectMtimeMs(projectRoot, rel, ctx.limiter));
  return times.reduce((latest, time) => Math.max(latest, time), 0);
}

/**
 * @param {string} projectRoot
 * @param {unknown} rel
 * @param {<T>(task: () => Promise<T>) => Promise<T>} limiter
 */
async function readProjectMtimeMs(projectRoot, rel, limiter) {
  if (typeof rel !== "string") return 0;
  const file = path.resolve(projectRoot, rel);
  const root = path.resolve(projectRoot);
  if (!file.startsWith(root + path.sep)) return 0;
  try {
    let parent = root;
    for (const segment of path.relative(root, file).split(path.sep).slice(0, -1)) {
      parent = path.join(parent, segment);
      if (!(await limiter(() => fsp.lstat(parent))).isDirectory()) return 0;
    }
    const stat = await limiter(() => fsp.lstat(file));
    return stat.isFile() ? stat.mtimeMs : 0;
  } catch {
    return 0;
  }
}

/**
 * Inspect manifest files in a project directory without following symlinks.
 * @param {string} projectRoot
 * @param {import("node:fs").Dirent[]} manifests
 * @param {<T>(task: () => Promise<T>) => Promise<T>} limiter
 */
async function statManifests(projectRoot, manifests, limiter) {
  const primary = manifests.find((file) => file.name === "deck.pptd") || manifests[0];
  let maxMtimeMs = 0;
  let primarySignature = "";

  const stats = await Promise.all(
    manifests.map(async (manifest) => {
      try {
        const st = await limiter(() => fsp.lstat(path.join(projectRoot, manifest.name)));
        if (!st.isFile() || st.isSymbolicLink()) return { name: manifest.name, mtimeMs: 0, signature: "" };
        // mtime alone misses rewrites within one clock tick and copies that preserve it.
        const signature = [st.ino, st.size, st.mtimeMs, st.ctimeMs].join(":");
        return { name: manifest.name, mtimeMs: st.mtimeMs, signature };
      } catch {
        return { name: manifest.name, mtimeMs: 0, signature: "" };
      }
    }),
  );

  for (const item of stats) {
    if (item.mtimeMs > maxMtimeMs) maxMtimeMs = item.mtimeMs;
    if (item.name === primary.name) primarySignature = item.signature;
  }

  return { primaryName: primary.name, primarySignature, maxMtimeMs };
}

/**
 * Parse title and page paths from a project's primary `.pptd` manifest.
 * A malformed manifest remains visible so it can be recovered; `readable` is false when the file
 * could not be read at all, which says nothing about its content.
 * @param {string} projectRoot
 * @param {string} primaryName
 * @param {<T>(task: () => Promise<T>) => Promise<T>} limiter
 */
async function readManifestMetadata(projectRoot, primaryName, limiter) {
  let raw;
  try {
    raw = await limiter(() => fsp.readFile(path.join(projectRoot, primaryName), "utf8"));
  } catch {
    return { title: "", pages: [], readable: false };
  }
  try {
    const deck = parseYaml(raw);
    return {
      title: typeof deck?.title === "string" ? deck.title : "",
      pages: Array.isArray(deck?.pages) ? deck.pages : [],
      readable: true,
    };
  } catch {
    return { title: "", pages: [], readable: true };
  }
}

/**
 * @typedef {{
 *   dirMtimeMs: number,
 *   manifestMtimeMs: number,
 *   primaryManifestName: string,
 *   primaryManifestSignature: string,
 *   conversationMtimeMs: number,
 *   hasManifestMetadata: boolean,
 *   title: string,
 *   pages: unknown[],
 *   hasSize: boolean,
 *   sizeBytes: number,
 *   sizeComputedAt: number,
 * }} ProjectCacheEntry
 */

/** @typedef {{ id: string, title: string, pageCount: number, path: string, group: string, updatedAt: number, sizeBytes: number }} DiscoveredProject */

/**
 * Create an async, cached, coalesced project discovery service.
 * @param {{
 *   dataRoot: string,
 *   repoRoot: string,
 *   defaultConcurrency?: number,
 *   defaultSizeTtlMs?: number,
 * }} config
 */
export function createProjectDiscovery(config) {
  const {
    dataRoot,
    repoRoot,
    defaultConcurrency = DEFAULT_DISCOVERY_CONCURRENCY,
    defaultSizeTtlMs = DEFAULT_SIZE_TTL_MS,
  } = config;

  /** @type {Map<string, ProjectCacheEntry>} */
  const projectCache = new Map();
  /** @type {Map<string, { running: Promise<DiscoveredProject[]>, next: Promise<DiscoveredProject[]> | null }>} */
  const scans = new Map();

  /** @param {string} projectRoot */
  function invalidateProjectDiscoveryCache(projectRoot) {
    projectCache.delete(path.resolve(projectRoot));
  }

  function clearProjectDiscoveryCache() {
    projectCache.clear();
  }

  /**
   * @param {string} projectRoot
   * @param {ProjectCacheEntry | undefined} cached
   * @param {number} dirMtimeMs
   * @param {{ primaryName: string, primarySignature: string }} manifestInfo
   * @param {{ includeManifestMetadata: boolean, limiter: <T>(task: () => Promise<T>) => Promise<T> }} ctx
   */
  async function resolveProjectMetadata(projectRoot, cached, dirMtimeMs, manifestInfo, ctx) {
    if (
      cached &&
      cached.hasManifestMetadata &&
      cached.dirMtimeMs === dirMtimeMs &&
      cached.primaryManifestName === manifestInfo.primaryName &&
      manifestInfo.primarySignature &&
      cached.primaryManifestSignature === manifestInfo.primarySignature
    ) {
      return { title: cached.title, pages: cached.pages, hasManifestMetadata: true };
    }
    if (!ctx.includeManifestMetadata) {
      return { title: "", pages: [], hasManifestMetadata: false };
    }
    const meta = await readManifestMetadata(projectRoot, manifestInfo.primaryName, ctx.limiter);
    return { title: meta.title, pages: meta.pages, hasManifestMetadata: meta.readable };
  }

  /**
   * @param {string} projectRoot
   * @param {ProjectCacheEntry | undefined} cached
   * @param {number} dirMtimeMs
   * @param {number} manifestMtimeMs
   * @param {number} conversationMtimeMs
   * @param {{ includeSize: boolean, sizeTtlMs: number, concurrency: number, limiter: <T>(task: () => Promise<T>) => Promise<T> }} ctx
   */
  async function resolveProjectSize(projectRoot, cached, dirMtimeMs, manifestMtimeMs, conversationMtimeMs, ctx) {
    const now = Date.now();
    if (
      cached &&
      cached.hasSize &&
      cached.dirMtimeMs === dirMtimeMs &&
      cached.manifestMtimeMs === manifestMtimeMs &&
      cached.conversationMtimeMs === conversationMtimeMs &&
      now - cached.sizeComputedAt < ctx.sizeTtlMs
    ) {
      return { sizeBytes: cached.sizeBytes, hasSize: true, sizeComputedAt: cached.sizeComputedAt };
    }
    if (!ctx.includeSize) {
      return { sizeBytes: 0, hasSize: false, sizeComputedAt: 0 };
    }
    const sizeBytes = await dirSizeBytes(projectRoot, { concurrency: ctx.concurrency, limiter: ctx.limiter });
    return { sizeBytes, hasSize: true, sizeComputedAt: Date.now() };
  }

  /**
   * @param {{ root: string, group: string, name: string }} candidate
   * @param {{ includeSize: boolean, includeManifestMetadata: boolean, sizeTtlMs: number, concurrency: number, limiter: <T>(task: () => Promise<T>) => Promise<T> }} ctx
   */
  async function inspectProject(candidate, ctx) {
    const projectRoot = path.join(candidate.root, candidate.name);
    const cacheKey = path.resolve(projectRoot);

    let dirStat;
    let files;
    try {
      [dirStat, files] = await Promise.all([
        ctx.limiter(() => fsp.lstat(projectRoot)),
        ctx.limiter(() => fsp.readdir(projectRoot, { withFileTypes: true })),
      ]);
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return null;
    } catch {
      projectCache.delete(cacheKey);
      return null;
    }

    const manifests = files.filter((file) => file.isFile() && file.name.endsWith(".pptd"));
    if (!manifests.length) {
      projectCache.delete(cacheKey);
      return null;
    }

    const [manifestInfo, conversationMtimeMs] = await Promise.all([
      statManifests(projectRoot, manifests, ctx.limiter),
      readProjectMtimeMs(projectRoot, "_agent/assistant-conversation.v1.json", ctx.limiter),
    ]);

    const dirMtimeMs = dirStat.mtimeMs || 0;
    const cached = projectCache.get(cacheKey);

    const [meta, size] = await Promise.all([
      resolveProjectMetadata(projectRoot, cached, dirMtimeMs, manifestInfo, ctx),
      resolveProjectSize(projectRoot, cached, dirMtimeMs, manifestInfo.maxMtimeMs, conversationMtimeMs, ctx),
    ]);

    const deckWriteMs = await latestDeckWriteMs(projectRoot, meta.pages, ctx);
    projectCache.set(cacheKey, {
      dirMtimeMs,
      manifestMtimeMs: manifestInfo.maxMtimeMs,
      primaryManifestName: manifestInfo.primaryName,
      primaryManifestSignature: manifestInfo.primarySignature,
      conversationMtimeMs,
      hasManifestMetadata: meta.hasManifestMetadata,
      title: meta.title,
      pages: meta.pages,
      hasSize: size.hasSize,
      sizeBytes: size.sizeBytes,
      sizeComputedAt: size.sizeComputedAt,
    });

    return {
      id: candidate.name,
      title: ctx.includeManifestMetadata ? meta.title : "",
      pageCount: ctx.includeManifestMetadata ? meta.pages.length : 0,
      path: projectRoot,
      group: candidate.group,
      updatedAt: Math.max(manifestInfo.maxMtimeMs || dirMtimeMs, conversationMtimeMs, deckWriteMs),
      sizeBytes: ctx.includeSize ? size.sizeBytes : 0,
    };
  }

  /**
   * @param {string} [workspaceRoot]
   * @param {{
   *   includeSize?: boolean,
   *   includeManifestMetadata?: boolean,
   *   concurrency?: number,
   *   sizeTtlMs?: number,
   * }} [opts]
   */
  async function scanWorkspace(workspaceRoot = dataRoot, opts = {}) {
    const includeSize = opts.includeSize !== false;
    const includeManifestMetadata = opts.includeManifestMetadata !== false;
    const concurrency = Math.max(1, Math.floor(Number(opts.concurrency) || defaultConcurrency));
    const sizeTtlMs = Math.max(0, Number(opts.sizeTtlMs ?? defaultSizeTtlMs));
    const limiter = createConcurrencyLimiter(concurrency);

    const fixturesDir = path.join(workspaceRoot === dataRoot ? repoRoot : workspaceRoot, "fixtures");
    const outputDir = path.join(workspaceRoot, "output");
    const scanRoots = [
      { root: fixturesDir, group: "fixture" },
      { root: outputDir, group: "generated" },
      { root: path.join(outputDir, "dsh-slices"), group: "generated" },
    ];

    /** @type {Array<{ root: string, group: string, name: string }>} */
    const candidates = [];
    for (const { root, group } of scanRoots) {
      let entries;
      try {
        const rootStat = await limiter(() => fsp.lstat(root));
        if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) continue;
        entries = await limiter(() => fsp.readdir(root, { withFileTypes: true }));
      } catch {
        continue;
      }
      for (const entry of entries) {
        // Dirent checks do not follow a project-directory symlink.
        if (!entry.isDirectory()) continue;
        candidates.push({ root, group, name: entry.name });
      }
    }

    const ctx = { includeSize, includeManifestMetadata, sizeTtlMs, concurrency, limiter };
    const results = await mapBounded(candidates, concurrency, (candidate) => inspectProject(candidate, ctx));

    const scannedRoots = new Set(scanRoots.map(({ root }) => path.resolve(root)));
    const present = new Set(candidates.map(({ root, name }) => path.resolve(root, name)));
    for (const cachedRoot of projectCache.keys()) {
      if (scannedRoots.has(path.dirname(cachedRoot)) && !present.has(cachedRoot)) projectCache.delete(cachedRoot);
    }
    return results.filter((project) => project !== null);
  }

  /**
   * @param {string} [workspaceRoot]
   * @param {{
   *   includeSize?: boolean,
   *   includeManifestMetadata?: boolean,
   *   concurrency?: number,
   *   sizeTtlMs?: number,
   * }} [opts]
   */
  function discoverProjects(workspaceRoot = dataRoot, opts = {}) {
    const includeSize = opts.includeSize !== false;
    const includeManifestMetadata = opts.includeManifestMetadata !== false;
    const key = JSON.stringify([path.resolve(workspaceRoot), includeSize, includeManifestMetadata, opts.sizeTtlMs]);

    const startScan = () => {
      /** @type {{ running: Promise<DiscoveredProject[]>, next: Promise<DiscoveredProject[]> | null }} */
      const scan = { running: scanWorkspace(workspaceRoot, opts), next: null };
      scans.set(key, scan);
      const settle = () => {
        if (scans.get(key) === scan && !scan.next) scans.delete(key);
      };
      scan.running.then(settle, settle);
      return scan.running;
    };

    const current = scans.get(key);
    if (!current) return startScan();
    // The running scan may already be past a project that changed before this call, so late callers
    // share one follow-up scan instead of joining it.
    current.next ??= current.running.then(startScan, startScan);
    return current.next;
  }

  return {
    discoverProjects,
    invalidateProjectDiscoveryCache,
    clearProjectDiscoveryCache,
  };
}
