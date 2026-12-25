import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface SavedFileRecord {
  rel: string;
  bytes: Buffer;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

export interface SaveProjectResult {
  written: SavedFileRecord[];
}

interface PersistedFileEntry {
  content: string;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

const persistedContentByRoot = new Map<string, Map<string, PersistedFileEntry>>();
const PERSISTED_ROOTS_MAX = 64;

function persistedRootCache(rootDir: string): Map<string, PersistedFileEntry> {
  const resolved = path.resolve(rootDir);
  let entries = persistedContentByRoot.get(resolved);
  if (entries) {
    persistedContentByRoot.delete(resolved);
    persistedContentByRoot.set(resolved, entries);
    return entries;
  }
  entries = new Map();
  persistedContentByRoot.set(resolved, entries);
  if (persistedContentByRoot.size > PERSISTED_ROOTS_MAX) {
    persistedContentByRoot.delete(persistedContentByRoot.keys().next().value!);
  }
  return entries;
}

/** Invalidate cached last-persisted YAML bytes for a project root. */
export function invalidateProjectSaveCache(rootDir: string): void {
  persistedContentByRoot.delete(path.resolve(rootDir));
}

export function recordPersistedFile(rootDir: string, target: string, content: string, st: fs.Stats): void {
  const cache = persistedRootCache(rootDir);
  cache.set(path.resolve(target), {
    content,
    ino: st.ino,
    size: st.size,
    mtimeMs: st.mtimeMs,
    ctimeMs: st.ctimeMs,
  });
}

/**
 * Atomic single-file write: stage a sibling temp file, fsync, then rename
 * over the destination so readers never observe a partial file.
 */
function writeFileAtomic(target: string, contents: Buffer): void {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeFileSync(fd, contents);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // best-effort cleanup
    }
    throw error;
  }
}

export function writeFileIfDirty(
  resolvedRoot: string,
  target: string,
  rel: string,
  content: string,
  written: SavedFileRecord[],
): void {
  const resolvedTarget = path.resolve(target);
  const rootCache = persistedRootCache(resolvedRoot);
  const cached = rootCache.get(resolvedTarget);
  let diskStat: fs.Stats | null;
  try {
    diskStat = fs.lstatSync(resolvedTarget);
  } catch {
    diskStat = null;
  }

  if (diskStat && diskStat.isFile()) {
    const statMatches =
      cached &&
      cached.ino === diskStat.ino &&
      cached.size === diskStat.size &&
      cached.mtimeMs === diskStat.mtimeMs &&
      cached.ctimeMs === diskStat.ctimeMs;
    if (statMatches && cached.content === content) {
      return;
    }
    if (!statMatches) {
      const existing = fs.readFileSync(resolvedTarget, "utf8");
      if (existing === content) {
        recordPersistedFile(resolvedRoot, resolvedTarget, content, diskStat);
        return;
      }
    }
  }

  const bytes = Buffer.from(content, "utf8");
  writeFileAtomic(resolvedTarget, bytes);
  const nextStat = fs.lstatSync(resolvedTarget);
  recordPersistedFile(resolvedRoot, resolvedTarget, content, nextStat);
  written.push({
    rel,
    bytes,
    ino: nextStat.ino,
    size: nextStat.size,
    mtimeMs: nextStat.mtimeMs,
    ctimeMs: nextStat.ctimeMs,
  });
}
