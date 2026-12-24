/**
 * Skill produce: images live in project media/, then YAML src points at them.
 */
import fs from "node:fs";
import path from "node:path";
import { assertValidMediaSource, resolveMediaSource } from "@open-slidestudio/pptd-v2";
import { writeFileAtomic } from "./atomic-file.js";

const SAFE_ID = /[^a-zA-Z0-9_-]+/g;

export function mediaId(raw: string, fallback = "img"): string {
  const id = raw
    .trim()
    .replace(SAFE_ID, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return id || fallback;
}

export function saveMediaFile(
  projectRoot: string,
  id: string,
  bytes: Buffer,
  ext = "png",
  options: { preserveId?: boolean } = {},
): { src: string; abs: string } {
  // Host-owned material filenames retain their complete id (including CJK)
  // instead of the short, lossy ids used by agent-authored media.
  const base = options.preserveId ? id : mediaId(id);
  const suffix = ext.replace(/^\./, "");
  if (!/^[a-z0-9]+$/i.test(suffix)) throw new Error("invalid media extension");
  if (
    options.preserveId &&
    (!base || /[\\/\0]/.test(base) || base.includes("..") || Buffer.byteLength(`${base}.${suffix}`) > 240)
  ) {
    throw new Error("资料媒体文件名无效或过长，请缩短文件名后重新上传");
  }
  // Sanitized ids collide (e.g. "a b" and "a-b"): never clobber different
  // bytes under the same name — suffix until free. Identical bytes reuse.
  for (let n = 1; n <= 999; n++) {
    const src = `media/${base}${n === 1 ? "" : `-${n}`}.${suffix}`;
    const target = assertValidMediaSource(projectRoot, src, { allowDataUrl: false, requireExists: false });
    if (target.kind !== "file") throw new Error("expected local media file");
    if (!target.exists) writeFileAtomic(target.path, bytes);
    else if (!fs.readFileSync(target.path).equals(bytes)) continue;
    return { src, abs: target.path };
  }
  throw new Error(`media id namespace exhausted for ${base}`);
}

export function mediaExists(projectRoot: string, src: string): boolean {
  return resolveMediaSource(projectRoot, src, { allowDataUrl: false }).ok;
}

export function listMedia(projectRoot: string): string[] {
  const dir = path.join(projectRoot, "media");
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => !name.startsWith("."))
    .map((name) => `media/${name}`)
    .filter((src) => mediaExists(projectRoot, src))
    .sort();
}
