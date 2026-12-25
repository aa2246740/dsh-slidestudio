import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TIMESTAMP_SETTLE_MS = 50;
const COARSE_TIMESTAMP_SETTLE_MS = 3_000;

export interface FileStamp {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  settled: boolean;
}

/**
 * Stamp a file for later "unchanged" checks. `st` and `observedAt` must be taken before its bytes are read, so a
 * racing replacement leaves an outdated stamp rather than old bytes under a current one.
 *
 * An in-place, same-size write in the same timestamp tick leaves every stat field as it was. A stamp taken that
 * close to the last change is therefore unsettled and never proves anything later. ctime decides this because
 * utimes() can backdate mtime; whole-second ctimes point to a filesystem with ticks of up to two seconds.
 */
export function fileStamp(st: fs.Stats, observedAt: number): FileStamp {
  const settleMs = st.ctimeMs % 1_000 === 0 ? COARSE_TIMESTAMP_SETTLE_MS : TIMESTAMP_SETTLE_MS;
  return {
    dev: st.dev,
    ino: st.ino,
    size: st.size,
    mtimeMs: st.mtimeMs,
    ctimeMs: st.ctimeMs,
    settled: observedAt - st.ctimeMs >= settleMs,
  };
}

export function stampProvesUnchanged(stamp: FileStamp | undefined, st: fs.Stats): boolean {
  return Boolean(
    stamp?.settled &&
    stamp.dev === st.dev &&
    stamp.ino === st.ino &&
    stamp.size === st.size &&
    stamp.mtimeMs === st.mtimeMs &&
    stamp.ctimeMs === st.ctimeMs,
  );
}

export interface SavedFileRecord {
  rel: string;
  bytes: Buffer;
  stamp: FileStamp;
}

export interface SaveProjectResult {
  written: SavedFileRecord[];
}

interface PersistedFileEntry {
  digest: string;
  stamp: FileStamp;
}

const persistedFilesByRoot = new Map<string, Map<string, PersistedFileEntry>>();
const PERSISTED_ROOTS_MAX = 64;

function persistedRootCache(resolvedRoot: string): Map<string, PersistedFileEntry> {
  const entries = persistedFilesByRoot.get(resolvedRoot) ?? new Map<string, PersistedFileEntry>();
  persistedFilesByRoot.delete(resolvedRoot);
  persistedFilesByRoot.set(resolvedRoot, entries);
  if (persistedFilesByRoot.size > PERSISTED_ROOTS_MAX) {
    persistedFilesByRoot.delete(persistedFilesByRoot.keys().next().value!);
  }
  return entries;
}

/** Forget what the last save left on disk for a project root. */
export function invalidateProjectSaveCache(rootDir: string): void {
  persistedFilesByRoot.delete(path.resolve(rootDir));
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

function lstatOrNull(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
}

function readOrNull(target: string): Buffer | null {
  try {
    return fs.readFileSync(target);
  } catch {
    return null;
  }
}

export function writeFileIfDirty(
  resolvedRoot: string,
  target: string,
  rel: string,
  content: string,
  written: SavedFileRecord[],
): void {
  const cache = persistedRootCache(resolvedRoot);
  const bytes = Buffer.from(content, "utf8");
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  const observedAt = Date.now();
  const st = lstatOrNull(target);

  if (st?.isFile()) {
    const cached = cache.get(target);
    if (cached && stampProvesUnchanged(cached.stamp, st)) {
      if (cached.digest === digest) return;
    } else if (readOrNull(target)?.equals(bytes)) {
      cache.set(target, { digest, stamp: fileStamp(st, observedAt) });
      return;
    }
  }

  writeFileAtomic(target, bytes);
  const writtenAt = Date.now();
  const stamp = fileStamp(fs.lstatSync(target), writtenAt);
  cache.set(target, { digest, stamp });
  written.push({ rel, bytes, stamp });
}
