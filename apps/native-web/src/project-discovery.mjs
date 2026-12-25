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

  const next = () => {
    active -= 1;
    const resume = queue.shift();
    if (resume) resume();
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
    }
    active += 1;
    try {
      return await task();
    } finally {
      next();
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
 * Safely stat a file without following symlinks on either parent or target.
 * @param {string} projectRoot
 * @param {<T>(task: () => Promise<T>) => Promise<T>} limiter
 * @returns {Promise<number>}
 */
async function readConversationMtimeMs(projectRoot, limiter) {
  const agentDir = path.join(projectRoot, "_agent");
  try {
    const agentStat = await limiter(() => fsp.lstat(agentDir));
    if (!agentStat.isDirectory() || agentStat.isSymbolicLink()) return 0;
    const convPath = path.join(agentDir, "assistant-conversation.v1.json");
    const convStat = await limiter(() => fsp.lstat(convPath));
    return convStat.isFile() && !convStat.isSymbolicLink() ? convStat.mtimeMs : 0;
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
  let primaryMtimeMs = 0;

  const stats = await Promise.all(
    manifests.map(async (manifest) => {
      try {
        const st = await limiter(() => fsp.lstat(path.join(projectRoot, manifest.name)));
        if (!st.isFile() || st.isSymbolicLink()) return { name: manifest.name, mtimeMs: 0 };
        return { name: manifest.name, mtimeMs: st.mtimeMs };
      } catch {
        return { name: manifest.name, mtimeMs: 0 };
      }
    }),
  );

  for (const item of stats) {
    if (item.mtimeMs > maxMtimeMs) maxMtimeMs = item.mtimeMs;
    if (item.name === primary.name) primaryMtimeMs = item.mtimeMs;
  }

  return { primaryName: primary.name, primaryMtimeMs, maxMtimeMs };
}

/**
 * Parse title and pageCount from a project's primary `.pptd` manifest.
 * A malformed manifest remains visible so it can be recovered.
 * @param {string} projectRoot
 * @param {string} primaryName
 * @param {<T>(task: () => Promise<T>) => Promise<T>} limiter
 */
async function readManifestMetadata(projectRoot, primaryName, limiter) {
  try {
    const raw = await limiter(() => fsp.readFile(path.join(projectRoot, primaryName), "utf8"));
    const deck = parseYaml(raw);
    return {
      title: typeof deck?.title === "string" ? deck.title : "",
      pageCount: Array.isArray(deck?.pages) ? deck.pages.length : 0,
    };
  } catch {
    return { title: "", pageCount: 0 };
  }
}

/**
 * @typedef {{
 *   dirMtimeMs: number,
 *   manifestMtimeMs: number,
 *   primaryManifestName: string,
 *   primaryManifestMtimeMs: number,
 *   conversationMtimeMs: number,
 *   hasManifestMetadata: boolean,
 *   title: string,
 *   pageCount: number,
 *   hasSize: boolean,
 *   sizeBytes: number,
 *   sizeComputedAt: number,
 * }} ProjectCacheEntry
 */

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
  /** @type {Map<string, Promise<Array<{ id: string, title: string, pageCount: number, path: string, group: string, updatedAt: number, sizeBytes: number }>>>} */
  const inFlight = new Map();
  let cacheGeneration = 0;

  /** @param {string} projectRoot */
  function invalidateProjectDiscoveryCache(projectRoot) {
    if (projectRoot) {
      projectCache.delete(path.resolve(projectRoot));
    }
    cacheGeneration += 1;
    inFlight.clear();
  }

  function clearProjectDiscoveryCache() {
    projectCache.clear();
    cacheGeneration += 1;
    inFlight.clear();
  }

  /**
   * @param {string} projectRoot
   * @param {ProjectCacheEntry | undefined} cached
   * @param {number} dirMtimeMs
   * @param {{ primaryName: string, primaryMtimeMs: number }} manifestInfo
   * @param {{ includeManifestMetadata: boolean, limiter: <T>(task: () => Promise<T>) => Promise<T> }} ctx
   */
  async function resolveProjectMetadata(projectRoot, cached, dirMtimeMs, manifestInfo, ctx) {
    if (
      cached &&
      cached.hasManifestMetadata &&
      cached.dirMtimeMs === dirMtimeMs &&
      cached.primaryManifestName === manifestInfo.primaryName &&
      cached.primaryManifestMtimeMs === manifestInfo.primaryMtimeMs
    ) {
      return { title: cached.title, pageCount: cached.pageCount, hasManifestMetadata: true };
    }
    if (!ctx.includeManifestMetadata) {
      return { title: "", pageCount: 0, hasManifestMetadata: false };
    }
    const meta = await readManifestMetadata(projectRoot, manifestInfo.primaryName, ctx.limiter);
    return { title: meta.title, pageCount: meta.pageCount, hasManifestMetadata: true };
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
      readConversationMtimeMs(projectRoot, ctx.limiter),
    ]);

    const dirMtimeMs = dirStat.mtimeMs || 0;
    const updatedAt = Math.max(manifestInfo.maxMtimeMs || dirMtimeMs, conversationMtimeMs);
    const cached = projectCache.get(cacheKey);

    const [meta, size] = await Promise.all([
      resolveProjectMetadata(projectRoot, cached, dirMtimeMs, manifestInfo, ctx),
      resolveProjectSize(projectRoot, cached, dirMtimeMs, manifestInfo.maxMtimeMs, conversationMtimeMs, ctx),
    ]);

    projectCache.set(cacheKey, {
      dirMtimeMs,
      manifestMtimeMs: manifestInfo.maxMtimeMs,
      primaryManifestName: manifestInfo.primaryName,
      primaryManifestMtimeMs: manifestInfo.primaryMtimeMs,
      conversationMtimeMs,
      hasManifestMetadata: meta.hasManifestMetadata,
      title: meta.title,
      pageCount: meta.pageCount,
      hasSize: size.hasSize,
      sizeBytes: size.sizeBytes,
      sizeComputedAt: size.sizeComputedAt,
    });

    return {
      id: candidate.name,
      title: ctx.includeManifestMetadata ? meta.title : "",
      pageCount: ctx.includeManifestMetadata ? meta.pageCount : 0,
      path: projectRoot,
      group: candidate.group,
      updatedAt,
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
    const key = `${cacheGeneration}|${path.resolve(workspaceRoot)}|s=${includeSize ? 1 : 0}|m=${includeManifestMetadata ? 1 : 0}`;
    const existing = inFlight.get(key);
    if (existing) return existing;

    const promise = scanWorkspace(workspaceRoot, opts).finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    });
    inFlight.set(key, promise);
    return promise;
  }

  return {
    discoverProjects,
    invalidateProjectDiscoveryCache,
    clearProjectDiscoveryCache,
  };
}
