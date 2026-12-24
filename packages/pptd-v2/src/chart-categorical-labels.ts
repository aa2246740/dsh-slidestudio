/** Build label anchors and bar/stroke geometry for categorical charts. */
import type { TemplateChartStyle } from "./types.js";
import type { ChartLayout } from "./chart-layout.js";
import type { CategoricalChartModel, CategoricalChartSeries } from "./chart-semantics.js";
import { formatChartValueWithCode, percentText, seriesDecimals } from "./chart-scale.js";
import { presentValues, stackedCategory, type planBarChartDensity } from "./chart-plan.js";
import {
  planChartLabelOffsets,
  type BarRect,
  type ChartLabelAnchor,
  type ChartLabelPlacement,
  type Stroke,
} from "./chart-label-plan.js";

type SeriesGeometryEnv = {
  model: CategoricalChartModel;
  plot: ChartLayout["plot"];
  fontPx: number;
  bars: CategoricalChartSeries[];
  combo: boolean;
  stacked: boolean;
  percent: boolean;
  slot: number;
  pitch: number;
  width: number;
  stacks: ReturnType<typeof stackedCategory>["segments"][];
  hideArea: boolean;
  style?: TemplateChartStyle;
  swatch?: (series: number, point: number) => string;
  anchors: ChartLabelAnchor[];
  rectangles: BarRect[];
  segments: Stroke[];
};

type PointContext = {
  row: CategoricalChartSeries;
  seriesIndex: number;
  bar: boolean;
  value: number;
  pointIndex: number;
  x: number;
  start: number;
  end: number;
  segment: ReturnType<typeof stackedCategory>["segments"][number] | undefined;
  yFor: (v: number) => number;
  decimals: number;
};

function pushPointShape(env: SeriesGeometryEnv, pt: PointContext): void {
  if (pt.bar) {
    if (pt.start === pt.end) return;
    env.rectangles.push({
      seriesIndex: pt.seriesIndex,
      pointIndex: pt.pointIndex,
      x: pt.x - env.width / 2,
      y: Math.min(pt.start, pt.end),
      w: env.width,
      colorHex: pt.row.pointColors?.[pt.pointIndex] || env.swatch?.(pt.seriesIndex, pt.pointIndex),
      h: Math.abs(pt.start - pt.end),
    });
    return;
  }
  const connect = pt.pointIndex > 0 && !pt.row.missing?.[pt.pointIndex - 1] && pt.row.lineStyle !== "none";
  env.segments.push({
    seriesIndex: pt.seriesIndex,
    x1: connect ? pt.x - env.slot : pt.x,
    y1: connect ? pt.yFor(pt.row.values[pt.pointIndex - 1]!) : pt.end,
    x2: pt.x,
    y2: pt.end,
    area: pt.row.kind === "area",
  });
}

function shouldSkipLabel(env: SeriesGeometryEnv, pt: PointContext): boolean {
  if (pt.bar && env.combo && !pt.value && !pt.row.formatCode) return true;
  if (env.hideArea && pt.row.kind === "area") return true;
  if (!pt.segment) return false;
  if (!pt.segment.value) return true;
  const segHeight = Math.abs(pt.yFor(pt.segment.from) - pt.yFor(pt.segment.to));
  return !env.style?.autoPlotLayout && segHeight < env.fontPx + 2;
}

function pushPointAnchor(env: SeriesGeometryEnv, pt: PointContext): void {
  if (shouldSkipLabel(env, pt)) return;
  const text =
    pt.segment && env.percent
      ? percentText(pt.segment.value)
      : formatChartValueWithCode(pt.value, pt.row.formatCode, pt.decimals || undefined);
  if (!text) return;
  const y = pt.segment
    ? (pt.yFor(pt.segment.from) + pt.yFor(pt.segment.to)) / 2 + 3
    : pt.yFor(pt.value) + (pt.bar ? (pt.value >= 0 ? -4 : 11) : -6);
  env.anchors.push({
    seriesIndex: pt.seriesIndex,
    pointIndex: pt.pointIndex,
    x: pt.x,
    y,
    text,
    negative: pt.bar && pt.value < 0,
    kind: pt.bar ? "bar" : "line",
    defaultPos: pt.segment ? undefined : pt.bar ? "outEnd" : "t",
    ...(pt.row.labelColor ? { labelColor: pt.row.labelColor } : {}),
  });
}

function collectSeriesGeometry(env: SeriesGeometryEnv, row: CategoricalChartSeries): void {
  const seriesIndex = env.model.series.indexOf(row);
  const bar = row.kind === "bar";
  const barIndex = env.bars.indexOf(row);
  const scale = row.axis === "secondary" ? (env.model.secondaryScale ?? env.model.scale) : env.model.scale;
  const yFor = (v: number) => {
    const clamped = Math.min(scale.max, Math.max(scale.min, v));
    const span = scale.max - scale.min;
    const frac = Number.isFinite(span)
      ? span
        ? (scale.max - clamped) / span
        : 0
      : (() => {
          const half = scale.max / 2 - scale.min / 2;
          return half ? (scale.max / 2 - clamped / 2) / half : 0;
        })();
    return env.plot.y + env.plot.h * frac;
  };
  const decimals = seriesDecimals(presentValues(row));
  row.values.forEach((value, pointIndex) => {
    if (row.missing?.[pointIndex] || !Number.isFinite(value)) return;
    const segment = env.stacks[pointIndex]?.[barIndex];
    const center = env.plot.x + (pointIndex + 0.5) * env.slot;
    const x = bar && !env.stacked ? center + (barIndex - (env.bars.length - 1) / 2) * env.pitch : center;
    const pt: PointContext = {
      row,
      seriesIndex,
      bar,
      value,
      pointIndex,
      x,
      start: yFor(segment?.from ?? 0),
      end: yFor(segment?.to ?? value),
      segment,
      yFor,
      decimals,
    };
    pushPointShape(env, pt);
    pushPointAnchor(env, pt);
  });
}

/** The frame owns both rendered text and coordinates; indexed by declared series and original row. */
export function planCategoricalLabels(
  model: CategoricalChartModel,
  layout: ChartLayout,
  fontPx: number,
  density?: ReturnType<typeof planBarChartDensity>,
  style?: TemplateChartStyle,
  swatch?: (series: number, point: number) => string,
) {
  const { plot } = layout;
  const result: ChartLabelPlacement[][] = model.series.map(() => []);
  if (model.orientation === "horizontal" || !["bar", "line", "area"].includes(model.kind)) {
    return result;
  }
  const bars = model.series.filter((s) => s.kind === "bar");
  const stacked = model.grouping !== "clustered";
  const percent = model.grouping === "percentStacked";
  const slot = plot.w / Math.max(1, model.categories.length);
  const stride = 1 - (density?.barOverlap ?? -8) / 100;
  const env: SeriesGeometryEnv = {
    model,
    plot,
    fontPx,
    bars,
    combo: model.series.some((s) => s.axis === "secondary" || s.kind !== model.kind),
    stacked,
    percent,
    slot,
    pitch: (slot * stride) / (1 + (bars.length - 1) * stride + (density?.barGapWidth ?? 50) / 100),
    width: slot / ((stacked ? 0 : bars.length - 1) * stride + 1 + (density?.barGapWidth ?? 50) / 100),
    stacks: stacked ? model.categories.map((_, k) => stackedCategory(bars, k, percent).segments) : [],
    hideArea: style?.areaFillMode === "vertical-fade" && model.series.some((s) => s.kind === "line"),
    style,
    swatch,
    anchors: [],
    rectangles: [],
    segments: [],
  };
  const lines = model.series.filter((s) => s.kind === "line" || s.kind === "area");
  for (const row of [...bars, ...lines]) collectSeriesGeometry(env, row);
  for (const label of planChartLabelOffsets({
    anchors: env.anchors,
    fontPx,
    plot,
    layout,
    rectangles: env.rectangles,
    segments: env.segments,
    slot,
    barFillMode: style?.barFillMode,
    barFadeBottomAlpha: style?.barFadeBottomAlpha,
  })) {
    result[label.seriesIndex]![label.pointIndex] = label;
  }
  return result;
}
