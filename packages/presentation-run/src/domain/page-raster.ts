/**
 * Native page raster: Playwright screenshot of editor #slide.
 * Not official iframe. Not exporter-native background-only PNG.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeFileAtomic } from "./atomic-file.js";
import { mediaId } from "./media-store.js";
import { installSvgGradientSampler, type SvgGradientSampler } from "./page-raster-gradient.js";
import {
  repoPlaywrightRuntimeFile,
  resolvePlaywrightRuntime,
  runtimeLayoutUsable,
  type PlaywrightRuntimeRoots,
} from "./playwright-runtime.js";
import {
  assessRenderedLayout,
  type PageLayoutDiagnostics,
  type RenderedLayoutSnapshot,
} from "./rendered-layout-assessment.js";

export type PageRasterKind = "native-slide" | "unavailable";

export type PageRasterResult = {
  bytes?: Buffer;
  width: number;
  height: number;
  kind: PageRasterKind;
  note: string;
  layout?: PageLayoutDiagnostics;
};

export type PageRasterShot = {
  bytes: Buffer;
  width: number;
  height: number;
  layout?: PageLayoutDiagnostics;
};

export function projectHasPptd(root: string): boolean {
  try {
    return fs.readdirSync(root).some((name) => name.toLowerCase().endsWith(".pptd"));
  } catch {
    return false;
  }
}

export {
  assessRenderedLayout,
  type PageLayoutDiagnostics,
  type RenderedLayoutIssue,
  type RenderedLayoutIssueKind,
  type RenderedLayoutNode,
  type RenderedLayoutSnapshot,
  type RenderedLayoutWarning,
  type RenderedLayoutWarningKind,
} from "./rendered-layout-assessment.js";

export type PageRasterPort = {
  available: boolean;
  render: (opts: { projectRoot: string; pageIndex: number }) => Promise<PageRasterResult>;
  close?: () => Promise<void>;
};

export type PageRasterPortOpts = {
  editorBaseUrl?: string;
  pinnedRuntimePath?: string;
  nativeSlideSize?: boolean;
  // Extra request headers forwarded to the internal editor page — the server
  // passes the caller's own Cookie so the raster shares that identity.
  requestHeaders?: Record<string, string>;
  screenshot?: (opts: { editorBaseUrl: string; projectRoot: string; pageIndex: number }) => Promise<PageRasterShot>;
};

export type { PlaywrightRuntimeRoots } from "./playwright-runtime.js";
export { repoPlaywrightRuntimeFile };

/** Remove editor fit-to-viewport scaling inside the isolated raster page. */
export async function normalizeRasterPageToNativeSlideSize(page: RasterPage): Promise<void> {
  await page.evaluate(() => {
    const slide = document.getElementById("slide");
    if (!slide) return;
    slide.style.transform = "none";
    const width = Number.parseFloat(getComputedStyle(slide).width) || 960;
    const height = Number.parseFloat(getComputedStyle(slide).height) || 540;
    if (slide.parentElement) {
      slide.parentElement.style.width = `${width}px`;
      slide.parentElement.style.height = `${height}px`;
    }
  });
}

/**
 * Lookup order: SLIDESTUDIO_PLAYWRIGHT_RUNTIME (exclusive if set),
 * <repo>/.runtime/playwright/runtime.mjs, the managed
 * <stateDir>/playwright-runtime/runtime.mjs, a self-consistent
 * ~/.codex/playwright-runtime/runtime.mjs, then a machine-discovered
 * playwright materialized into the managed dir. Missing runtimes resolve to
 * the managed path so Hub can provision it (see provisionManagedRuntime).
 */
export function pinnedPlaywrightRuntimePath(
  env: NodeJS.ProcessEnv = process.env,
  roots: PlaywrightRuntimeRoots = {},
): string {
  return resolvePlaywrightRuntime(env, roots).path;
}

/** True only when the pinned runtime, Playwright package, and browser are available. */
export function rasterRuntimeReady(
  env: NodeJS.ProcessEnv = process.env,
  runtimeFile = pinnedPlaywrightRuntimePath(env),
): boolean {
  return runtimeLayoutUsable(runtimeFile, env);
}

export function editorUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const url = env.SLIDESTUDIO_EDITOR_URL?.trim();
  return url ? url.replace(/\/+$/, "") : undefined;
}

export function pageRasterRel(id: string): string {
  return `_agent/rasters/${mediaId(id)}.png`;
}

export function savePageRaster(projectRoot: string, id: string, bytes: Buffer): { src: string; abs: string } {
  const dir = path.join(projectRoot, "_agent", "rasters");
  fs.mkdirSync(dir, { recursive: true });
  const name = `${mediaId(id)}.png`;
  const abs = path.join(dir, name);
  writeFileAtomic(abs, bytes);
  return { src: `_agent/rasters/${name}`, abs };
}

/** Bytes grok-4.6 can see. Missing or tiny files are not a raster. */
export function readPageRaster(projectRoot: string, pageId: string): Buffer | undefined {
  const rel = pageRasterRel(pageId);
  const abs = path.resolve(projectRoot, rel);
  const root = path.resolve(projectRoot);
  if (abs !== root && !abs.startsWith(`${root}${path.sep}`)) return undefined;
  if (!fs.existsSync(abs)) return undefined;
  const bytes = fs.readFileSync(abs);
  return bytes.length >= 64 ? bytes : undefined;
}

export function rasterToDataUrl(bytes: Buffer): string {
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

type RasterBrowser = {
  newPage: (opts: { viewport: { width: number; height: number } }) => Promise<RasterPage>;
  close: () => Promise<void>;
};

export type RasterPage = {
  setExtraHTTPHeaders: (headers: Record<string, string>) => Promise<void>;
  goto: (
    url: string,
    opts: { waitUntil: "networkidle" | "domcontentloaded" | "load"; timeout: number },
  ) => Promise<void>;
  waitForSelector: (sel: string, opts: { timeout: number }) => Promise<unknown>;
  addStyleTag: (opts: { content: string }) => Promise<unknown>;
  evaluate: <T>(fn: () => T | Promise<T>) => Promise<T>;
  locator: (sel: string) => {
    screenshot: (opts: { type: "png" }) => Promise<Buffer>;
    boundingBox: () => Promise<{ width: number; height: number } | null>;
  };
  close: () => Promise<void>;
};

export async function readRenderedLayout(page: RasterPage): Promise<PageLayoutDiagnostics> {
  await page.evaluate(installSvgGradientSampler);
  const snapshot = await page.evaluate<RenderedLayoutSnapshot>(async () => {
    const fonts = document.fonts;
    if (fonts) await fonts.ready;
    const slide = document.querySelector("#slide");
    if (!slide) {
      return { slideWidth: 0, slideHeight: 0, fontsReady: false, nodes: [] };
    }
    const slideRect = slide.getBoundingClientRect();
    const fontNodes = Array.from(slide.querySelectorAll(".el.text, .el.chart text, .el.table td, .el.table th"));
    const fontsReady =
      !fonts ||
      (fonts.status === "loaded" &&
        fontNodes.every((node) => fonts.check(`12px ${getComputedStyle(node).fontFamily}`)));
    type Rgba = { r: number; g: number; b: number; a: number };
    const parseColor = (value: string): Rgba | undefined => {
      const match = value.match(/rgba?\(\s*([\d.]+)[, ]+\s*([\d.]+)[, ]+\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
      if (!match) return undefined;
      return {
        r: Number(match[1]),
        g: Number(match[2]),
        b: Number(match[3]),
        a: match[4] === undefined ? 1 : Number(match[4]),
      };
    };
    const linear = (channel: number): number => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color: Rgba): number =>
      0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
    const contrast = (foreground: Rgba, background: Rgba): number => {
      const fg = luminance(foreground);
      const bg = luminance(background);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    };
    const clampAlpha = (value: number): number => Math.max(0, Math.min(1, value));
    const composite = (top: Rgba, bottom: Rgba): Rgba => {
      const alpha = clampAlpha(top.a + bottom.a * (1 - top.a));
      if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / alpha,
        g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / alpha,
        b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / alpha,
        a: alpha,
      };
    };
    const colorCss = (color: Rgba): string =>
      `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${color.a.toFixed(3)})`;
    const opacityThrough = (element: Element): number => {
      let opacity = 1;
      let current: Element | null = element;
      while (current) {
        const value = Number.parseFloat(getComputedStyle(current).opacity);
        if (Number.isFinite(value)) opacity *= clampAlpha(value);
        if (current === slide) break;
        current = current.parentElement;
      }
      return clampAlpha(opacity);
    };
    type SolidPaint = {
      kind: "solid";
      element: Element;
      rawColor: Rgba;
      opacity: number;
      color: Rgba;
      css: string;
      source: string;
    };
    type ResolvedPaint = {
      kind: "resolved";
      color: Rgba;
      css: string;
      source: string;
      layers: SolidPaint[];
      /** A mark painted after the run covers the sample point, so the glyph and its halo are hidden. */
      occludesText?: true;
      textGroup?: {
        rawBackground: Rgba;
        under: Rgba;
        commonOpacity: number;
        foregroundOnlyOpacity: number;
      };
    };
    type UnresolvedPaint = { kind: "unresolved"; source: string };
    const paintOnElement = (element: Element): SolidPaint | UnresolvedPaint | undefined => {
      const computed = getComputedStyle(element);
      const tag = element.tagName.toLowerCase();
      const imageElement =
        element instanceof HTMLImageElement ||
        element instanceof HTMLCanvasElement ||
        element instanceof HTMLVideoElement ||
        tag === "image";
      if (imageElement) return { kind: "unresolved", source: `${tag}:image` };
      if (computed.backgroundImage && computed.backgroundImage !== "none") {
        return { kind: "unresolved", source: `${tag}:background-image` };
      }
      const opacity = opacityThrough(element);
      const background = parseColor(computed.backgroundColor);
      if (background && background.a > 0) {
        const color = { ...background, a: clampAlpha(background.a * opacity) };
        return {
          kind: "solid",
          element,
          rawColor: background,
          opacity,
          color,
          css: computed.backgroundColor,
          source: `${tag}:background`,
        };
      }
      if (typeof SVGGeometryElement !== "undefined" && element instanceof SVGGeometryElement) {
        const fillOpacity = clampAlpha(Number(computed.fillOpacity));
        if (fillOpacity === 0) return undefined;
        const fillCss = computed.fill.trim();
        if (/^url\(/i.test(fillCss)) {
          return { kind: "unresolved", source: `${tag}:fill-image` };
        }
        const fill = parseColor(fillCss);
        if (fill && fill.a > 0) {
          const rawColor = { ...fill, a: clampAlpha(fill.a * fillOpacity) };
          const color = { ...rawColor, a: clampAlpha(rawColor.a * opacity) };
          return {
            kind: "solid",
            element,
            rawColor,
            opacity,
            color,
            css: fillCss,
            source: `${tag}:fill`,
          };
        }
      }
      return undefined;
    };
    const resolveSolidLayers = (layers: readonly SolidPaint[]): Rgba | undefined => {
      const opaqueIndex = layers.findIndex((layer) => layer.color.a >= 0.999);
      if (opaqueIndex < 0) return undefined;
      let resolved = { ...layers[opaqueIndex]!.color, a: 1 };
      for (let index = opaqueIndex - 1; index >= 0; index -= 1) {
        resolved = composite(layers[index]!.color, resolved);
      }
      return resolved;
    };
    const resolvePaintStack = (candidates: readonly Element[]): ResolvedPaint | UnresolvedPaint | undefined => {
      const layers: SolidPaint[] = [];
      for (const candidate of candidates) {
        const paint = paintOnElement(candidate);
        if (!paint) continue;
        if (paint.kind === "unresolved") return paint;
        layers.push(paint);
        if (paint.color.a < 0.999) continue;
        const resolved = resolveSolidLayers(layers);
        if (!resolved) return undefined;
        return {
          kind: "resolved",
          color: resolved,
          css: colorCss(resolved),
          source: layers.map((layer) => layer.source).join(" + "),
          layers,
        };
      }
      return undefined;
    };
    /** SVG paints in document order, so a mark after the run in the same SVG is above it, never its background. */
    const paintedAfter = (svg: SVGSVGElement | null, runElement: Element, candidate: Element) =>
      svg !== null &&
      svg.contains(candidate) &&
      (runElement.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    /**
     * How much a url(#id) fill covers what is under it at screen point (x, y): an SVG gradient by the color it paints
     * there (see page-raster-gradient.ts), any other paint server by its fill opacity alone.
     */
    const urlFillCover = (element: Element, fillCss: string, x: number, y: number): Rgba => {
      const computed = getComputedStyle(element);
      const alpha = clampAlpha(Number(computed.fillOpacity)) * opacityThrough(element);
      const id = fillCss.match(/#([^"')\s]+)["']?\s*\)/)?.[1];
      const server = id ? document.getElementById(id) : null;
      const tag = server?.tagName.toLowerCase();
      if (!server || (tag !== "lineargradient" && tag !== "radialgradient"))
        return { r: 128, g: 128, b: 128, a: alpha };
      const sampler = (window as unknown as { __dshSvgGradientPaint?: SvgGradientSampler }).__dshSvgGradientPaint;
      // Without the sampler the gradient is assumed opaque, so a cover is never missed.
      const paint = sampler ? sampler(server, element, x, y) : { r: 128, g: 128, b: 128, a: 1 };
      return { ...paint, a: alpha * paint.a };
    };
    /** What an SVG mark painted after the run lays over the glyph, or undefined when it paints nothing there. */
    const coverOf = (occluder: Element, x: number, y: number): { color: Rgba; source: string } | undefined => {
      const paint = paintOnElement(occluder);
      if (paint?.kind === "solid") return { color: paint.color, source: paint.source };
      if (paint?.kind !== "unresolved" || !paint.source.endsWith(":fill-image")) return undefined;
      return { color: urlFillCover(occluder, getComputedStyle(occluder).fill.trim(), x, y), source: paint.source };
    };
    /**
     * An opaque or mostly opaque SVG mark (solid or gradient) painted after the run that covers the sample point hides the
     * glyph. It is reported as a text group whose glyph contributes nothing, so the visible text equals the mark and the
     * contrast check fails at 1:1.
     */
    const occlusionOf = (occluders: readonly Element[], x: number, y: number): ResolvedPaint | undefined => {
      for (const occluder of occluders) {
        const cover = coverOf(occluder, x, y);
        if (!cover || cover.color.a < 0.5) continue;
        const color = { ...cover.color, a: 1 };
        return {
          kind: "resolved",
          color,
          css: colorCss(color),
          source: `${cover.source}:occludes-text`,
          layers: [],
          occludesText: true,
          textGroup: { rawBackground: color, under: color, commonOpacity: 1, foregroundOnlyOpacity: 0 },
        };
      }
      return undefined;
    };
    /**
     * The halo an SVG label paints behind its own fill (paint-order: stroke), or undefined. Thin outlines are ignored:
     * only a stroke at least 2 units wide surrounds each glyph with a band of its color.
     */
    const svgTextHalo = (run: Element, computed: CSSStyleDeclaration): Rgba | undefined => {
      if (run.namespaceURI !== "http://www.w3.org/2000/svg") return undefined;
      const order = computed.paintOrder.trim().split(/\s+/);
      const strokeIndex = order.indexOf("stroke");
      const fillIndex = order.indexOf("fill");
      if (strokeIndex < 0 || (fillIndex >= 0 && fillIndex < strokeIndex)) return undefined;
      if (!(Number.parseFloat(computed.strokeWidth) >= 2)) return undefined;
      const stroke = parseColor(computed.stroke.trim());
      const alpha = stroke ? clampAlpha(stroke.a * clampAlpha(Number(computed.strokeOpacity))) : 0;
      return stroke && alpha > 0 ? { ...stroke, a: alpha } : undefined;
    };
    function enableSvgHitTesting(svg: SVGSVGElement | null) {
      if (!svg) return undefined;
      const priorValue = svg.style.pointerEvents;
      const priorPriority = svg.style.getPropertyPriority("pointer-events");
      svg.style.setProperty("pointer-events", "visiblePainted", "important");
      return () => svg.style.setProperty("pointer-events", priorValue, priorPriority);
    }
    const backgroundAt = (
      textRoot: HTMLElement,
      runElement: Element,
      x: number,
      y: number,
    ): ResolvedPaint | UnresolvedPaint | undefined => {
      const svg = runElement instanceof SVGElement ? runElement.ownerSVGElement : null;
      const ownLayers: Element[] = [];
      // SVG text fill is foreground, never its own background. Keep the rest
      // of the chart visible so a label over a bar samples that bar's fill.
      let current: Element | null = svg ? runElement.parentElement : runElement;
      while (current && textRoot.contains(current)) {
        ownLayers.push(current);
        if (current === textRoot) break;
        current = current.parentElement;
      }
      const hiddenTarget = svg ? runElement : textRoot;
      const styledTarget = hiddenTarget as HTMLElement | SVGElement;
      const priorVisibility = styledTarget.style.visibility;
      styledTarget.style.visibility = "hidden";
      // Hit-test the SVG even when the editor disables pointer input for it.
      const restoreSvgHitTesting = enableSvgHitTesting(svg);
      try {
        const hits = document.elementsFromPoint(x, y).filter((candidate) => {
          if (candidate === hiddenTarget || hiddenTarget.contains(candidate)) return false;
          if (!(svg && svg.contains(candidate) && candidate instanceof SVGGeometryElement)) return true;
          const matrix = candidate.getScreenCTM();
          return matrix !== null && candidate.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix.inverse()));
        });
        const occluded = occlusionOf(
          hits.filter((candidate) => paintedAfter(svg, runElement, candidate)),
          x,
          y,
        );
        if (occluded) return occluded;
        const underLayers = hits.filter((candidate) => !paintedAfter(svg, runElement, candidate));
        // The chart wrapper is painted behind its SVG marks. Prepending it
        // would hide the fill of the bar, slice, or label backing below a glyph.
        const chartLayers = svg ? underLayers.filter((candidate) => textRoot.contains(candidate)) : [];
        const candidates = [...new Set([...chartLayers, ...ownLayers, ...underLayers])];
        const resolved = resolvePaintStack(candidates);
        if (!resolved || resolved.kind === "unresolved") return resolved;
        const sharedIndex = resolved.layers.findIndex(
          (layer) =>
            ownLayers.includes(layer.element) && (layer.element === runElement || layer.element.contains(runElement)),
        );
        if (sharedIndex < 0) return resolved;
        const shared = resolved.layers[sharedIndex]!;
        const under = resolveSolidLayers(resolved.layers.slice(sharedIndex + 1));
        if (!under && (shared.opacity < 0.999 || shared.rawColor.a < 0.999)) {
          return { kind: "unresolved", source: `${shared.source}:opacity-backdrop` };
        }
        return {
          ...resolved,
          textGroup: {
            rawBackground: shared.rawColor,
            under: under ?? resolved.color,
            commonOpacity: shared.opacity,
            foregroundOnlyOpacity: shared.opacity > 0 ? clampAlpha(opacityThrough(runElement) / shared.opacity) : 0,
          },
        };
      } finally {
        styledTarget.style.visibility = priorVisibility;
        restoreSvgHitTesting?.();
      }
    };
    /**
     * The glyph and background pixels a reader sees. A label's own halo sits between its fill and whatever is under it,
     * unless a later mark hides both.
     */
    function visibleTextPair(foreground: Rgba, background: ResolvedPaint, run: Element, halo: Rgba | undefined) {
      const ownHalo = background.occludesText ? undefined : halo;
      const source = ownHalo ? `${background.source} + text:paint-order-stroke` : background.source;
      const group = background.textGroup;
      if (!group) {
        const runOpacity = opacityThrough(run);
        const opaqueBackground = { ...background.color, a: 1 };
        const visibleBackground = ownHalo
          ? composite({ ...ownHalo, a: clampAlpha(ownHalo.a * runOpacity) }, opaqueBackground)
          : background.color;
        const visibleForeground = composite(
          { ...foreground, a: clampAlpha(foreground.a * runOpacity) },
          { ...visibleBackground, a: 1 },
        );
        return { visibleForeground, visibleBackground, source };
      }
      const { foregroundOnlyOpacity, commonOpacity } = group;
      const under = { ...group.under, a: 1 };
      const rawBackground = ownHalo
        ? composite({ ...ownHalo, a: clampAlpha(ownHalo.a * foregroundOnlyOpacity) }, group.rawBackground)
        : group.rawBackground;
      const localTextPixel = composite(
        { ...foreground, a: clampAlpha(foreground.a * foregroundOnlyOpacity) },
        rawBackground,
      );
      return {
        visibleForeground: composite({ ...localTextPixel, a: clampAlpha(localTextPixel.a * commonOpacity) }, under),
        visibleBackground: composite({ ...rawBackground, a: clampAlpha(rawBackground.a * commonOpacity) }, under),
        source,
      };
    }
    function sampleTextRun(node: HTMLElement, textRun: Text) {
      let unresolved: string | undefined;
      let worst:
        | {
            ratio: number;
            required: number;
            foreground: string;
            background: string;
            source: string;
          }
        | undefined;

      const run: Element = textRun.parentElement ?? node;
      const computed = getComputedStyle(run);
      const foregroundCss = run.namespaceURI === "http://www.w3.org/2000/svg" ? computed.fill : computed.color;
      const range = document.createRange();
      range.selectNodeContents(textRun);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
      if (rects.length === 0) return { unresolved, worst };
      if (/^url\(/i.test(foregroundCss)) {
        unresolved ??= `${run.tagName.toLowerCase()}:foreground-image`;
        return { unresolved, worst };
      }
      const foreground = parseColor(foregroundCss);
      if (!foreground) {
        unresolved ??= `${run.tagName.toLowerCase()}:foreground-${foregroundCss || "unknown"}`;
        return { unresolved, worst };
      }
      const halo = svgTextHalo(run, computed);
      const fontSize = Number.parseFloat(computed.fontSize) || 0;
      const parsedWeight = Number.parseInt(computed.fontWeight, 10);
      const fontWeight = Number.isFinite(parsedWeight) ? parsedWeight : computed.fontWeight === "bold" ? 700 : 400;
      const required = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) ? 3 : 4.5;
      for (const runRect of rects) {
        const points: Array<[number, number]> = [
          [runRect.left + runRect.width * 0.5, runRect.top + runRect.height * 0.5],
          [runRect.left + Math.min(runRect.width * 0.2, 8), runRect.top + runRect.height * 0.5],
        ];
        for (const [x, y] of points) {
          const background = backgroundAt(node, run, x, y);
          if (!background) return { unresolved, worst };
          if (background.kind === "unresolved") {
            unresolved ??= background.source;
            return { unresolved, worst };
          }
          const { visibleForeground, visibleBackground, source } = visibleTextPair(foreground, background, run, halo);
          const ratio = contrast(visibleForeground, visibleBackground);
          if (!worst || ratio - required < worst.ratio - worst.required) {
            worst = {
              ratio,
              required,
              foreground: colorCss(visibleForeground),
              background: colorCss(visibleBackground),
              source,
            };
          }
        }
      }
      return { unresolved, worst };
    }

    function renderedNodeContrast(node: HTMLElement) {
      const hasContrastText =
        node.classList.contains("text") || node.classList.contains("chart") || node.classList.contains("table");
      let worstContrast:
        | {
            ratio: number;
            required: number;
            foreground: string;
            background: string;
            source: string;
          }
        | undefined;
      let contrastUnresolvedSource: string | undefined;
      if (hasContrastText && (node.textContent ?? "").trim()) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const textRuns: Text[] = [];
        let next = walker.nextNode();
        while (next) {
          if (next instanceof Text && (next.textContent ?? "").trim()) textRuns.push(next);
          next = walker.nextNode();
        }
        for (const textRun of textRuns) {
          const sample = sampleTextRun(node, textRun);
          if (sample.unresolved) contrastUnresolvedSource ??= sample.unresolved;
          if (
            sample.worst &&
            (!worstContrast ||
              sample.worst.ratio - sample.worst.required < worstContrast.ratio - worstContrast.required)
          ) {
            worstContrast = sample.worst;
          }
        }
      }
      return { worstContrast, contrastUnresolvedSource };
    }

    function renderedNodeSnapshot(node: HTMLElement) {
      const rect = node.getBoundingClientRect();
      const isText = node.classList.contains("text");
      const slideScale = slideRect.width > 0 ? slideRect.width / 960 : 1;
      const isHorizontalRule =
        node.classList.contains("shape") && rect.width >= 16 * slideScale && rect.height <= 4 * slideScale;
      const { worstContrast, contrastUnresolvedSource } = renderedNodeContrast(node);
      return {
        id: node.dataset.id || "unknown",
        type: isText ? "text" : isHorizontalRule ? "rule" : "element",
        layoutRole: (["footer", "content", "decoration"] as const).includes(
          node.dataset.layoutRole as "footer" | "content" | "decoration",
        )
          ? (node.dataset.layoutRole as "footer" | "content" | "decoration")
          : undefined,
        inherited: node.hasAttribute("data-inherited"),
        left: rect.left - slideRect.left,
        top: rect.top - slideRect.top,
        right: rect.right - slideRect.left,
        bottom: rect.bottom - slideRect.top,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        scrollHeight: node.scrollHeight,
        clientHeight: node.clientHeight,
        textColor: worstContrast?.foreground,
        backgroundColor: worstContrast?.background,
        backgroundSource: worstContrast?.source,
        contrastRatio: worstContrast?.ratio,
        requiredContrast: worstContrast?.required,
        contrastUnresolvedSource,
      };
    }

    return {
      slideWidth: slideRect.width,
      slideHeight: slideRect.height,
      fontsReady,
      nodes: Array.from(slide.querySelectorAll<HTMLElement>(".el")).map((node) => renderedNodeSnapshot(node)),
    };
  });
  return assessRenderedLayout(snapshot);
}

async function shotWithReuse(opts: {
  editorBaseUrl: string;
  projectRoot: string;
  pageIndex: number;
  nativeSlideSize?: boolean;
  requestHeaders?: Record<string, string>;
  getBrowser: () => Promise<RasterBrowser>;
}): Promise<PageRasterShot> {
  const browser = await opts.getBrowser();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  try {
    // Raster pages render another project in the shared editor process. Keep
    // their bootstrap /api/open request isolated so background QA cannot
    // replace the project currently shown in a user's browser tab.
    await page.setExtraHTTPHeaders({
      "X-OpenSlides-Project-View": "isolated",
      ...opts.requestHeaders,
    });
    const url = `${opts.editorBaseUrl}/index.html?project=${encodeURIComponent(opts.projectRoot)}&page=${opts.pageIndex}&workspace=0&render=1`;
    // networkidle never fires here: the editor page holds a live EventSource
    // stream and a poll loop for generation updates. DOM-ready plus the
    // #slide selector below is the real readiness gate.
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForSelector("#slide .el", { timeout: 20_000 });
    await page.addStyleTag({
      content: ".insert-pill,.pill-handle,.notes-link,.annot-tip,.more-menu,.ctx-bar{visibility:hidden!important}",
    });
    if (opts.nativeSlideSize) {
      await normalizeRasterPageToNativeSlideSize(page);
    }
    const slide = page.locator("#slide");
    const layout = await readRenderedLayout(page);
    const buf = await slide.screenshot({ type: "png" });
    const bytes = Buffer.from(buf);
    const box = await slide.boundingBox();
    // The bitmap's pixel size is what embedders lay out — Playwright rounds a
    // fractional CSS box up when rasterizing, so box.width/height can report
    // one device-pixel short of the actual PNG.
    const isPng = bytes.length >= 24 && bytes.readUInt32BE(12) === 0x49484452;
    return {
      bytes,
      width: isPng ? bytes.readUInt32BE(16) : Math.round(box?.width ?? 960),
      height: isPng ? bytes.readUInt32BE(20) : Math.round(box?.height ?? 540),
      layout,
    };
  } finally {
    await page.close();
  }
}

async function launchBrowser(runtimeFile: string): Promise<RasterBrowser> {
  if (!fs.existsSync(runtimeFile)) {
    throw new Error(`Pinned Playwright runtime is missing: ${runtimeFile}`);
  }
  const runtime = (await import(pathToFileURL(runtimeFile).href)) as {
    verifyPinnedRuntime?: () => unknown;
    launchPinnedChromium?: (opts?: { headless?: boolean }) => Promise<unknown>;
  };
  if (typeof runtime.verifyPinnedRuntime !== "function" || typeof runtime.launchPinnedChromium !== "function") {
    throw new Error(`Pinned Playwright runtime API mismatch: ${runtimeFile}`);
  }
  runtime.verifyPinnedRuntime();
  return (await runtime.launchPinnedChromium({ headless: true })) as RasterBrowser;
}

/**
 * One shared headless Chromium serves every raster call. Under a shared
 * intranet deployment many generation sessions can ask for page shots at
 * once; cap how many page renders run concurrently so a burst does not open
 * unbounded tabs/processes. Excess calls queue on this process-local slot.
 */
const rasterSlots = { running: 0, queue: [] as Array<() => void> };
function rasterConcurrency(): number {
  const raw = Number(process.env.SLIDESTUDIO_RASTER_CONCURRENCY || 4);
  return Number.isInteger(raw) && raw > 0 ? Math.min(raw, 32) : 4;
}
async function withRasterSlot<T>(fn: () => Promise<T>): Promise<T> {
  const cap = rasterConcurrency();
  if (rasterSlots.running >= cap) {
    await new Promise<void>((resolve) => rasterSlots.queue.push(resolve));
  }
  rasterSlots.running += 1;
  try {
    return await fn();
  } finally {
    rasterSlots.running -= 1;
    const next = rasterSlots.queue.shift();
    if (next) next();
  }
}

export function createPageRasterPort(opts: PageRasterPortOpts = {}): PageRasterPort {
  const editorBaseUrl = (opts.editorBaseUrl ?? editorUrlFromEnv())?.replace(/\/+$/, "");
  const runtimeFile = opts.pinnedRuntimePath ?? pinnedPlaywrightRuntimePath();
  const runtimeOk = Boolean(opts.screenshot) || rasterRuntimeReady(process.env, runtimeFile);
  const available = Boolean(opts.screenshot || editorBaseUrl) && runtimeOk;
  let browser: RasterBrowser | undefined;
  return {
    available,
    async close() {
      if (!browser) return;
      const b = browser;
      browser = undefined;
      await b.close().catch(() => undefined);
    },
    async render({ projectRoot, pageIndex }) {
      if (!available || (!editorBaseUrl && !opts.screenshot)) {
        const missingRuntime = Boolean(editorBaseUrl) && !runtimeOk;
        return {
          width: 960,
          height: 540,
          kind: "unavailable",
          note: missingRuntime
            ? `Pinned Playwright runtime is missing: ${runtimeFile}`
            : "page raster unavailable — no editor URL and no Playwright shot. You did not see the slide.",
        };
      }
      const root = path.resolve(projectRoot);
      if (!projectHasPptd(root)) {
        return {
          width: 960,
          height: 540,
          kind: "unavailable",
          note: "page raster unavailable — project has no .pptd manifest yet. write_page must persist first.",
        };
      }
      try {
        const shot = await withRasterSlot(() =>
          opts.screenshot
            ? opts.screenshot({
                editorBaseUrl: editorBaseUrl ?? "injected",
                projectRoot: root,
                pageIndex,
              })
            : shotWithReuse({
                editorBaseUrl: editorBaseUrl as string,
                projectRoot: root,
                pageIndex,
                nativeSlideSize: opts.nativeSlideSize ?? true,
                requestHeaders: opts.requestHeaders,
                getBrowser: async () => {
                  if (!browser) browser = await launchBrowser(runtimeFile);
                  return browser;
                },
              }),
        );
        if (!shot.bytes || shot.bytes.length < 64) {
          return {
            width: 960,
            height: 540,
            kind: "unavailable",
            note: "page raster returned empty PNG — you did not see the slide.",
          };
        }
        return {
          bytes: shot.bytes,
          width: shot.width,
          height: shot.height,
          kind: "native-slide",
          note: "native #slide screenshot — not official iframe, not background-only exportPageToPng",
          layout: shot.layout,
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/Pinned Playwright|Pinned Chromium/i.test(msg)) throw e;
        return {
          width: 960,
          height: 540,
          kind: "unavailable",
          note: `page raster failed (${msg.slice(0, 180)}). You did not see the slide.`,
        };
      }
    },
  };
}
