/** Shared, deterministic chart geometry. All lengths are in slide pixels unless marked pt. */
import { chartPointScale, estimateInsideLabelWidth, measureChartText } from "./chart-chrome.js";
import type { ChartElement, ChartGrouping, TemplateChartStyle } from "./types.js";
import type { CategoricalChartSeries } from "./chart-semantics.js";
import {
  alignedSecondaryScale,
  boundScale,
  chartAxisLocks,
  clampDouble,
  columnLabelScale,
  formatChartValueWithCode,
  niceScale,
  percentText,
  seriesDecimals,
  type ChartScale,
} from "./chart-scale.js";

type Values = Pick<CategoricalChartSeries, "values" | "missing" | "formatCode">;
type Limits = Pick<ChartScale, "min" | "max">;

export function presentValues(row: Values) {
  return row.values.filter((v, i) => !row.missing?.[i] && Number.isFinite(v));
}

export type BarDensityInput = {
  gapWidth?: number;
  series: readonly Values[];
  grouping?: ChartGrouping;
  chartWidthPx: number;
  chartHeightPx: number;
  categoryCount?: number;
  groupedCategories?: boolean;
  categoryLines?: number;
  categoryTitle?: boolean;
  scale?: Limits;
  style?: TemplateChartStyle;
  labels?: boolean;
  horizontal?: boolean;
  plotTop?: number;
  plotBottom?: number;
  title?: boolean;
  legend?: boolean;
};

type DensitySegment = { seriesIndex: number; index: number; value: number; text: string };

function computeDensityPlotBox(input: BarDensityInput, labeled: boolean, unit: number) {
  const { chartHeightPx: height, style } = input;
  const hideAxis = labeled && style?.hideValueAxisLabelsWhenDataLabeled;
  const x = hideAxis ? 0.03 : 0.16;
  const w = hideAxis ? 0.94 : 0.8;
  const top = input.title && input.legend ? 0.25 : input.title ? 0.19 : input.legend ? 0.17 : 0.08;
  const y = Math.max(top, (input.plotTop ?? 0) / Math.max(1, height));
  const groupedTitle = Boolean(input.groupedCategories && input.categoryTitle && !input.horizontal);
  const axisPx = (style?.axisFontPt ?? 8) * unit;
  // Reserve both category rows plus wrapped CJK axis title when grouped.
  const bottom = input.groupedCategories
    ? 2 * (axisPx + 8) + 4 + (groupedTitle ? 2 * axisPx + 10 : 0)
    : Math.max(24, (input.categoryLines ?? 1) * (axisPx + 3) + 6);
  const reserve = bottom / Math.max(1, height);
  const h = Math.max(
    0.01,
    input.plotBottom !== undefined && !groupedTitle
      ? Math.min(height >= 200 ? 0.85 : 0.9, input.plotBottom / height) - y
      : Math.min(0.85 - y, 1 - y - Math.min(groupedTitle ? 0.55 : 0.32, reserve)),
  );
  return { x, y, w, h, reserve, groupedTitle };
}

function collectBarDensityMetrics(
  series: readonly Values[],
  count: number,
  percent: boolean,
  stacked: boolean,
  labeled: boolean,
  unit: number,
) {
  const decimals = series.map((row) => seriesDecimals(presentValues(row)));
  let longest = 0;
  const segments: DensitySegment[] = [];
  let low = 0;
  let high = 0;
  for (let index = 0; index < count; index++) {
    const cells = series.map((row) => (row.missing?.[index] ? 0 : (row.values[index] ?? 0)));
    const total = percent ? cells.reduce((n, v) => n + Math.abs(v), 0) : 1;
    let positive = 0;
    let negative = 0;
    cells.forEach((value, seriesIndex) => {
      const row = series[seriesIndex]!;
      if (row.missing?.[index] || index >= row.values.length) return;
      const v = total ? value / total : 0;
      const text = percent ? percentText(v) : formatChartValueWithCode(v, row.formatCode, decimals[seriesIndex]);
      if (labeled && text) longest = Math.max(longest, measureChartText(text, unit));
      if (!stacked || !v) return;
      if (v > 0) positive += v;
      else negative += v;
      if (labeled && text) segments.push({ seriesIndex, index, value: Math.abs(v), text });
    });
    high = Math.max(high, positive);
    low = Math.min(low, negative);
  }
  return { longest, segments, low, high };
}

function adjustStackedGapWidth(
  barGapWidth: number | undefined,
  segments: readonly DensitySegment[],
  span: number,
  plotHeightPx: number,
  minSegmentHeightPx: number,
  labelFontPx: number,
  pitch: number,
): number | undefined {
  let longestInsideLabelPx = 0;
  for (const seg of segments) {
    if (span > 0 && (seg.value / span) * plotHeightPx < minSegmentHeightPx) continue;
    longestInsideLabelPx = Math.max(longestInsideLabelPx, estimateInsideLabelWidth(seg.text, labelFontPx));
  }
  const currentGap = barGapWidth ?? 50;
  const currentBarW = pitch / (1 + currentGap / 100);
  const neededBarW = longestInsideLabelPx + 3;
  if (longestInsideLabelPx <= 0 || neededBarW <= currentBarW) return barGapWidth;
  const fittedGap = Math.floor(100 * (pitch / neededBarW - 1));
  return Math.max(40, Math.min(currentGap, fittedGap));
}

function resolveBarSpacing(
  input: BarDensityInput,
  stacked: boolean,
  slots: number,
  labeled: boolean,
  dense: boolean,
  crowded: boolean,
  segments: readonly DensitySegment[],
  span: number,
  plotHeightPx: number,
  minSegmentHeightPx: number,
  labelFontPx: number,
  pitch: number,
) {
  const { style } = input;
  let barGapWidth =
    input.gapWidth ?? (dense ? Math.min(style?.barGapWidth ?? 150, crowded ? 40 : 60) : style?.barGapWidth);
  if (stacked && !input.horizontal && labeled && segments.length && pitch > 0) {
    barGapWidth = adjustStackedGapWidth(
      barGapWidth,
      segments,
      span,
      plotHeightPx,
      minSegmentHeightPx,
      labelFontPx,
      pitch,
    );
  }
  const barWidthPx = pitch / (1 + (barGapWidth ?? 50) / 100);
  const barOverlap = stacked
    ? 100
    : dense && slots > 1
      ? Math.min(style?.barOverlap ?? 0, crowded ? -35 : -20)
      : style?.barOverlap;
  return { barGapWidth, barWidthPx, barOverlap };
}

function buildBarDiagnostics(
  groupedTitle: boolean,
  reserve: number,
  labeled: boolean,
  pitch: number,
  needed: number,
  dataLabelFontPt: number,
  plotHeightPx: number,
  minSegmentHeightPx: number,
  hiddenCount: number,
  dense: boolean,
) {
  const diagnostics: string[] = [];
  if (
    (groupedTitle && reserve > 0.55) ||
    (labeled && (pitch < needed * dataLabelFontPt + 2 || plotHeightPx < minSegmentHeightPx))
  ) {
    diagnostics.push("标签所需空间超过可用槽宽或绘图区高度");
  }
  if (hiddenCount > 0) diagnostics.push("堆叠段不足以容纳数据标签");
  const capacityStatus: "ok" | "tight" | "overflow" = diagnostics.length ? "overflow" : dense ? "tight" : "ok";
  return { diagnostics, capacityStatus };
}

/** A stack consumes one slot. Its signed heights share the same absolute denominator as SVG. */
export function planBarChartDensity(input: BarDensityInput) {
  const { series, grouping = "clustered", chartWidthPx: width, chartHeightPx: height, style } = input;
  const stacked = grouping !== "clustered";
  const percent = grouping === "percentStacked";
  const count = Math.max(1, input.categoryCount ?? 0, ...series.map((row) => row.values.length));
  const slots = stacked ? 1 : Math.max(1, series.length);
  const labeled = input.labels !== false;
  const unit = chartPointScale(style);
  const { x, y, w, h, reserve, groupedTitle } = computeDensityPlotBox(input, labeled, unit);
  const pitch = (input.horizontal ? height * h : width * w) / count / slots;
  const authored = style?.dataLabelFontPt ?? 8;
  const { longest, segments, low, high } = collectBarDensityMetrics(series, count, percent, stacked, labeled, unit);
  const needed = input.horizontal ? unit : longest;
  const dense = width <= 360 || pitch < Math.max(30, needed * authored + 6);
  const crowded = pitch < 23 || needed * authored + 2 > pitch;
  const fit = needed ? Math.floor(((pitch - 2) / needed) * 10) / 10 : authored;
  const dataLabelFontPt = Math.min(authored, Math.max(8, fit));
  const minSegmentHeightPx = dataLabelFontPt * unit + 2;
  const span = input.scale ? input.scale.max - input.scale.min : high - low;
  const axisSpanPx = input.horizontal ? width * w : height * h;
  const minExtent = input.horizontal ? longest * dataLabelFontPt + 2 : minSegmentHeightPx;
  const hideDenseStackedIndices = segments
    .filter(({ value }) => span > 0 && (value / span) * axisSpanPx < minExtent)
    .map(({ seriesIndex, index }) => ({ seriesIndex, index }));
  const { diagnostics, capacityStatus } = buildBarDiagnostics(
    groupedTitle,
    reserve,
    labeled,
    pitch,
    needed,
    dataLabelFontPt,
    height * h,
    minSegmentHeightPx,
    hideDenseStackedIndices.length,
    dense,
  );
  const { barGapWidth, barWidthPx, barOverlap } = resolveBarSpacing(
    input,
    stacked,
    slots,
    labeled,
    dense,
    crowded,
    segments,
    span,
    height * h,
    minSegmentHeightPx,
    dataLabelFontPt * unit,
    pitch,
  );
  const needsManualPlot = dense || groupedTitle || input.plotTop !== undefined;
  return {
    barGapWidth,
    barWidthPx,
    barOverlap,
    dataLabelFontPt,
    plotManualLayout:
      needsManualPlot && !input.horizontal && style?.autoPlotLayout !== false ? { x, y, w, h } : undefined,
    hideDenseStackedIndices,
    minSegmentHeightPx,
    capacityStatus,
    diagnostics,
  };
}

/** Fit only unlocked ends. A secondary series with a fixed baseline still needs top clearance. */
export function planDualAxisCorridors(input: {
  primary: ChartScale;
  secondaryValues: number[];
  axis?: ChartElement["axis"];
  separate?: boolean;
  labeledColumnMax?: number;
}) {
  const { axis, secondaryValues: values } = input;
  const locks = chartAxisLocks(axis);
  let primary = boundScale(input.primary, { min: axis?.yMin, max: axis?.yMax });
  const separate = input.separate !== false && values.length > 0;
  if (!separate && !locks.preservePrimaryMax && input.labeledColumnMax !== undefined) {
    primary = columnLabelScale(primary, input.labeledColumnMax);
  }
  const intervals = Math.max(1, primary.ticks.length - 1);
  let secondary = boundScale(
    alignedSecondaryScale(values, primary),
    { min: axis?.secondaryYMin, max: axis?.secondaryYMax },
    intervals,
  );
  if (!separate) return { primary, secondary };
  if (!locks.preservePrimaryMax && Number.isFinite(primary.max - primary.min)) {
    const max = primary.min + (primary.max - primary.min) / 0.6;
    if (Number.isFinite(max)) primary = boundScale(primary, { max }, intervals);
  }
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  if (!Number.isFinite(hi - lo) || !Number.isFinite(secondary.max - secondary.min)) {
    return { primary, secondary };
  }
  if (!locks.preserveSecondaryMin && !locks.preserveSecondaryMax) {
    const span = (hi - lo || Math.abs(hi) * 0.1 || 1) / 0.28;
    if (Number.isFinite(span)) {
      secondary = boundScale(secondary, { min: lo - span * 0.66, max: hi + span * 0.06 }, intervals);
    }
  } else if (!locks.preserveSecondaryMax && hi > secondary.min) {
    secondary = boundScale(secondary, { max: secondary.min + (hi - secondary.min) / 0.87 }, intervals);
  } else if (!locks.preserveSecondaryMin && lo < secondary.max) {
    secondary = boundScale(secondary, { min: secondary.max - (secondary.max - lo) / 0.3 }, intervals);
  }
  return { primary, secondary };
}

export type LabelOffset = { dx: number; dy: number };

function assignRadarSpokeCluster(
  points: { index: number; r: number }[],
  first: number,
  end: number,
  cos: number,
  sin: number,
  spokeIndex: number,
  offsets: (LabelOffset | undefined)[][],
) {
  const size = end - first;
  const outer = points[end - 1]!.r > 0.68;
  for (let i = first; i < end; i++) {
    const { index, r } = points[i]!;
    const rank = i - first;
    const inward = Math.min(outer ? 0.125 : 0.1, Math.max(0, r * 0.45));
    const outward = outer ? -0.018 : 0.035;
    const radial = size === 1 ? outward : -inward + ((inward + outward) * rank) / (size - 1);
    const spread = size > 2 || inward < 0.07 ? 0.1 : outer ? 0.07 : 0.045;
    const tangent = (rank - (size - 1) / 2) * spread;
    offsets[index]![spokeIndex] = {
      dx: radial * cos - tangent * sin,
      dy: radial * sin + tangent * cos,
    };
  }
}

/** Offsets in plot fractions, indexed by original series and spoke, never by sorted rank. */
export function planRadarLabelOffsets(input: { series: readonly Values[]; scale?: Limits; categoryCount?: number }) {
  const { series } = input;
  const count = input.categoryCount ?? Math.max(0, ...series.map((s) => s.values.length));
  const scale = input.scale ?? niceScale(series.flatMap(presentValues));
  const rawSpan = scale.max - scale.min;
  const halfSpan = scale.max / 2 - scale.min / 2 || 1;
  const fracOf = (v: number) =>
    Number.isFinite(rawSpan) ? (v - scale.min) / (rawSpan || 1) : (v / 2 - scale.min / 2) / halfSpan;
  const offsets = series.map(() => Array<LabelOffset | undefined>(count).fill(undefined));
  for (let k = 0; k < count; k++) {
    const theta = -Math.PI / 2 + (2 * Math.PI * k) / count;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const points = series
      .flatMap((row, index) => {
        const v = row.values[k];
        return row.missing?.[k] || v === undefined || !Number.isFinite(v) ? [] : [{ index, r: fracOf(v) }];
      })
      .sort((a, b) => a.r - b.r);
    for (let first = 0; first < points.length;) {
      let end = first + 1;
      while (end < points.length && points[end]!.r - points[end - 1]!.r < 0.18) end++;
      assignRadarSpokeCluster(points, first, end, cos, sin, k, offsets);
      first = end;
    }
  }
  return offsets;
}

export {
  chartPointScale,
  estimateInsideLabelWidth,
  insideSegmentLabelInk,
  measureChartText,
  segmentLabelInk,
  radarGeometry,
  radarPoint,
  intersectsRadarRing,
} from "./chart-chrome.js";

function signedCellTotal(cells: readonly number[], sign: 1 | -1): number {
  return cells.reduce((sum, value) => (Math.sign(value) === sign ? sum + value : sum), 0);
}

function overflowStackedCategory(cells: readonly number[]) {
  const unit = 2 ** Math.ceil(Math.log2(Math.max(1, cells.length)));
  const scaled = cells.map((value) => value / unit);
  const stretch = (sign: 1 | -1) => {
    const total = signedCellTotal(scaled, sign);
    return Number.isFinite(total * unit) ? unit : Number.MAX_VALUE / Math.abs(total);
  };
  const factor = { 1: stretch(1), [-1]: stretch(-1) } as const;
  const ends = { 1: 0, [-1]: 0 };
  const segments = cells.map((value, seriesIndex) => {
    const sign: 1 | -1 = value < 0 ? -1 : 1;
    const from = ends[sign];
    ends[sign] += scaled[seriesIndex]!;
    return {
      seriesIndex,
      from: from * factor[sign],
      to: ends[sign] * factor[sign],
      value,
    };
  });
  return {
    positive: ends[1] * factor[1],
    negative: ends[-1] * factor[-1],
    segments,
  };
}

/** Signed category segments use the same missing values and bounds as the grouped scale. */
export function stackedCategory(
  bars: Pick<CategoricalChartSeries, "values" | "missing">[],
  category: number,
  percent: boolean,
) {
  const cells = bars.map((series) =>
    series.missing?.[category] ? 0 : clampDouble(Number(series.values[category]) || 0),
  );
  if (percent) {
    const maxAbs = Math.max(0, ...cells.map(Math.abs));
    if (maxAbs <= 0) return { positive: 0, negative: 0, segments: [] };
    const scaledTotal = cells.reduce((sum, n) => sum + Math.abs(n / maxAbs), 0);
    let positive = 0;
    let negative = 0;
    const segments = cells.map((cell, seriesIndex) => {
      const value = cell / maxAbs / scaledTotal;
      const from = value >= 0 ? positive : negative;
      const to = clampDouble(from + value);
      if (value >= 0) positive = to;
      else negative = to;
      return { seriesIndex, from, to, value };
    });
    return { positive, negative, segments };
  }
  if (!Number.isFinite(signedCellTotal(cells, 1)) || !Number.isFinite(signedCellTotal(cells, -1))) {
    return overflowStackedCategory(cells);
  }
  let positive = 0;
  let negative = 0;
  const segments = cells.map((value, seriesIndex) => {
    const from = value >= 0 ? positive : negative;
    const to = clampDouble(from + value);
    if (value >= 0) positive = to;
    else negative = to;
    return { seriesIndex, from, to, value };
  });
  return { positive, negative, segments };
}
