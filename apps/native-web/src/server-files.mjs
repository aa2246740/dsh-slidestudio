import fs from "node:fs";
import path from "node:path";

/** Project files captured by relative path; `null` records a file that did not exist.
 * @typedef {Array<[string, Buffer | null]>} CapturedProjectFiles */

/** @param {string} root @param {readonly string[]} relativePaths @returns {CapturedProjectFiles} */
export function captureProjectFiles(root, relativePaths) {
  return relativePaths.map((rel) => {
    const file = path.join(root, rel);
    return [rel, fs.existsSync(file) ? fs.readFileSync(file) : null];
  });
}

/** Puts every captured file back atomically, deleting the ones that were absent.
 * @param {string} root @param {CapturedProjectFiles} captured */
export function restoreProjectFiles(root, captured) {
  for (const [rel, bytes] of captured) {
    const file = path.join(root, rel);
    if (bytes === null) {
      fs.rmSync(file, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, file);
  }
}

const BARRIER_TIMEOUT_MS = 10_000;
const BARRIER_POLL_MS = 10;

/** Portable synchronous pause; Atomics.wait is unavailable in some embedders.
 * @param {number} ms */
function pauseSync(ms) {
  const until = Date.now() + Math.max(0, ms);
  while (Date.now() < until) {
    // bounded on purpose: the caller owns the project write lock and must not yield
  }
}

/**
 * Test-only fault injection. When `<dir>/arm` exists in the directory named by `envName`, the
 * barrier consumes it, writes `<dir>/<marker>` and blocks (still holding the caller's project
 * lock) until `<dir>/release` appears or ten seconds pass. Without the env var it is a no-op.
 * @param {string} envName @param {string} marker @param {string} label
 */
export function waitForTestBarrier(envName, marker, label) {
  const dir = process.env[envName];
  if (!dir) return;
  const armed = path.join(dir, "arm");
  if (!fs.existsSync(armed)) return;
  fs.rmSync(armed, { force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, marker), "ready\n", "utf8");
  const released = path.join(dir, "release");
  const giveUpAt = Date.now() + BARRIER_TIMEOUT_MS;
  while (!fs.existsSync(released)) {
    if (Date.now() >= giveUpAt) throw new Error(`${label} barrier timed out`);
    pauseSync(BARRIER_POLL_MS);
  }
}

/** Pause while the restore transaction owns the project lock, after the pre-restore snapshot. */
export function waitForRestoreBarrier() {
  waitForTestBarrier("NATIVE_WEB_RESTORE_BARRIER_DIR", "pre-snapshot", "restore");
}

/** @param {string} root @param {string} candidate */
function isInside(root, candidate) {
  return candidate.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`);
}

/**
 * Resolve a project directory strictly inside `<root>/output` using canonical realpaths.
 * @param {string} root
 * @param {string} raw
 * @returns {string}
 */
export function resolveOutputProject(root, raw) {
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
  const output = path.resolve(root, "output");
  if (!isInside(output, abs)) throw new Error("resume path must be under output/");
  let realOutput;
  let realAbs;
  try {
    realOutput = fs.realpathSync(output);
    realAbs = fs.realpathSync(abs);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ENOENT") throw new Error("没有可继续的生成进度", { cause: error });
    throw new Error("resume path must be under output/", { cause: error });
  }
  if (!isInside(realOutput, realAbs)) throw new Error("resume path must be under output/");
  return abs;
}

/**
 * Canonical path of `file` when it is a regular file inside `root`, otherwise `null`.
 * @param {string} root
 * @param {string} file
 * @returns {string | null}
 */
export function containedFile(root, file) {
  try {
    const realFile = fs.realpathSync(file);
    return isInside(fs.realpathSync(root), realFile) && fs.statSync(realFile).isFile() ? realFile : null;
  } catch {
    return null;
  }
}

/** @param {string} file */
function isSymlink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Resolve a static asset path strictly within `publicDir` using canonical realpaths.
 * Missing files and directories resolve to `index.html` (SPA fallback). Returns `null` if the
 * request escapes `publicDir` via traversal, sibling prefix, or symlinks.
 * @param {string} pathname
 * @param {boolean} hubPath
 * @param {string} publicDir
 * @returns {string | null}
 */
export function resolveStaticPublicFile(pathname, hubPath, publicDir) {
  const root = path.resolve(publicDir);
  const candidate = path.join(root, hubPath ? "hub.html" : pathname);
  if (candidate !== root && !isInside(root, candidate)) return null;
  try {
    const realRoot = fs.realpathSync(root);
    const realCandidate = fs.realpathSync(candidate);
    if (realCandidate !== realRoot && !isInside(realRoot, realCandidate)) return null;
    if (fs.statSync(realCandidate).isFile()) return realCandidate;
  } catch {
    if (isSymlink(candidate)) return null;
  }
  return containedFile(root, path.join(root, "index.html"));
}
