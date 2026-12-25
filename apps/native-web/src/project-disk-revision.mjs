import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileStamp, stampProvesUnchanged } from "@open-slidestudio/pptd-v2";

const DISK_REVISION_CACHE_MAX_ROOTS = 64;
const DISK_REVISION_CACHE_MAX_BYTES = 64 * 1024 * 1024;

/** @typedef {import("@open-slidestudio/pptd-v2").FileStamp} FileStamp */
/** @typedef {{ kind: "file" | "symlink", bytes: Buffer, stamp?: FileStamp }} DiskRevisionEntry */

/** @type {Map<string, Map<string, DiskRevisionEntry>>} */
const diskRevisionCache = new Map();

/** @param {Map<string, DiskRevisionEntry>} entries */
function cachedByteLength(entries) {
  let total = 0;
  for (const entry of entries.values()) total += entry.bytes.length;
  return total;
}

/**
 * @param {string} resolvedRoot
 * @param {Map<string, DiskRevisionEntry>} entries
 */
function rememberEntries(resolvedRoot, entries) {
  diskRevisionCache.delete(resolvedRoot);
  diskRevisionCache.set(resolvedRoot, entries);
  let bytes = 0;
  for (const cached of diskRevisionCache.values()) bytes += cachedByteLength(cached);
  for (const [root, cached] of diskRevisionCache) {
    if (root === resolvedRoot) break;
    if (diskRevisionCache.size <= DISK_REVISION_CACHE_MAX_ROOTS && bytes <= DISK_REVISION_CACHE_MAX_BYTES) break;
    bytes -= cachedByteLength(cached);
    diskRevisionCache.delete(root);
  }
}

/**
 * @param {any} native
 * @param {string} root
 */
export function invalidateProjectCaches(native, root) {
  const resolved = path.resolve(root);
  diskRevisionCache.delete(resolved);
  native?.pptd?.invalidateProjectSaveCache?.(resolved);
}

/** @param {Map<string, DiskRevisionEntry>} entries in directory-walk order */
function hashDiskRevisionEntries(entries) {
  const hash = crypto.createHash("sha256");
  for (const [rel, file] of entries) {
    hash.update(file.kind).update("\0").update(rel).update("\0").update(file.bytes).update("\0");
  }
  return hash.digest("hex");
}

/**
 * Content hash of every manifest and page file under a project root.
 * @param {string} root
 * @param {{ bypassCache?: boolean }} [options]
 */
export function projectDiskRevision(root, { bypassCache = false } = {}) {
  const resolved = path.resolve(root);
  const previous = bypassCache ? undefined : diskRevisionCache.get(resolved);
  /** @type {Map<string, DiskRevisionEntry>} */
  const entries = new Map();
  /**
   * @param {string} dir
   * @param {string} [rel]
   */
  const visit = (dir, rel = "") => {
    for (const name of fs.readdirSync(dir).sort()) {
      if (!rel && (name === ".versions" || name === "_agent")) continue;
      const abs = path.join(dir, name);
      const nextRel = rel ? path.join(rel, name) : name;
      const observedAt = Date.now();
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) {
        entries.set(nextRel, { kind: "symlink", bytes: Buffer.from(fs.readlinkSync(abs)) });
      } else if (st.isDirectory()) {
        visit(abs, nextRel);
      } else if (st.isFile() && (name.endsWith(".pptd") || name.endsWith(".page"))) {
        const cached = previous?.get(nextRel);
        entries.set(
          nextRel,
          cached && stampProvesUnchanged(cached.stamp, st)
            ? cached
            : { kind: "file", bytes: fs.readFileSync(abs), stamp: fileStamp(st, observedAt) },
        );
      }
    }
  };
  visit(resolved);
  if (!bypassCache) rememberEntries(resolved, entries);
  return hashDiskRevisionEntries(entries);
}

/**
 * Revision after a save, derived from the entries read by the pre-save conflict check. Files another writer
 * touches meanwhile stay out of this revision, so the next check still reports them as a conflict.
 * @param {string} root
 * @param {import("@open-slidestudio/pptd-v2").SaveProjectResult} saveResult
 */
export function updateDiskRevisionCacheAfterSave(root, saveResult) {
  const resolved = path.resolve(root);
  const cached = diskRevisionCache.get(resolved);
  // A path the walk did not record under the same name (a new page, another extension, a differently cased or
  // linked directory) may be hashed differently or not at all; only the walk can say.
  if (!cached || saveResult.written.some((file) => cached.get(file.rel)?.kind !== "file")) {
    return projectDiskRevision(resolved);
  }
  const entries = new Map(cached);
  for (const { rel, bytes, stamp } of saveResult.written) entries.set(rel, { kind: "file", bytes, stamp });
  rememberEntries(resolved, entries);
  return hashDiskRevisionEntries(entries);
}

/**
 * Newest write to a deck's pages or version list. Saves leave an unchanged manifest alone, so its mtime does not
 * show that the deck is in use.
 * @param {string} root
 * @param {unknown} pages page paths as listed by the manifest
 */
export function latestDeckWriteMs(root, pages) {
  const resolved = path.resolve(root);
  let latest = 0;
  for (const rel of [path.join(".versions", "manifest.json"), ...(Array.isArray(pages) ? pages : [])]) {
    if (typeof rel !== "string") continue;
    const file = path.resolve(resolved, rel);
    if (!file.startsWith(resolved + path.sep)) continue;
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (st?.isFile()) latest = Math.max(latest, st.mtimeMs);
  }
  return latest;
}
