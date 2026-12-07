import fs from "node:fs";
import path from "node:path";
import { loadProject, type PptdElement } from "@open-slidestudio/pptd-v2";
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
// 真实 960×540 幻灯片 PNG 通常在 35–90 KB；32 KB 会静默丢弃全部缩略图。
const MAX_THUMBNAIL_BYTES = 160 * 1024;
const MAX_DECK_THUMBNAIL_BYTES = 1024 * 1024;

function pagePng(root: string, id: string, sizeBudget: number) {
  try {
    const realRoot = fs.realpathSync(root);
    const expected = path.join(realRoot, pageRasterRel(id));
    const file = fs.realpathSync(expected);
    if (file !== expected || !within(realRoot, file)) return undefined;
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
  return title.trim().replace(/\s+/g, " ").slice(0, 160) || fallback;
}

function isKpiStat(text: string): boolean {
  if (!/\d/.test(text)) return false;
  return (text.match(/\p{L}/gu)?.length ?? 0) <= 2;
}

function isExplicitTitle(el: PptdElement): boolean {
  const id = "elementId" in el && typeof el.elementId === "string" ? el.elementId : "";
  return /^(?:slide[-_]?)?(?:main[-_]?)?title$/i.test(id.trim());
}

function topOffset(el: PptdElement): number {
  const bounds = "bounds" in el ? el.bounds : undefined;
  return Array.isArray(bounds) && typeof bounds[1] === "number" ? bounds[1] : Number.POSITIVE_INFINITY;
}

type HeadingCandidate = {
  readonly text: string;
  readonly tier: number;
  readonly size: number;
  readonly top: number;
};

function headingCandidate(el: PptdElement): HeadingCandidate | undefined {
  if (el.elementType !== "text" || el.layoutRole === "decoration" || el.layoutRole === "footer") return undefined;
  if ("exhibitRole" in el && el.exhibitRole === "kpi-card") return undefined;
  const content =
    "content" in el && el.content && typeof el.content === "object"
      ? (el.content as Record<string, unknown>)
      : undefined;
  if (content?.field === "pageNumber" || typeof content?.text !== "string") return undefined;
  const text = content.text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || !/\p{L}/u.test(text)) return undefined;
  const tier = isExplicitTitle(el) ? 2 : isKpiStat(text) ? 0 : 1;
  const size = typeof content.fontSize === "number" ? content.fontSize : 0;
  return { text, tier, size, top: topOffset(el) };
}

function outranks(next: HeadingCandidate, best: HeadingCandidate | undefined): boolean {
  if (!best || next.tier !== best.tier) return !best || next.tier > best.tier;
  return next.size !== best.size ? next.size > best.size : next.top < best.top;
}

function slideHeading(elements: readonly PptdElement[], fallback: string): string {
  let best: HeadingCandidate | undefined;
  for (const el of elements) {
    const candidate = headingCandidate(el);
    if (candidate && outranks(candidate, best)) best = candidate;
  }
  return compactTitle(best?.text || pageText([...elements]).split(/\r?\n/, 1)[0] || "", fallback);
}

function exportDownloadUrl(editorBaseUrl: string, displayRoot: string): string | undefined {
  try {
    const base = new URL(editorBaseUrl);
    if (base.protocol !== "http:" && base.protocol !== "https:") return undefined;
    if (base.username || base.password) return undefined;
    const origin = editorBaseUrl.replace(/\/+$/, "");
    return `${origin}/api/export/latest?project=${encodeURIComponent(displayRoot)}`;
  } catch {
    return undefined;
  }
}

function latestExportInfo(root: string, editorBaseUrl: string, displayRoot: string) {
  try {
    const realRoot = fs.realpathSync(root);
    const exportDir = path.join(realRoot, "_agent", "export");
    const currentFile = fs.realpathSync(path.join(exportDir, "current.json"));
    if (!within(exportDir, currentFile)) return undefined;
    const current = JSON.parse(fs.readFileSync(currentFile, "utf8")) as Record<string, unknown>;
    const rel = typeof current?.artifactPath === "string" ? current.artifactPath : "";
    if (!rel) return undefined;
    const file = fs.realpathSync(path.resolve(realRoot, rel));
    if (!within(exportDir, file) || !file.toLowerCase().endsWith(".pptx")) return undefined;
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0) return undefined;
    const downloadUrl = exportDownloadUrl(editorBaseUrl, displayRoot);
    return {
      path: file,
      filename: path.basename(file),
      bytes: stat.size,
      ...(downloadUrl ? { downloadUrl } : {}),
    };
  } catch {
    return undefined;
  }
}

function stripPages(pages: unknown): unknown {
  if (!Array.isArray(pages)) return pages;
  return pages.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !("thumbnail" in entry)) return entry;
    const { thumbnail: _omitted, ...rest } = entry as Record<string, unknown>;
    return rest;
  });
}

/** 从模型文本回执中剥离 base64 缩略图，仅保留在 structuredContent 供 MCP Apps 卡片渲染。 */
export function stripCardThumbnails(data: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...data };
  if ("pages" in next) next.pages = stripPages(next.pages);
  if (next.card && typeof next.card === "object" && !Array.isArray(next.card)) {
    const card = next.card as Record<string, unknown>;
    next.card = "pages" in card ? { ...card, pages: stripPages(card.pages) } : card;
  }
  return next;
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
      title: slideHeading(page.elements, id),
      type: page.pageType ?? "content",
      rendered: current?.raster ?? Boolean(png),
      ...(thumbnail ? { thumbnail: `data:image/png;base64,${thumbnail.toString("base64")}` } : {}),
    };
  });
  const lastExport = latestExportInfo(root, editorBaseUrl, binding.displayRoot);
  return {
    title: compactTitle(project.presentation.title ?? "", "SlideStudio deck"),
    projectId: binding.projectId,
    editorUrl: editorUrlFor(editorBaseUrl, binding.displayRoot),
    pageCount: pages.length,
    pages,
    phase: activity.phase,
    ...(lastExport ? { lastExport } : {}),
  };
}
