import type { ChartElement, ChartGrouping, ChartSeriesLineStyle } from "./types.js";
import { planDualAxisCorridors, presentValues, stackedCategory } from "./chart-plan.js";
import { columnIndex, finiteNumber, missingObservation } from "./chart-columns.js";
import { clampDouble, niceScale, type ChartScale } from "./chart-scale.js";

export type { WaterfallBar, WaterfallChartModel } from "./chart-waterfall.js";
export { waterfallChartModel } from "./chart-waterfall.js";
export { chartDraftData, chartGridData, chartNumberCell, pasteChartTable } from "./chart-columns.js";
export type { ScatterChartModel, ScatterLabelPlacement, ScatterLabelPoint, ScatterPoint } from "./chart-scatter.js";
export { placeScatterLabels, scatterChartModel } from "./chart-scatter.js";

export type SupportedChartKind = "bar" | "line" | "pie" | "area" | "waterfall" | "scatter" | "radar" | "doughnut";

/** Chart kinds that share the categorical data contract (categories plus value series). */
export type CategoricalKind = "bar" | "line" | "area" | "pie" | "radar" | "doughnut";

export type CategoricalChartSeries = {
  name: string;
  values: number[];
  /** True at row indexes whose source cell in `data.rows` was null/blank (distinct from real 0). */
  missing?: boolean[];
  kind: CategoricalKind;
  axis: "primary" | "secondary";
  formatCode?: string;
  lineStyle?: ChartSeriesLineStyle;
  pointColors?: string[];
  labelColor?: string;
};

export type CategoricalChartModel = {
  kind: CategoricalKind;
  /** Bar grouping; always `clustered` unless the kind is `bar`. */
  grouping: ChartGrouping;
  orientation: "vertical" | "horizontal";
  categories: string[];
  categoryLevels?: string[][];
  series: CategoricalChartSeries[];
  /** @deprecated use `scale.max`; kept for compatibility. */
  valueMax: number;
  /** Shared nice value axis (supports negatives and values < 1). */
  scale: ChartScale;
  secondaryScale?: ChartScale;
};

type ChartSemanticInput = Pick<ChartElement, "data" | "series" | "grouping" | "axis" | "labels">;

const CATEGORICAL_KINDS = new Set<CategoricalKind>(["line", "area", "pie", "radar", "doughnut"]);

function categoricalKind(raw: unknown): CategoricalKind {
  const type = String(raw ?? "bar")
    .trim()
    .toLowerCase() as CategoricalKind;
  return CATEGORICAL_KINDS.has(type) ? type : "bar";
}

const SUPPORTED_KINDS = new Set<SupportedChartKind>([
  "line",
  "pie",
  "area",
  "waterfall",
  "scatter",
  "radar",
  "doughnut",
]);

export function chartKind(input: ChartSemanticInput): SupportedChartKind {
  const raw = String(input.series[0]?.type ?? "bar")
    .trim()
    .toLowerCase() as SupportedChartKind;
  return SUPPORTED_KINDS.has(raw) ? raw : "bar";
}

/** Bar grouping from the chart element. Anything other than stacked or percentStacked is clustered. */
export function chartGrouping(input: Pick<ChartElement, "grouping">): ChartGrouping {
  return input.grouping === "stacked" || input.grouping === "percentStacked" ? input.grouping : "clustered";
}

function groupedScale(series: CategoricalChartSeries[], grouping: ChartGrouping, tight: boolean): ChartScale {
  if (grouping === "percentStacked") {
    const negative = series.some((item) => item.kind === "bar" && presentValues(item).some((value) => value < 0));
    return niceScale(negative ? [-1, 1] : [0, 1], { includeZero: true });
  }
  if (grouping === "clustered") {
    const values = series.flatMap(presentValues);
    if (tight && values.length) {
      const min = Math.min(...values);
      const max = Math.max(...values);
      if (min > 0 && min / max > 0.78) {
        const span = max - min || max * 0.1;
        return niceScale([Math.max(0, min - span * 0.6), clampDouble(max + span * 0.35)]);
      }
    }
    return niceScale(values, { includeZero: series.some((s) => s.kind !== "radar") });
  }
  const bars = series.filter((item) => item.kind === "bar");
  const others = series.filter((item) => item.kind !== "bar");
  const categoryCount = Math.max(0, ...bars.map((item) => item.values.length));
  const totals: number[] = [];
  for (let index = 0; index < categoryCount; index += 1) {
    const { positive, negative } = stackedCategory(bars, index, false);
    totals.push(positive, negative);
  }
  return niceScale([...totals, ...others.flatMap(presentValues)], { includeZero: true });
}

function isNumericColumn(input: ChartSemanticInput, index: number): boolean {
  const populated = input.data.rows
    .map((row) => row[index])
    .filter((value) => value != null && String(value).trim() !== "");
  return populated.length > 0 && populated.every((value) => Number.isFinite(Number(value)));
}

function encodedColumnIndex(input: ChartSemanticInput, encodedName: string | undefined): number {
  if (!encodedName) return -1;
  return input.data.cols.indexOf(encodedName);
}

/** Keep category validation and painting in sync for reversed bar encodings. */
export function cartesianColumns(input: ChartSemanticInput) {
  const kind = chartKind(input);
  const first = input.series[0];
  const cols = input.data.cols;
  const declaredX = encodedColumnIndex(input, first?.encode?.x);
  const declaredY = encodedColumnIndex(input, first?.encode?.y);
  const xIndex = declaredX >= 0 ? declaredX : 0;
  const fallbackY = cols.findIndex((_, index) => index !== xIndex && isNumericColumn(input, index));
  const yIndex = declaredY >= 0 ? declaredY : fallbackY >= 0 ? fallbackY : Math.min(1, Math.max(0, cols.length - 1));
  const leaves = input.data.categoryLevels?.at(-1);
  const empty = (index: number) => input.data.rows.every((row) => !String(row[index] ?? "").trim());
  const reversed =
    kind === "bar" &&
    !empty(yIndex) &&
    ((isNumericColumn(input, xIndex) && !isNumericColumn(input, yIndex)) ||
      (empty(xIndex) &&
        Array.isArray(leaves) &&
        input.data.rows.every((row, i) => String(row[yIndex] ?? "") === leaves[i])));
  const orientation = reversed ? "horizontal" : "vertical";
  const categoryIndex = orientation === "horizontal" ? yIndex : xIndex;
  const valueKey = orientation === "horizontal" ? "x" : "y";
  return { categoryIndex, valueKey, orientation, yIndex } as const;
}

const VALID_LINE_STYLES = new Set<ChartSeriesLineStyle>(["solid", "dashed", "dotted", "none"]);

function cleanLineStyle(raw: string | undefined): ChartSeriesLineStyle | undefined {
  return raw && VALID_LINE_STYLES.has(raw as ChartSeriesLineStyle) ? (raw as ChartSeriesLineStyle) : undefined;
}

function cleanPointColors(raw: readonly string[] | undefined): string[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  return raw.map((color) => String(color ?? "").trim());
}

function buildPieOrDoughnutModel(input: ChartSemanticInput, kind: "pie" | "doughnut"): CategoricalChartModel {
  const first = input.series[0];
  const { cols, rows } = input.data;
  const categoryIndex = chartCategoryIndex(input);
  const declaredValue =
    encodedColumnIndex(input, first?.encode?.value) >= 0
      ? encodedColumnIndex(input, first?.encode?.value)
      : encodedColumnIndex(input, first?.encode?.y);
  const valueIndex =
    declaredValue >= 0
      ? declaredValue
      : cols.findIndex((_, index) => index !== categoryIndex && isNumericColumn(input, index));
  const safeValueIndex = valueIndex >= 0 ? valueIndex : Math.min(1, Math.max(0, cols.length - 1));
  const values = rows.map((row) => finiteNumber(row[safeValueIndex]));
  const missing = rows.map((row) => missingObservation(row[safeValueIndex]));
  const firstFormat = String(first?.formatCode ?? "").trim() || undefined;
  return {
    kind,
    grouping: "clustered",
    orientation: "vertical",
    categories: rows.map((row) => String(row[categoryIndex] ?? "")),
    series: [
      {
        name: first?.name ?? cols[safeValueIndex] ?? "值",
        values,
        ...(missing.some(Boolean) ? { missing } : {}),
        kind,
        axis: first?.axis ?? "primary",
        ...(firstFormat ? { formatCode: firstFormat } : {}),
      },
    ],
    valueMax: Math.max(1, ...values),
    scale: niceScale(values.filter((v) => v > 0).length ? values : [1], { includeZero: true }),
  };
}

function buildSeriesDefinitions(input: ChartSemanticInput, categoryIndex: number, valueKey: "x" | "y", yIndex: number) {
  const first = input.series[0];
  const cols = input.data.cols;
  const numericCandidates = cols
    .map((_, index) => index)
    .filter(
      (index) =>
        index !== categoryIndex &&
        (isNumericColumn(input, index) ||
          (input.series.length === cols.length - 1 && input.data.rows.every((row) => missingObservation(row[index])))),
    );
  const expandFirst = (index: number) => ({
    name: cols[index],
    valueIndex: index,
    kind: categoricalKind(first?.type),
    axis: first?.axis ?? ("primary" as const),
    formatCode: String(first?.formatCode ?? "").trim() || undefined,
    lineStyle: cleanLineStyle(first?.lineStyle),
    pointColors: cleanPointColors(first?.pointColors),
    labelColor: first?.labelColor?.trim() || undefined,
  });
  const implicitMulti =
    input.series.length === 1 &&
    encodedColumnIndex(input, first?.encode?.[valueKey]) < 0 &&
    numericCandidates.length > 1;
  const definitions = implicitMulti
    ? numericCandidates.map(expandFirst)
    : input.series.map((series, seriesIndex) => {
        const declared = encodedColumnIndex(input, series.encode?.[valueKey]);
        const valueIndex =
          declared >= 0 ? declared : (numericCandidates[seriesIndex] ?? numericCandidates[0] ?? yIndex);
        return {
          name: series.name ?? cols[valueIndex] ?? `系列${seriesIndex + 1}`,
          valueIndex,
          kind: categoricalKind(series.type),
          axis: series.axis ?? ("primary" as const),
          formatCode: String(series.formatCode ?? "").trim() || undefined,
          lineStyle: cleanLineStyle(series.lineStyle),
          pointColors: cleanPointColors(series.pointColors),
          labelColor: series.labelColor?.trim() || undefined,
        };
      });
  return definitions.length ? definitions : numericCandidates.map(expandFirst);
}

/**
 * Resolve category/value columns from declared chart encoding. Shared data
 * contract for the editor and native PPTX writer.
 */
export function categoricalChartModel(input: ChartSemanticInput): CategoricalChartModel {
  const kind = categoricalKind(chartKind(input));
  if (kind === "pie" || kind === "doughnut") return buildPieOrDoughnutModel(input, kind);
  const grouping: ChartGrouping = kind === "bar" ? chartGrouping(input) : "clustered";
  const rows = input.data.rows;
  const { categoryIndex, valueKey, orientation, yIndex } = cartesianColumns(input);
  const safeDefinitions = buildSeriesDefinitions(input, categoryIndex, valueKey, yIndex);
  const series: CategoricalChartSeries[] = safeDefinitions.map((definition) => {
    const missingFlags = rows.map((row) => missingObservation(row[definition.valueIndex]));
    return {
      name: definition.name ?? "值",
      values: rows.map((row) => finiteNumber(row[definition.valueIndex])),
      ...(missingFlags.some(Boolean) ? { missing: missingFlags } : {}),
      kind: definition.kind,
      axis: definition.axis,
      ...(definition.formatCode ? { formatCode: definition.formatCode } : {}),
      ...(definition.lineStyle ? { lineStyle: definition.lineStyle } : {}),
      ...(definition.pointColors ? { pointColors: definition.pointColors } : {}),
      ...(definition.labelColor ? { labelColor: definition.labelColor } : {}),
    };
  });
  const primarySeries = series.filter((item) => item.axis !== "secondary");
  const rawScale = groupedScale(
    primarySeries.length ? primarySeries : series,
    grouping,
    input.axis?.yMin === undefined && series.every((s) => s.kind === "line" || s.kind === "area"),
  );
  const lines = series.filter((s) => s.axis === "secondary");
  const labeledColumnMax =
    input.labels !== false && orientation === "vertical" && grouping === "clustered"
      ? Math.max(...primarySeries.filter((s) => s.kind === "bar").flatMap(presentValues))
      : undefined;
  const { primary: scale, secondary } = planDualAxisCorridors({
    primary: rawScale,
    labeledColumnMax,
    axis: input.axis,
    secondaryValues: lines.flatMap(presentValues),
    separate: primarySeries.some((s) => s.kind === "bar" || s.kind === "area") && lines.some((s) => s.kind === "line"),
  });
  return {
    kind,
    grouping,
    orientation,
    categories: rows.map((row) => String(row[categoryIndex] ?? "")),
    ...(input.data.categoryLevels ? { categoryLevels: input.data.categoryLevels } : {}),
    series,
    valueMax: scale.max,
    ...(lines.length ? { secondaryScale: secondary } : {}),
    scale,
  };
}

/** The grid shows the category first and restores the authored column order on disk. */
export function chartCategoryIndex(input: ChartSemanticInput): number {
  const kind = chartKind(input);
  const encode = input.series[0]?.encode;
  if (kind === "pie" || kind === "doughnut") {
    return columnIndex(input, encode?.category, columnIndex(input, encode?.x, 0));
  }
  if (kind === "scatter") {
    const x = columnIndex(input, encode?.x, 1);
    const y = columnIndex(input, encode?.y, 2);
    return Math.max(
      0,
      input.data.cols.findIndex((_, i) => i !== x && i !== y),
    );
  }
  return cartesianColumns(input).categoryIndex;
}

export type ChartSurfaceBounds = readonly [number, number, number, number];

export type ChartSurfaceCandidate = Readonly<{
  bounds: ChartSurfaceBounds;
  plainRect?: boolean;
  hidden?: boolean;
  solidCss?: string;
}>;

export type ChartSurfaceInput = Readonly<{
  bounds: ChartSurfaceBounds;
  below: readonly ChartSurfaceCandidate[];
  chartCss?: string;
  pageCss?: string;
}>;

const OPAQUE_SOLID = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FIRST_COLOUR =
  /#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-z])|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i;

export function chartSurfaceColor(input: ChartSurfaceInput): string {
  if (input.chartCss) return input.chartCss;
  const [x, y, w, h] = input.bounds;
  let surface: string | undefined;
  for (const panel of input.below) {
    const [px, py, pw, ph] = panel.bounds;
    if (panel.hidden || panel.plainRect !== true || !panel.solidCss) continue;
    if (!OPAQUE_SOLID.test(panel.solidCss.trim())) continue;
    if (px <= x && py <= y && px + pw >= x + w && py + ph >= y + h) surface = panel.solidCss;
  }
  return surface ?? input.pageCss ?? "";
}

function channelsOf(match: RegExpExecArray): [number, number, number] {
  const hex = match[1];
  if (!hex) return [Number(match[2]), Number(match[3]), Number(match[4])];
  const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

export function isDarkChartSurface(css: string): boolean {
  const match = FIRST_COLOUR.exec(css);
  if (!match) return false;
  const [r, g, b] = channelsOf(match);
  return (r * 299 + g * 587 + b * 114) / 1000 < 140;
}

/** A missing observation splits an open line; never connect across a gap. */
export function presentPointRuns<T>(points: Array<T | null>): T[][] {
  const runs: T[][] = [];
  for (const pt of points) {
    if (pt === null) {
      if (runs.at(-1)?.length) runs.push([]);
      continue;
    }
    if (!runs.length) runs.push([]);
    runs.at(-1)?.push(pt);
  }
  return runs.filter((run) => run.length > 0);
}

export { stackedCategory } from "./chart-plan.js";
