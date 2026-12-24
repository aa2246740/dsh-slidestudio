/**
 * Shared chart layout, scale, and text contract. Served to the browser as
 * `/runtime/chart-layout.js`; keep it free of Node-only APIs.
 */
import {
  CHART_TEXT_PX,
  categoryGroups,
  maxCategoryLines,
  measureChartText,
  widestChartText,
  wrapParentLines,
  type LegendPosition,
  type LegendSpec,
  type Point,
  type Rect,
} from "./chart-chrome.js";

export {
  CHART_FONT_FACE,
  CHART_GRID,
  CHART_GRID_NEUTRAL,
  CHART_INK,
  CHART_INK_NEUTRAL,
  CHART_PALETTE,
  CHART_TEXT_PX,
  blendHexOverWhite,
  categoryGroups,
  chartChrome,
  chartMetrics,
  chartPointScale,
  chartSwatch,
  estimateInsideLabelWidth,
  explicitLegendPosition,
  hexContrastRatio,
  horizontalBarPlot,
  insideSegmentLabelInk,
  legendCode,
  measureChartText,
  radarGeometry,
  radarPoint,
  resolveChartLegend,
  segmentLabelInk,
  widestChartText,
  wrapParentLines,
  type ChartChrome,
  type LegendPosition,
  type LegendSpec,
  type Point,
  type Rect,
} from "./chart-chrome.js";
export {
  alignedSecondaryScale,
  boundScale,
  categoricalAxes,
  chartScaleFraction,
  chartNumberFormatCode,
  chartZeroHiddenFormatCode,
  clampDouble,
  formatChartValue,
  formatChartValueWithCode,
  isPercentFormatCode,
  niceScale,
  percentText,
  resolveAxisFormatCode,
  seriesDecimals,
  widestTickText,
  type ChartScale,
} from "./chart-scale.js";
export { planRadarLabelOffsets } from "./chart-plan.js";
export { planChartLabelOffsets } from "./chart-label-plan.js";
export { chartFrame } from "./chart-frame.js";

export type ChartLayoutOptions = {
  compact?: boolean;
  radial?: boolean;
  hideValueAxisLabels?: boolean;
  textPx?: Readonly<Record<keyof typeof CHART_TEXT_PX, number>>;
  title?: string;
  legend: LegendSpec;
  legendItems: string[];
  widestTickLabel: string;
  widestCategoryLabel?: string;
  categoryLabels?: readonly string[];
  categoryCount: number;
  categoryLevels?: string[][];
  orientation?: "horizontal" | "vertical";
  hasSecondaryAxis?: boolean;
  widestSecondaryTickLabel?: string;
  reserveBelowLabel?: boolean;
  axis?: { x?: string; y?: string; secondaryY?: string };
};

export type LegendItemLayout = Readonly<{
  name: string;
  swatch: Rect;
  text: Rect;
  textAnchor: Point;
}>;

export type LegendLayout = Readonly<{
  position: LegendPosition;
  area: Rect;
  items: LegendItemLayout[];
}>;

export type ChartLayout = Readonly<{
  title?: Rect;
  plot: Rect;
  legend?: LegendLayout;
  categoryBand?: Rect;
  categoryRowHeights?: number[];
  categoryColumns?: Rect;
  axisTitleX?: Rect;
  axisTitleY?: Rect;
  axisTitleSecondaryY?: Rect;
}>;

const LEGEND_SWATCH = 9;
const LEGEND_ITEM_GAP = 16;
const LEGEND_ENTRY_PAD = 8;
const LEGEND_LINE_H = 14;

function legendRows(
  items: string[],
  maxWidth: number,
  fontPx: number,
): { rows: number; width: number; positions: Array<{ x: number; y: number; w: number }> } {
  const positions: Array<{ x: number; y: number; w: number }> = [];
  let x = 0;
  let row = 0;
  let widest = 0;
  for (const name of items) {
    const itemW = measureChartText(name, fontPx);
    const entry = LEGEND_SWATCH + 4 + itemW + LEGEND_ENTRY_PAD;
    if (x > 0 && x + entry > maxWidth) {
      row += 1;
      x = 0;
    }
    positions.push({ x, y: row * (LEGEND_LINE_H + 2), w: itemW });
    widest = Math.max(widest, x + entry);
    x += entry + LEGEND_ITEM_GAP;
  }
  return { rows: row + 1, width: widest, positions };
}

type LayoutEdges = { top: number; bottom: number; left: number; right: number };

function layoutHorizontalLegend(
  items: string[],
  position: "top" | "bottom" | "topRight",
  edges: LayoutEdges,
  fontPx: number,
  categoryPx: number,
  compact: boolean,
  radial: boolean,
): LegendLayout {
  const laid = legendRows(items, Math.max(60, edges.right - edges.left - 8), fontPx);
  const areaH = laid.rows * (LEGEND_LINE_H + 2) + (compact ? 0 : 4);
  const y = position === "bottom" ? edges.bottom - areaH - 2 : edges.top;
  const areaWidth = Math.min(edges.right - edges.left - 8, laid.width + 8);
  const area: Rect = {
    x: position === "topRight" ? edges.right - areaWidth - 4 : edges.left + 4,
    y,
    w: areaWidth,
    h: areaH,
  };
  if (position === "bottom") edges.bottom = area.y - 4;
  else if (radial && position === "topRight") edges.top += categoryPx + 6;
  else edges.top = area.y + area.h + (compact ? 4.01 : 4);
  return {
    position,
    area,
    items: laid.positions.map((p, i) => ({
      name: items[i]!,
      swatch: { x: area.x + 4 + p.x, y: area.y + p.y + 2, w: LEGEND_SWATCH, h: LEGEND_SWATCH },
      text: {
        x: area.x + 4 + p.x + LEGEND_SWATCH + 4,
        y: area.y + p.y,
        w: p.w + 4,
        h: LEGEND_LINE_H,
      },
      textAnchor: { x: area.x + 4 + p.x + LEGEND_SWATCH + 4, y: area.y + p.y + fontPx },
    })),
  };
}

function layoutColumnLegend(
  items: string[],
  position: "left" | "right",
  edges: LayoutEdges,
  fontPx: number,
): LegendLayout {
  const widestItem = Math.max(...items.map((name) => measureChartText(name, fontPx)));
  const colW = Math.min(Math.max(56, edges.right - edges.left - 60), LEGEND_SWATCH + 4 + widestItem + 12);
  const areaH = items.length * (LEGEND_LINE_H + 2) + 4;
  const x = position === "left" ? edges.left + 4 : edges.right - colW - 4;
  const y = Math.min(Math.max(edges.top, edges.top + (edges.bottom - edges.top - areaH) / 2), edges.bottom - areaH);
  const area: Rect = {
    x,
    y: Math.max(edges.top, y),
    w: colW,
    h: Math.min(areaH, edges.bottom - edges.top),
  };
  if (position === "left") edges.left = area.x + area.w + 4;
  else edges.right = area.x - 6;
  return {
    position,
    area,
    items: items.map((name, i) => ({
      name,
      swatch: {
        x: area.x + 4,
        y: area.y + 4 + i * (LEGEND_LINE_H + 2) + 2,
        w: LEGEND_SWATCH,
        h: LEGEND_SWATCH,
      },
      text: {
        x: area.x + 4 + LEGEND_SWATCH + 4,
        y: area.y + 4 + i * (LEGEND_LINE_H + 2),
        w: Math.max(4, area.w - LEGEND_SWATCH - 12),
        h: LEGEND_LINE_H,
      },
      textAnchor: {
        x: area.x + 4 + LEGEND_SWATCH + 4,
        y: area.y + 4 + i * (LEGEND_LINE_H + 2) + fontPx,
      },
    })),
  };
}

function computeCategoryRowHeights(
  levels: string[][],
  slotW: number,
  categoryCount: number,
  categoryPx: number,
): number[] {
  return levels.map((level, index) => {
    const leaf = index === levels.length - 1;
    const groups = leaf
      ? level.map((label, start) => ({ label, start, end: start + 1 }))
      : categoryGroups(level, levels.slice(0, index));
    const lines = Math.max(
      1,
      ...groups.map(
        ({ label, start, end }) =>
          wrapParentLines(
            label,
            Math.max(1, (end - start) * (slotW - 6 / Math.max(1, categoryCount)) - 6),
            categoryPx,
            leaf ? 4 : 3,
          ).length,
      ),
    );
    return categoryPx + 8 + (lines - 1) * categoryPx * 1.22;
  });
}

function reserveAxisTitles(opts: ChartLayoutOptions, edges: LayoutEdges, w: number, axisTitlePx: number) {
  let axisTitleX: Rect | undefined;
  if (opts.axis?.x?.trim()) {
    const band = axisTitlePx * (1 + 1.2 * (opts.axis.x.split(/\n+/).length - 1)) + 4;
    axisTitleX = { x: 0, y: edges.bottom - band, w, h: band };
    edges.bottom -= band + ((opts.categoryLevels?.length ?? 0) >= 2 ? 8 : 2);
  }
  let axisTitleY: Rect | undefined;
  if (opts.axis?.y?.trim()) {
    const band = axisTitlePx + 4;
    axisTitleY = { x: 0, y: edges.top, w: band, h: Math.max(1, edges.bottom - edges.top) };
    edges.left += band + 2;
  }
  let axisTitleSecondaryY: Rect | undefined;
  if (opts.hasSecondaryAxis && opts.axis?.secondaryY?.trim()) {
    const band = axisTitlePx + 4;
    axisTitleSecondaryY = {
      x: w - band,
      y: edges.top,
      w: band,
      h: Math.max(1, edges.bottom - edges.top),
    };
    edges.right -= band + 2;
  }
  return { axisTitleX, axisTitleY, axisTitleSecondaryY };
}

function reserveCategoryBand(
  opts: ChartLayoutOptions,
  edges: LayoutEdges,
  categoryPx: number,
): { categoryBand: Rect; categoryRowHeights?: number[] } {
  const rawCats = opts.categoryLabels?.length ? opts.categoryLabels : [opts.widestCategoryLabel ?? ""];
  const explicitCatLines = maxCategoryLines(rawCats);
  const catW = widestChartText(
    rawCats.flatMap((s) => String(s).split(/\n+/)),
    categoryPx,
  );
  const slotW = (edges.right - edges.left) / Math.max(1, opts.categoryCount);
  const singleWrapped = opts.radial
    ? 1
    : Math.max(1, ...rawCats.map((c) => wrapParentLines(String(c), Math.max(18, slotW - 5), categoryPx, 3).length));
  const wrapLines = Math.max(singleWrapped, catW > slotW * (opts.compact ? 1.35 : 1.15) && catW > 40 ? 2 : 1);
  const catLines = Math.min(3, Math.max(explicitCatLines, wrapLines));
  const multiLevel = (opts.categoryLevels?.length ?? 0) >= 2;
  const horizontal = opts.orientation === "horizontal";
  const categoryRowHeights =
    multiLevel && !horizontal
      ? computeCategoryRowHeights(opts.categoryLevels!, slotW, opts.categoryCount, categoryPx)
      : undefined;
  const catH = opts.radial
    ? Math.round(categoryPx + 2)
    : (categoryRowHeights?.reduce((sum, row) => sum + row, 0) ?? catLines * (categoryPx + 3) + 2);
  const categoryBand: Rect = {
    x: edges.left,
    y: edges.bottom - catH,
    w: Math.max(1, edges.right - edges.left),
    h: catH,
  };
  edges.bottom -= catH;
  return { categoryBand, categoryRowHeights };
}

function reserveHorizontalCategoryColumns(
  opts: ChartLayoutOptions,
  edges: LayoutEdges,
  categoryPx: number,
): Rect | undefined {
  if ((opts.categoryLevels?.length ?? 0) < 2 || opts.orientation !== "horizontal") return undefined;
  const labelWidth = opts
    .categoryLevels!.flat()
    .reduce((width, label) => Math.max(width, measureChartText(label, categoryPx)), 0);
  const width = Math.min(opts.categoryLevels!.length * (labelWidth + 10), Math.max(0, edges.right - edges.left) * 0.45);
  const rect: Rect = { x: edges.left, y: edges.top, w: width, h: Math.max(1, edges.bottom - edges.top) };
  edges.left += width;
  return rect;
}

function reserveLegend(
  opts: ChartLayoutOptions,
  edges: LayoutEdges,
  legendPx: number,
  categoryPx: number,
): LegendLayout | undefined {
  const items = (opts.legendItems ?? []).filter((name) => String(name).trim());
  if (!opts.legend.show || !items.length) return undefined;
  const pos = opts.legend.position;
  return pos === "bottom" || pos === "top" || pos === "topRight"
    ? layoutHorizontalLegend(items, pos, edges, legendPx, categoryPx, Boolean(opts.compact), Boolean(opts.radial))
    : layoutColumnLegend(items, pos, edges, legendPx);
}

/** Compute element-relative geometry shared by canvas painters and PPTX exporter. */
export function chartLayout(bounds: { w: number; h: number }, opts: ChartLayoutOptions): ChartLayout {
  const fonts = opts.textPx ?? CHART_TEXT_PX;
  const w = Math.max(40, bounds.w);
  const h = Math.max(40, bounds.h);
  const edges: LayoutEdges = { top: 10, bottom: h, left: 0, right: w };
  const title = opts.title?.trim()
    ? ({
        x: 12,
        y: opts.compact ? 2 : 6,
        w: Math.max(1, w - 24),
        h: fonts.title + (opts.compact ? 2 : 4),
      } as Rect)
    : undefined;
  if (title) edges.top = opts.compact ? Math.ceil(fonts.title * 1.35 + 8) : title.y + title.h + 6;
  const { axisTitleX, axisTitleY, axisTitleSecondaryY } = reserveAxisTitles(opts, edges, w, fonts.axisTitle);
  const legend = reserveLegend(opts, edges, fonts.legend, fonts.category);
  if (!opts.hideValueAxisLabels && !opts.radial) {
    const tickCap = Math.max(0, edges.right - edges.left) * 0.28;
    edges.left += Math.min(measureChartText(opts.widestTickLabel || "0", fonts.tick), tickCap) + 8;
    if (opts.hasSecondaryAxis) {
      const secondaryW = measureChartText(opts.widestSecondaryTickLabel || "0", fonts.tick);
      edges.right -= Math.min(secondaryW, tickCap) + 8;
    }
  }
  const { categoryBand, categoryRowHeights } = reserveCategoryBand(opts, edges, fonts.category);
  if (!opts.compact) edges.top += fonts.dataLabel + 4;
  if (opts.reserveBelowLabel && !opts.compact) edges.bottom -= fonts.dataLabel + 4;
  edges.left += opts.radial ? 4 : 2;
  edges.right -= 4;
  edges.bottom -= 4;
  const categoryColumns = reserveHorizontalCategoryColumns(opts, edges, fonts.category);
  const plot: Rect = {
    x: edges.left,
    y: edges.top,
    w: Math.max(1, edges.right - edges.left),
    h: Math.max(1, edges.bottom - edges.top),
  };
  return {
    title,
    plot,
    legend,
    categoryBand,
    ...(categoryRowHeights ? { categoryRowHeights } : {}),
    axisTitleX,
    axisTitleY,
    axisTitleSecondaryY,
    ...(categoryColumns ? { categoryColumns } : {}),
  };
}
