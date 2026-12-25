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
 * @typedef {{
 *   get: (projectRoot: string, versionId: string, meta?: Pick<VersionSummaryMeta, "createdAt" | "revision">) => { hit: boolean, cover: unknown },
 *   set: (projectRoot: string, versionId: string, meta: Pick<VersionSummaryMeta, "createdAt" | "revision"> | undefined, cover: unknown) => void,
 *   deleteProject: (projectRoot: string) => void,
 *   clear: () => void,
 *   readonly size: number,
 * }} VersionCoverCache
 */

/**
 * Bounded LRU cache for immutable snapshot cover render models, keyed by
 * `(projectRoot, versionId)`. Never stores live mutable project state.
 *
 * @param {number} [maxEntries]
 * @returns {VersionCoverCache}
 */
export function createVersionCoverCache(maxEntries = DEFAULT_VERSION_COVER_CACHE_MAX) {
  const limit = Math.max(1, Math.floor(maxEntries));
  /** @type {Map<string, { createdAt?: string, revision?: string, cover: unknown }>} */
  const entries = new Map();

  /** @param {string} projectRoot @param {string} versionId */
  const keyFor = (projectRoot, versionId) => `${path.resolve(projectRoot)}\0${versionId}`;

  return {
    get(projectRoot, versionId, meta) {
      const key = keyFor(projectRoot, versionId);
      const cached = entries.get(key);
      if (!cached) return { hit: false, cover: null };
      if (meta && (cached.createdAt !== meta.createdAt || cached.revision !== meta.revision)) {
        entries.delete(key);
        return { hit: false, cover: null };
      }
      entries.delete(key);
      entries.set(key, cached);
      return { hit: true, cover: cached.cover };
    },
    set(projectRoot, versionId, meta, cover) {
      const key = keyFor(projectRoot, versionId);
      entries.delete(key);
      entries.set(key, {
        createdAt: meta?.createdAt,
        revision: meta?.revision,
        cover,
      });
      while (entries.size > limit) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    deleteProject(projectRoot) {
      const prefix = `${path.resolve(projectRoot)}\0`;
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * Build the `GET /api/versions` payload using cover-only loading, a bounded
 * per-snapshot cover cache, and persisted manifest revisions (falling back to
 * disk hashing only for a legacy latest snapshot that lacks `revision`).
 *
 * @template TSession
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
  const versionList = native.store.listVersions(projectRoot);
  /** @type {VersionSummaryEntry[]} */
  const versions = versionList.map((v) => {
    try {
      const cached = coverCache.get(projectRoot, v.id, v);
      let cover = cached.cover;
      if (!cached.hit) {
        const versionRoot = native.store.versionDir(projectRoot, v.id);
        const preview = native.canvas.openSession(versionRoot, {
          allowedControlIds: [],
          maxPages: 1,
        });
        cover = native.canvas.renderCoverPage(preview);
        coverCache.set(projectRoot, v.id, v, cover);
      }
      return {
        ...v,
        thumbs: cover ? [cover] : [],
      };
    } catch {
      return v;
    }
  });

  const latest = versionList.at(-1);
  let latestRevision = latest?.revision;
  if (latest && !latestRevision) {
    try {
      latestRevision = computeDiskRevision(native.store.versionDir(projectRoot, latest.id));
    } catch {
      latestRevision = undefined;
    }
  }
  const currentVersionId = latest && latestRevision === liveRevision ? latest.id : undefined;
  return { versions, currentVersionId };
}
