import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DISK_REVISION_GUARD_MS = 50;
const DISK_REVISION_CACHE_MAX = 64;

/**
 * @typedef {{ kind: "file" | "symlink", bytes: Buffer, ino: number, size: number, mtimeMs: number, ctimeMs: number }} DiskRevisionEntry
 */

/**
 * Per-project cached file entries for `projectDiskRevision`.
 * Keyed by resolved root directory -> Map<rel, DiskRevisionEntry>.
 * @type {Map<string, Map<string, DiskRevisionEntry>>}
 */
const diskRevisionCache = new Map();

/**
 * @param {any} native
 * @param {string} root
 */
export function invalidateProjectCaches(native, root) {
  const resolved = path.resolve(root);
  diskRevisionCache.delete(resolved);
  native?.pptd?.invalidateProjectSaveCache?.(resolved);
}

/**
 * @param {string} a
 * @param {string} b
 */
function compareRelPaths(a, b) {
  if (a === b) return 0;
  const aParts = a.split(path.sep);
  const bParts = b.split(path.sep);
  const len = Math.min(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    if (aParts[i] !== bParts[i]) return aParts[i] < bParts[i] ? -1 : 1;
  }
  return aParts.length - bParts.length;
}

/**
 * @param {Map<string, DiskRevisionEntry>} entriesMap
 */
function hashDiskRevisionEntries(entriesMap) {
  const rels = Array.from(entriesMap.keys()).sort(compareRelPaths);
  const hash = crypto.createHash("sha256");
  for (const rel of rels) {
    const file = entriesMap.get(rel);
    if (!file) continue;
    hash.update(file.kind).update("\0").update(rel).update("\0").update(file.bytes).update("\0");
  }
  return hash.digest("hex");
}

/**
 * @param {string} root
 * @param {{ bypassCache?: boolean }} [options]
 */
export function projectDiskRevision(root, { bypassCache = false } = {}) {
  const resolved = path.resolve(root);
  const prevCache = bypassCache ? null : (diskRevisionCache.get(resolved) ?? null);
  /** @type {Map<string, DiskRevisionEntry>} */
  const nextCache = new Map();
  const now = Date.now();
  /**
   * @param {string} dir
   * @param {string} [rel]
   */
  const visit = (dir, rel = "") => {
    for (const name of fs.readdirSync(dir).sort()) {
      if (!rel && (name === ".versions" || name === "_agent")) continue;
      const abs = path.join(dir, name);
      const nextRel = rel ? path.join(rel, name) : name;
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) {
        nextCache.set(nextRel, {
          kind: "symlink",
          bytes: Buffer.from(fs.readlinkSync(abs)),
          ino: st.ino,
          size: st.size,
          mtimeMs: st.mtimeMs,
          ctimeMs: st.ctimeMs,
        });
      } else if (st.isDirectory()) {
        visit(abs, nextRel);
      } else if (st.isFile() && (name.endsWith(".pptd") || name.endsWith(".page"))) {
        const cached = prevCache?.get(nextRel);
        const withinGuardWindow = now - st.mtimeMs < DISK_REVISION_GUARD_MS;
        const canReuse =
          cached &&
          cached.kind === "file" &&
          !withinGuardWindow &&
          cached.ino === st.ino &&
          cached.size === st.size &&
          cached.mtimeMs === st.mtimeMs &&
          cached.ctimeMs === st.ctimeMs;
        const bytes = canReuse ? cached.bytes : fs.readFileSync(abs);
        nextCache.set(nextRel, {
          kind: "file",
          bytes,
          ino: st.ino,
          size: st.size,
          mtimeMs: st.mtimeMs,
          ctimeMs: st.ctimeMs,
        });
      }
    }
  };
  visit(resolved);
  if (!bypassCache) {
    diskRevisionCache.delete(resolved);
    diskRevisionCache.set(resolved, nextCache);
    if (diskRevisionCache.size > DISK_REVISION_CACHE_MAX) {
      const oldestKey = diskRevisionCache.keys().next().value;
      if (oldestKey !== undefined) diskRevisionCache.delete(oldestKey);
    }
  }
  return hashDiskRevisionEntries(nextCache);
}

/**
 * @param {string} root
 * @param {{ written?: Array<{ rel: string, bytes: Buffer, ino: number, size: number, mtimeMs: number, ctimeMs: number }> } | null | undefined} saveResult
 */
export function updateDiskRevisionCacheAfterSave(root, saveResult) {
  const resolved = path.resolve(root);
  const cached = diskRevisionCache.get(resolved);
  if (!cached || !saveResult || !Array.isArray(saveResult.written)) {
    return projectDiskRevision(resolved);
  }
  for (const file of saveResult.written) {
    cached.set(file.rel, {
      kind: "file",
      bytes: file.bytes,
      ino: file.ino,
      size: file.size,
      mtimeMs: file.mtimeMs,
      ctimeMs: file.ctimeMs,
    });
  }
  return hashDiskRevisionEntries(cached);
}
