import fs from "node:fs";
import path from "node:path";

export const DEFAULT_VERSION_COVER_CACHE_MAX = 256;

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   createdAt: string,
 *   note?: string,
 *   revision?: string,
 *   assistantRequestId?: string,
 *   assistantOutcome?: "applied" | "restored" | "unchanged",
 * }} VersionSummaryMeta
 *
 * @typedef {VersionSummaryMeta & { thumbs?: unknown[] }} VersionSummaryEntry
 *
 * @typedef {{ files: string[], stamp: string, cover: unknown, revision: string }} CachedCover
 *
 * @typedef {{
 *   get: (versionRoot: string) => CachedCover | undefined,
 *   set: (versionRoot: string, entry: CachedCover) => void,
 *   readonly size: number,
 * }} VersionCoverCache
 */

/**
 * Bounded LRU cache of snapshot cover render models, keyed by snapshot directory.
 *
 * @param {number} [maxEntries]
 * @returns {VersionCoverCache}
 */
export function createVersionCoverCache(maxEntries = DEFAULT_VERSION_COVER_CACHE_MAX) {
  const limit = Math.max(1, Math.floor(maxEntries));
  /** @type {Map<string, CachedCover>} */
  const entries = new Map();
  return {
    get(versionRoot) {
      const cached = entries.get(versionRoot);
      if (!cached) return undefined;
      entries.delete(versionRoot);
      entries.set(versionRoot, cached);
      return cached;
    },
    set(versionRoot, entry) {
      entries.delete(versionRoot);
      entries.set(versionRoot, entry);
      for (const oldest of entries.keys()) {
        if (entries.size <= limit) break;
        entries.delete(oldest);
      }
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * Identity of the files a cover was rendered from. A snapshot is meant to be immutable, but `.versions/` can still
 * be edited, deleted or replaced by hand.
 * @param {string[]} files
 */
function filesStamp(files) {
  return files
    .map((file) => {
      const st = fs.lstatSync(file);
      return [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(":");
    })
    .join("|");
}

/**
 * A snapshot must not be redirected through a linked `.versions/` or `vN/`, the same rule snapshot media follows.
 * @param {string} versionRoot
 */
function assertSnapshotRoot(versionRoot) {
  for (const dir of [path.dirname(versionRoot), versionRoot]) {
    if (!fs.lstatSync(dir).isDirectory()) throw new Error(`version is not a snapshot directory: ${versionRoot}`);
  }
}

/**
 * Build the `GET /api/versions` payload. Every version carries its cover only; `GET /api/versions/:id` returns the
 * whole deck. The latest snapshot is always hashed from disk, because `currentVersionId` tells the user that the
 * live deck can be restored from it.
 *
 * @template {{ project: { manifestPath: string, rootDir: string, pages: Array<{ path: string }> } }} TSession
 * @param {{
 *   native: {
 *     store: {
 *       listVersions: (root: string) => VersionSummaryMeta[],
 *       versionDir: (root: string, id: string) => string,
 *     },
 *     canvas: {
 *       openSession: (source: string, opts?: { allowedControlIds?: string[], maxPages?: number }) => TSession,
 *       renderCoverPage: (session: TSession) => unknown,
 *     },
 *   },
 *   projectRoot: string,
 *   liveRevision: string,
 *   coverCache: VersionCoverCache,
 *   computeDiskRevision: (root: string) => string,
 * }} params
 * @returns {{ versions: VersionSummaryEntry[], currentVersionId: string | undefined }}
 */
export function buildVersionSummaries({ native, projectRoot, liveRevision, coverCache, computeDiskRevision }) {
  /** @param {string} versionRoot @param {string | undefined} savedRevision @returns {CachedCover} */
  const coverOf = (versionRoot, savedRevision) => {
    const cached = coverCache.get(versionRoot);
    try {
      if (cached && filesStamp(cached.files) === cached.stamp) return cached;
    } catch {
      // A file the cover came from is gone; loading the snapshot again decides whether it is still readable.
    }
    const session = native.canvas.openSession(versionRoot, { allowedControlIds: [], maxPages: 1 });
    const { manifestPath, pages } = session.project;
    const files = [versionRoot, manifestPath, ...pages.map((page) => path.resolve(versionRoot, page.path))];
    const entry = {
      files,
      stamp: filesStamp(files),
      cover: native.canvas.renderCoverPage(session),
      revision: savedRevision ?? computeDiskRevision(versionRoot),
    };
    coverCache.set(versionRoot, entry);
    return entry;
  };

  const versionList = native.store.listVersions(projectRoot);
  const latestId = versionList.at(-1)?.id;
  const versions = versionList.map((v) => {
    try {
      const versionRoot = native.store.versionDir(projectRoot, v.id);
      assertSnapshotRoot(versionRoot);
      const { cover, revision } = coverOf(versionRoot, v.revision);
      return {
        ...v,
        thumbs: cover ? [cover] : [],
        revision: v.id === latestId ? computeDiskRevision(versionRoot) : (v.revision ?? revision),
      };
    } catch {
      return v;
    }
  });

  const latest = versions.at(-1);
  // Without a cover the snapshot could not be read, and its recorded revision proves nothing.
  const currentVersionId = latest && "thumbs" in latest && latest.revision === liveRevision ? latest.id : undefined;
  return { versions, currentVersionId };
}
