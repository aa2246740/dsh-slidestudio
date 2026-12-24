import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveMediaSource } from "@open-slidestudio/pptd-v2";
import { versionDir } from "@open-slidestudio/project-store";

/**
 * @param {string} rootDir
 * @param {URL} url
 */
export function safeMediaPath(rootDir, url) {
  const raw = url.pathname.slice("/media/".length);
  if (/%2f/i.test(raw)) return null;
  let rel;
  let root = rootDir;
  const version = url.searchParams.get("version");
  try {
    rel = decodeURIComponent(raw);
    if (version !== null) root = versionDir(rootDir, version);
  } catch {
    throw Object.assign(new Error("invalid media path or version"), { statusCode: 400 });
  }
  if (version !== null) {
    // A snapshot cannot borrow live media, or redirect its root via .versions/ or vN/.
    if (!fs.lstatSync(path.dirname(root), { throwIfNoEntry: false })?.isDirectory()) return null;
    if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return null;
  }
  const resolved = resolveMediaSource(root, rel, { allowDataUrl: false });
  return resolved.ok && resolved.kind === "file" ? resolved.path : null;
}

/**
 * @param {string} rootDir
 * @param {string} name
 * @param {string} ext
 * @param {Buffer} bytes
 */
export function saveUploadedImage(rootDir, name, ext, bytes) {
  const stem =
    path
      .basename(name, ext)
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .slice(0, 48) || "upload";
  const src = `media/${stem}-${crypto.randomUUID()}${ext}`;
  const target = resolveMediaSource(rootDir, src, { allowDataUrl: false, requireExists: false });
  if (!target.ok || target.kind !== "file") {
    throw Object.assign(new Error("invalid media path"), { statusCode: 400 });
  }
  fs.mkdirSync(path.dirname(target.path), { recursive: true });
  fs.writeFileSync(target.path, bytes, { flag: "wx" });
  return src;
}

/**
 * @param {string} rootDir
 * @param {string} src
 */
export function rebuildImageSource(rootDir, src) {
  const resolved = resolveMediaSource(rootDir, src);
  if (!resolved.ok && resolved.reason === "unsafe") throw new Error(resolved.message);
  return resolved.ok && resolved.kind === "file" ? src : null;
}
