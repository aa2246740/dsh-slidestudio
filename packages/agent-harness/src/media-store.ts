/**
 * Skill produce: images live in project media/, then YAML src points at them.
 */
import fs from "node:fs";
import path from "node:path";
import { assertValidMediaSource } from "@open-slidestudio/pptd-v2";
import { mediaId } from "@open-slidestudio/presentation-run";

export { listMedia, mediaExists, mediaId } from "@open-slidestudio/presentation-run";

export function saveMediaFile(
  projectRoot: string,
  id: string,
  bytes: Buffer,
  ext = "png",
): { src: string; abs: string } {
  const suffix = ext.replace(/^\./, "");
  if (!/^[a-z0-9]+$/i.test(suffix)) throw new Error("invalid media extension");
  const src = `media/${mediaId(id)}.${suffix}`;
  const target = assertValidMediaSource(projectRoot, src, { allowDataUrl: false, requireExists: false });
  if (target.kind !== "file") throw new Error("expected local media file");
  fs.mkdirSync(path.dirname(target.path), { recursive: true });
  fs.writeFileSync(target.path, bytes);
  return { src, abs: target.path };
}
