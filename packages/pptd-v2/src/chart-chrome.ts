import type { ChartElement, ChartSeries, TemplateChartStyle } from "./types.js";
import { chartScaleFraction } from "./chart-scale.js";
/**
 * Chart ink, palette, contrast, and text-measurement helpers. Kept beside
 * `chart-layout.ts` so the browser can load `/runtime/chart-chrome.js`.
 */
export const CHART_INK = { light: "#626976", dark: "#CBD5E1" } as const;
export const CHART_GRID = { light: "#E5E7EB", dark: "#475569" } as const;
export const CHART_INK_NEUTRAL = { light: "#626976", dark: "#D4D4D4" } as const;
export const CHART_GRID_NEUTRAL = { light: "#E5E5E5", dark: "#525252" } as const;

export type ChartTickMarkMode = "none" | "out" | "in" | "cross";

export type ChartChromeOverrides = Readonly<{
  ink?: Readonly<{ light?: string; dark?: string }>;
  grid?: Readonly<{ light?: string; dark?: string }>;
  gridVisible?: boolean;
  axisLineVisible?: boolean;
  tickMarks?: ChartTickMarkMode;
}>;

export type ChartChrome = Readonly<{
  ink: Readonly<{ light: string; dark: string }>;
  grid: Readonly<{ light: string; dark: string }>;
  gridVisible?: boolean;
  axisLineVisible?: boolean;
  tickMarks?: ChartTickMarkMode;
}>;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const TICK_MARK_MODES = new Set<ChartTickMarkMode>(["none", "out", "in", "cross"]);

function pickHex(candidate: string | undefined, fallback: string): string {
  return typeof candidate === "string" && HEX_COLOR.test(candidate.trim()) ? candidate.trim().toUpperCase() : fallback;
}

/** Chart ink and grid for a deck. Preserves legacy defaults unless `neutralChrome` or `chartChrome` is set. */
export function chartChrome(
  theme?: { neutralChrome?: boolean; chartChrome?: ChartChromeOverrides } | null,
): ChartChrome {
  const base =
    theme?.neutralChrome === true
      ? { ink: CHART_INK_NEUTRAL, grid: CHART_GRID_NEUTRAL }
      : { ink: CHART_INK, grid: CHART_GRID };
  const overrides = theme?.chartChrome;
  if (!overrides || typeof overrides !== "object") return base;
  const result: {
    ink: { light: string; dark: string };
    grid: { light: string; dark: string };
    gridVisible?: boolean;
    axisLineVisible?: boolean;
    tickMarks?: ChartTickMarkMode;
  } = {
    ink: {
      light: pickHex(overrides.ink?.light, base.ink.light),
      dark: pickHex(overrides.ink?.dark, base.ink.dark),
    },
    grid: {
      light: pickHex(overrides.grid?.light, base.grid.light),
      dark: pickHex(overrides.grid?.dark, base.grid.dark),
    },
  };
  if (typeof overrides.gridVisible === "boolean") result.gridVisible = overrides.gridVisible;
  if (typeof overrides.axisLineVisible === "boolean") {
    result.axisLineVisible = overrides.axisLineVisible;
  }
  if (overrides.tickMarks && TICK_MARK_MODES.has(overrides.tickMarks)) {
    result.tickMarks = overrides.tickMarks;
  }
  return result;
}

/** Palette shared by the canvas and the exporter. */
export const CHART_PALETTE = ["#2563EB", "#F59E0B", "#10B981", "#EF4444", "#8B5CF6"] as const;

function seriesFill(series: ChartSeries | undefined): string | undefined {
  const fill = series?.fill;
  if (typeof fill === "string") return fill.trim() || undefined;
  if (fill && typeof fill === "object" && "color" in fill) {
    const c = (fill as { color?: unknown }).color;
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return undefined;
}

/** Same swatch rule on both renderers: explicit `el.colors`, then series fill, then palette. */
export function chartSwatch(el: Pick<ChartElement, "colors" | "series">, index: number, seriesCount?: number): string {
  const dataSeriesCount = Math.max(0, ((el as ChartElement).data?.cols?.length ?? 1) - 1);
  const effectiveCount = seriesCount ?? Math.max(el.series.length, dataSeriesCount);
  const explicit =
    effectiveCount <= 1 ? el.colors?.[index]?.trim() || el.colors?.[0]?.trim() : el.colors?.[index]?.trim();
  if (explicit) return explicit;
  const direct = seriesFill(el.series[index]);
  if (direct) return direct;
  if (effectiveCount <= 1) {
    const single = seriesFill(el.series[0]);
    if (single) return single;
  }
  return CHART_PALETTE[index % CHART_PALETTE.length]!;
}

/** Separating axes of the regular radar polygon and an axis-aligned text box. */
export function intersectsRadarRing(
  count: number,
  radius: number,
  box: { x: number; y: number; w: number; h: number },
) {
  if (count < 3) return true;
  const right = radius * Math.sin((Math.round(count / 4) * 2 * Math.PI) / count);
  const bottom = radius * (count % 2 ? Math.cos(Math.PI / count) : 1);
  if (box.x >= right || box.x + box.w <= -right || box.y >= bottom || box.y + box.h <= -radius) {
    return false;
  }
  const apothem = radius * Math.cos(Math.PI / count);
  for (let i = 0; i < count; i++) {
    const normal = ((i + 0.5) * 2 * Math.PI) / count - Math.PI / 2;
    const nx = Math.cos(normal);
    const ny = Math.sin(normal);
    const near = nx * (nx > 0 ? box.x : box.x + box.w) + ny * (ny > 0 ? box.y : box.y + box.h);
    if (near >= apothem) return false;
  }
  return true;
}

/** Approximate rendered width of chart label text in px (with 10% safety pad). */
export function measureChartText(text: string, fontPx: number): number {
  let units = 0;
  for (const ch of Array.from(String(text))) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = cp >= 0x2e80 || (cp >= 0xff00 && cp <= 0xffef) || (cp >= 0x3000 && cp <= 0x303f);
    units += wide ? 1 : 0.56;
  }
  return units * fontPx * 1.1;
}

export function radarGeometry(plot: { x: number; y: number; w: number; h: number }) {
  return {
    cx: plot.x + plot.w / 2,
    cy: plot.y + plot.h / 2,
    radius: Math.max(0, Math.min(plot.w, plot.h) / 2 - 18),
  };
}

export function radarPoint(
  geometry: ReturnType<typeof radarGeometry>,
  scale: { min: number; max: number },
  index: number,
  count: number,
  value: number,
) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
  const r = geometry.radius * chartScaleFraction(value, scale.min, scale.max);
  return { x: geometry.cx + r * Math.cos(angle), y: geometry.cy + r * Math.sin(angle), angle };
}

export type Rect = Readonly<{ x: number; y: number; w: number; h: number }>;
export type Point = Readonly<{ x: number; y: number }>;

export const CHART_TEXT_PX = {
  title: 14,
  legend: 10,
  tick: 10,
  category: 10,
  dataLabel: 10,
  axisTitle: 10,
  scatterLabel: 10,
} as const;

/** Marker the chart XML patcher splits into `<a:latin>` and `<a:ea>`. */
export const CHART_FONT_FACE = "Arial***微软雅黑";

function hexLuminance(fill: string | undefined): number | undefined {
  const hex = fill?.replace(/^#/, "");
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return channel(0) * 0.2126 + channel(2) * 0.7152 + channel(4) * 0.0722;
}

/** WCAG 2.1 contrast ratio between two 6-digit hex colors, or undefined if either is invalid. */
export function hexContrastRatio(fg: string | undefined, bg: string | undefined): number | undefined {
  const l1 = hexLuminance(fg);
  const l2 = hexLuminance(bg);
  if (l1 === undefined || l2 === undefined) return undefined;
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Composite a 6-digit hex fill over #FFFFFF at opacity alpha in [0, 1]. */
export function blendHexOverWhite(fill: string | undefined, alpha: number): string | undefined {
  const hex = fill?.replace(/^#/, "");
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  const a = Math.max(0, Math.min(1, alpha));
  const mix = (offset: number) =>
    Math.round(parseInt(hex.slice(offset, offset + 2), 16) * a + 255 * (1 - a))
      .toString(16)
      .padStart(2, "0");
  return `#${mix(0)}${mix(2)}${mix(4)}`.toUpperCase();
}

/** Choose the stronger WCAG contrast against a segment, including per-point fills. */
export function segmentLabelInk(fill: string | undefined) {
  const luminance = hexLuminance(fill);
  if (luminance === undefined) return undefined;
  return 1.05 / (luminance + 0.05) > (luminance + 0.05) / (0.0165 + 0.05) ? "#FFFFFF" : "#1F2329";
}

/** Estimate rendered width (px) of a bold numeric/text data label inside a bar segment. */
export function estimateInsideLabelWidth(text: string, fontPx: number): number {
  let units = 0;
  for (const ch of Array.from(String(text))) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = cp >= 0x2e80 || (cp >= 0xff00 && cp <= 0xffef) || (cp >= 0x3000 && cp <= 0x303f);
    if (wide) units += 1;
    else if (",.:; -".includes(ch)) units += 0.3;
    else units += 0.56;
  }
  return units * fontPx * 1.08;
}

/** Inside-bar label ink with horizontal-overflow fallback so white text never spills onto a light canvas. */
export function insideSegmentLabelInk(
  fill: string | undefined,
  labelWidthPx: number,
  segmentWidthPx: number,
  fallbackInk = "#1F2329",
): string | undefined {
  const ink = segmentLabelInk(fill);
  if (!ink) return undefined;
  if (ink === "#FFFFFF" && segmentWidthPx > 0 && labelWidthPx > segmentWidthPx - 1) {
    return fallbackInk;
  }
  return ink;
}

/** Fixed template point sizes use the 960 × 540 slide's own point coordinates. */
export function chartPointScale(style?: TemplateChartStyle) {
  return style?.scaleTextAndStrokes === false ? 1 : 4 / 3;
}

export type LegendPosition = "topRight" | "top" | "bottom" | "left" | "right";
export type LegendSpec = Readonly<{ show: boolean; position: LegendPosition }>;

export const LEGEND_POSITION_ALIASES: Record<string, LegendPosition> = {
  topright: "topRight",
  tr: "topRight",
  top: "top",
  t: "top",
  bottom: "bottom",
  b: "bottom",
  left: "left",
  l: "left",
  right: "right",
  r: "right",
};

export function explicitLegendPosition(legend: unknown): LegendPosition | undefined {
  if (!legend || typeof legend !== "object" || !("position" in legend)) return undefined;
  return LEGEND_POSITION_ALIASES[String(legend.position).trim().toLowerCase()];
}

export const legendCode = { topRight: "tr", top: "t", bottom: "b", left: "l", right: "r" } as const;

export function resolveChartLegend(legend: ChartElement["legend"]): LegendSpec {
  if (legend === true) return { show: true, position: "right" };
  if (!legend || typeof legend !== "object") return { show: false, position: "right" };
  const record = legend as Record<string, unknown>;
  const show = record.show === undefined ? true : Boolean(record.show);
  return { show, position: explicitLegendPosition(legend) ?? "right" };
}

/** Consecutive parent runs, with an exclusive end for slot and cache calculations. */
export function categoryGroups(parents: readonly string[], ancestors: readonly string[][] = []) {
  const groups: Array<{ label: string; start: number; end: number }> = [];
  for (const [index, label] of parents.entries()) {
    const previous = groups.at(-1);
    if (previous?.label === label && ancestors.every((level) => level[index - 1] === level[index])) {
      previous.end = index + 1;
    } else {
      groups.push({ label, start: index, end: index + 1 });
    }
  }
  return groups;
}

/** Measure the same slide-space text in layout reservations and paint. */
export function chartMetrics(style?: TemplateChartStyle, labels = true) {
  const px = (pt: number | undefined, fallback: number) => (pt === undefined ? fallback : pt * chartPointScale(style));
  const defaults = CHART_TEXT_PX;
  return {
    fonts: {
      title: px(style?.titleFontPt ?? (style?.nativeChartTitle ? 12 : undefined), defaults.title),
      legend: px(style?.legendFontPt, defaults.legend),
      tick: px(style?.axisFontPt, defaults.tick),
      category: px(style?.axisFontPt, defaults.category),
      axisTitle: px(style?.axisFontPt, defaults.axisTitle),
      dataLabel: px(style?.dataLabelFontPt, defaults.dataLabel),
      scatterLabel: px(style?.dataLabelFontPt, defaults.scatterLabel),
    },
    showGrid: style?.showMajorGridlines !== false,
    showTicks: !(style?.hideValueAxisLabelsWhenDataLabeled && labels),
  };
}

function findWrapBreakIndex(chars: string[], fit: number): number {
  for (let i = fit; i >= Math.max(2, fit - 3); i--) {
    const prev = chars[i - 1];
    const curr = chars[i];
    if (prev && /[\/、，,：: ）) -]/.test(prev)) return i;
    if (curr && /[（(]/.test(curr)) return i;
  }
  return fit;
}

function splitSlashSegment(part: string, limit: number, fontPx: number): string[] | null {
  const slash = part.indexOf("/");
  if (slash <= 1 || slash >= part.length - 2) return null;
  const left = part.slice(0, slash + 1);
  const right = part.slice(slash + 1);
  return measureChartText(left, fontPx) <= limit && measureChartText(right, fontPx) <= limit ? [left, right] : null;
}

function wrapSingleSegment(part: string, limit: number, fontPx: number, budget: number): string[] {
  if (measureChartText(part, fontPx) <= limit) return [part];
  if (budget > 1) {
    const slashed = splitSlashSegment(part, limit, fontPx);
    if (slashed) return slashed;
  }
  const lines: string[] = [];
  let rest = part;
  while (rest && lines.length < budget) {
    if (lines.length === budget - 1 || measureChartText(rest, fontPx) <= limit) {
      lines.push(rest);
      break;
    }
    const chars = Array.from(rest);
    let fit = 1;
    while (fit < chars.length && measureChartText(chars.slice(0, fit + 1).join(""), fontPx) <= limit) {
      fit += 1;
    }
    const cut = findWrapBreakIndex(chars, fit);
    const rawHead = chars.slice(0, cut).join("");
    lines.push(/\s$/.test(rawHead) ? rawHead.replace(/\s+$/, " ") : rawHead.trimEnd());
    rest = chars.slice(cut).join("").trimStart();
  }
  return lines;
}

/** Wrap a category label into readable lines up to maxLines without crushing glyphs horizontally. */
export function wrapParentLines(label: string, maxW: number, fontPx: number, maxLines = 3) {
  const cap = Math.max(1, maxLines);
  const explicit = label
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (explicit.length === 0) return [label];
  const limit = Math.max(fontPx * 1.8, maxW * 1.05);
  const out: string[] = [];
  for (const part of explicit) {
    if (out.length >= cap) break;
    out.push(...wrapSingleSegment(part, limit, fontPx, cap - out.length));
  }
  return out.length ? out.slice(0, cap) : [label];
}

/** Reserve space for category names and the end tick outside the horizontal plot. */
export function horizontalBarPlot(plot: Rect, categories: string[], categoryPx: number, margin = 0): Rect {
  const x = categories.length ? plot.x + widestChartText(categories, categoryPx) + 8 : plot.x;
  return { x, y: plot.y, w: Math.max(1, plot.x + plot.w - x - margin), h: plot.h };
}

export function maxCategoryLines(labels: readonly string[]) {
  return labels.reduce((m, l) => Math.max(m, String(l).split(/\n+/).filter(Boolean).length), 1);
}

export function widestChartText(labels: string[], fontPx: number) {
  return labels.reduce((best, label) => Math.max(best, measureChartText(String(label), fontPx)), 0);
}

export type BarFadeOpts = {
  barFillMode?: TemplateChartStyle["barFillMode"];
  barFadeBottomAlpha?: number;
};

export type ColoredBarRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  seriesIndex: number;
  pointIndex: number;
  colorHex?: string;
};

export function fadedBarHex(
  r: Pick<ColoredBarRect, "y" | "h" | "colorHex">,
  midY: number,
  opts: BarFadeOpts,
): string | undefined {
  if (!r.colorHex) return undefined;
  if (opts.barFillMode !== "vertical-fade" || r.h <= 0) return r.colorHex;
  const t = Math.max(0, Math.min(1, (midY - r.y) / r.h));
  const bottomAlpha = Math.max(0, Math.min(1, (opts.barFadeBottomAlpha ?? 20000) / 100000));
  return blendHexOverWhite(r.colorHex, 1 - t * (1 - bottomAlpha)) ?? r.colorHex;
}

export function isLowContrastBarStraddle(
  labelColor: string | undefined,
  left: number,
  right: number,
  cy: number,
  fontPx: number,
  rectangles: readonly ColoredBarRect[],
  fade: BarFadeOpts,
): boolean {
  return rectangles.some((r) => {
    if (!(r.x - 1.5 < right && r.x + r.w + 1.5 > left && cy > r.y && cy - fontPx < r.y + r.h)) {
      return false;
    }
    if (r.x <= left && r.x + r.w >= right) return false;
    const bg = fadedBarHex(r, cy - fontPx / 2, fade);
    if (!bg) return false;
    const ratio = hexContrastRatio(labelColor ?? "#262626", bg);
    return ratio !== undefined && ratio < 3.0;
  });
}

export function resolveOverlayLabelInk(input: {
  px: number;
  midY: number;
  fontPx: number;
  text: string;
  labelColor?: string;
  seriesIndex: number;
  pointIndex: number;
  owner: ColoredBarRect | undefined;
  rectangles: readonly ColoredBarRect[];
  fade: BarFadeOpts;
}): { ink?: string; inkOverride?: boolean } {
  const under = input.rectangles.find(
    (r) => input.px >= r.x && input.px <= r.x + r.w && input.midY >= r.y && input.midY <= r.y + r.h,
  );
  if (!under?.colorHex) return {};
  const fadedHex = fadedBarHex(under, input.midY, input.fade) ?? under.colorHex;
  const labelWidthPx = estimateInsideLabelWidth(input.text, input.fontPx);
  if (input.labelColor) {
    const ratio = hexContrastRatio(input.labelColor, fadedHex);
    if (ratio !== undefined && ratio < 3.0) {
      const fallback = insideSegmentLabelInk(fadedHex, labelWidthPx, under.w);
      if (fallback) return { ink: fallback, inkOverride: true };
    }
    return {};
  }
  const sameOwner = input.owner && under.seriesIndex === input.seriesIndex && under.pointIndex === input.pointIndex;
  return {
    ink: insideSegmentLabelInk(sameOwner ? under.colorHex : fadedHex, labelWidthPx, under.w),
  };
}
