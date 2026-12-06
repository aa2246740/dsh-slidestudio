import fs from "node:fs";
import path from "node:path";
import { loadProject } from "@open-slidestudio/pptd-v2";
import {
  canonicalPageId,
  inspectGenerationActivitySnapshot,
  pageRasterRel,
  pageText,
} from "@open-slidestudio/presentation-run";
import { editorUrlFor } from "@open-slidestudio/slides-tools";
import { within } from "./import-material.js";
import type { SessionBinding } from "./project-port.js";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_THUMBNAIL_BYTES = 32 * 1024;
const MAX_DECK_THUMBNAIL_BYTES = 192 * 1024;

function pagePng(root: string, id: string, sizeBudget: number) {
  const expected = path.join(root, pageRasterRel(id));
  try {
    const file = fs.realpathSync(expected);
    if (file !== expected || !within(root, file)) return undefined;
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= PNG_SIGNATURE.length) return undefined;
    const fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0),
    );
    try {
      const current = fs.fstatSync(fd);
      if (!current.isFile() || current.size !== stat.size) return undefined;
      const size = current.size <= sizeBudget ? current.size : PNG_SIGNATURE.length;
      const bytes = Buffer.alloc(size);
      if (
        fs.readSync(fd, bytes, 0, size, 0) !== size ||
        !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
      ) {
        return undefined;
      }
      return size === current.size ? { bytes } : {};
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

function compactTitle(title: string, fallback: string): string {
  return title.trim().split(/\r?\n/, 1)[0]?.slice(0, 160) || fallback;
}

export function readDeckCard(
  binding: Pick<SessionBinding, "projectRoot" | "projectId" | "displayRoot">,
  editorBaseUrl: string,
  acceptsImages: boolean,
) {
  const root = binding.projectRoot;
  const project = loadProject(root);
  const { activity, inspection } = inspectGenerationActivitySnapshot(root);
  const evidence = new Map(inspection.pages.map((page) => [page.pageId, page]));
  let remaining = acceptsImages ? MAX_DECK_THUMBNAIL_BYTES : 0;
  const pages = project.pages.map(({ path: pagePath, page }) => {
    const id = canonicalPageId(pagePath);
    const current = evidence.get(id);
    const png = current?.raster === false ? undefined : pagePng(root, id, Math.min(remaining, MAX_THUMBNAIL_BYTES));
    const thumbnail = png?.bytes;
    if (thumbnail) remaining -= thumbnail.length;
    return {
      id,
      title: compactTitle(pageText(page.elements), id),
      type: page.pageType ?? "content",
      rendered: current?.raster ?? Boolean(png),
      ...(thumbnail ? { thumbnail: `data:image/png;base64,${thumbnail.toString("base64")}` } : {}),
    };
  });
  return {
    title: compactTitle(project.presentation.title ?? "", "SlideStudio deck"),
    projectId: binding.projectId,
    editorUrl: editorUrlFor(editorBaseUrl, binding.displayRoot),
    pageCount: pages.length,
    pages,
    phase: activity.phase,
  };
}
