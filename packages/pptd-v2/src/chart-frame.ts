/** Shared frame planning for canvas SVG painters and the native PPTX exporter. */
import {
  LEGEND_POSITION_ALIASES,
  chartMetrics,
  chartPointScale,
  chartSwatch,
  explicitLegendPosition,
  maxCategoryLines,
  measureChartText,
  resolveChartLegend,
  type LegendSpec,
} from "./chart-chrome.js";
import type { ChartElement, TemplateChartStyle } from "./types.js";
import { planBarChartDensity } from "./chart-plan.js";
import { planCategoricalLabels } from "./chart-categorical-labels.js";
import type { CategoricalChartModel } from "./chart-semantics.js";
import { categoricalAxes, fitChartScales, widestTickText, type ChartScale } from "./chart-scale.js";
import { chartLayout, type ChartLayout, type ChartLayoutOptions } from "./chart-layout.js";

export type FrameInput = Pick<ChartElement, "bounds" | "axis" | "legend" | "labels" | "gapWidth"> & {
  title?: string;
  series?: ChartElement["series"];
  colors?: string[];
  style?: TemplateChartStyle;
  scale?: ChartScale;
  categories?: string[];
};

function resolveFrameLegend(input: FrameInput, model: CategoricalChartModel | null): LegendSpec {
  const auto = input.style?.defaultLegendForMultiSeries && (model?.series.length ?? 0) > 1;
  const spec = resolveChartLegend(input.legend ?? Boolean(auto));
  if (input.style?.legendPos && !explicitLegendPosition(input.legend)) {
    return { ...spec, position: LEGEND_POSITION_ALIASES[input.style.legendPos] ?? "right" };
  }
  return spec;
}

function buildLayoutOptions(
  model: CategoricalChartModel | null,
  input: FrameInput,
  legend: LegendSpec,
  fonts: ReturnType<typeof chartMetrics>["fonts"],
  showTicks: boolean,
  compact: boolean,
  axes: ReturnType<typeof categoricalAxes> | undefined,
  scale: ChartScale | undefined,
): ChartLayoutOptions {
  const secondaryScale = axes?.secondaryScale;
  const categories = model?.categories ?? input.categories ?? [];
  const sliced = model?.kind === "pie" || model?.kind === "doughnut";
  const reserveBelowLabel =
    (!model?.categoryLevels || input.labels !== false) &&
    Boolean(model) &&
    !sliced &&
    model!.kind !== "radar" &&
    model!.orientation !== "horizontal" &&
    ((scale?.min ?? 0) < 0 || (secondaryScale?.min ?? 0) < 0);
  return {
    compact,
    radial: model?.kind === "radar",
    title: input.title ?? "",
    legend,
    textPx: fonts,
    hideValueAxisLabels: !showTicks,
    legendItems: sliced ? categories : (model?.series ?? []).map((series) => series.name),
    widestTickLabel: axes?.widestTickLabel ?? (scale ? widestTickText(scale, false) : "0"),
    widestCategoryLabel: categories.reduce(
      (best, label) => (String(label).length > best.length ? String(label) : best),
      "",
    ),
    categoryLabels: categories,
    categoryCount: Math.max(1, categories.length),
    categoryLevels: model?.categoryLevels,
    orientation: model?.orientation,
    hasSecondaryAxis: Boolean(secondaryScale),
    widestSecondaryTickLabel: axes?.widestSecondaryTickLabel,
    axis: input.axis,
    reserveBelowLabel,
  };
}

function applyManualPlotLayout(
  layout: ChartLayout,
  manual: NonNullable<ReturnType<typeof planBarChartDensity>["plotManualLayout"]>,
  bounds: readonly [number, number, number, number],
  showTicks: boolean,
  legend: LegendSpec,
): ChartLayout {
  const [, , width, height] = bounds;
  const plot = { ...layout.plot, y: manual.y * height, h: manual.h * height };
  if (layout.categoryBand) {
    plot.h = Math.max(1, Math.min(plot.h, layout.categoryBand.y - 4 - plot.y));
  }
  const horizontalLegend = !legend.show || ["top", "topRight", "bottom"].includes(legend.position);
  if (!showTicks && horizontalLegend) {
    plot.x = manual.x * width;
    plot.w = manual.w * width;
  }
  if (manual.h * height !== plot.h) manual.h = plot.h / height;
  if (showTicks || !horizontalLegend) {
    manual.x = plot.x / width;
    manual.w = plot.w / width;
  }
  return { ...layout, plot };
}

function widenGapIfLineBlocked(
  density: ReturnType<typeof planBarChartDensity>,
  fitted: CategoricalChartModel,
  barsCount: number,
  layout: ChartLayout,
  dataLabelPx: number,
  plan: (spacing: ReturnType<typeof planBarChartDensity>) => ReturnType<typeof planCategoricalLabels>,
  labelPlan: ReturnType<typeof planCategoricalLabels>,
) {
  const failed = labelPlan.flat().filter((label) => label.overflow);
  const blocked = failed.filter((label) => label.kind === "line" && label.barCollision);
  if (!blocked.length) return labelPlan;
  const slot = layout.plot.w / Math.max(1, fitted.categories.length);
  const gap = Math.max(...blocked.map((label) => measureChartText(label.text, dataLabelPx))) + 2;
  const stride = 1 - (density.barOverlap ?? -8) / 100;
  const units = fitted.grouping === "clustered" ? 1 + (barsCount - 1) * stride : 1;
  const barGapWidth = Math.min(500, Math.ceil((100 * units * gap) / Math.max(1, slot - gap)));
  if (barGapWidth <= (density.barGapWidth ?? 50)) return labelPlan;
  const alternative = plan({ ...density, barGapWidth });
  if (alternative.flat().filter((label) => label.overflow).length >= failed.length) {
    return labelPlan;
  }
  density.barGapWidth = barGapWidth;
  return alternative;
}

function computeBarDensity(
  model: CategoricalChartModel,
  bars: CategoricalChartModel["series"],
  input: FrameInput,
  layout: ChartLayout,
  legend: LegendSpec,
  compact: boolean,
) {
  const topLegend = layout.legend && ["top", "topRight"].includes(layout.legend.position);
  const categories = model.categories ?? input.categories ?? [];
  const plotTop = compact ? layout.plot.y : topLegend ? layout.legend!.area.y + layout.legend!.area.h + 4 : undefined;
  return planBarChartDensity({
    series: bars,
    gapWidth: input.gapWidth,
    grouping: model.grouping,
    groupedCategories: (model.categoryLevels?.length ?? 0) >= 2,
    categoryLines: Math.min(3, maxCategoryLines(categories)),
    categoryTitle: Boolean(input.axis?.x?.trim()),
    scale: model.scale,
    plotTop,
    plotBottom: compact ? layout.categoryBand!.y - (model.categoryLevels ? 4 : 2) : undefined,
    chartWidthPx: input.bounds[2],
    chartHeightPx: input.bounds[3],
    style: input.style,
    labels: input.labels,
    horizontal: model.orientation === "horizontal",
    title: Boolean(input.title),
    legend: legend.show && ["top", "topRight"].includes(legend.position),
  });
}

function planFrameLabels(
  fitted: CategoricalChartModel | null,
  density: ReturnType<typeof planBarChartDensity> | undefined,
  barsCount: number,
  layout: ChartLayout,
  dataLabelPx: number,
  input: FrameInput,
): ReturnType<typeof planCategoricalLabels> {
  const plan = (spacing: typeof density) =>
    fitted && input.labels !== false
      ? planCategoricalLabels(fitted, layout, dataLabelPx, spacing, input.style, (series, point) =>
          chartSwatch(
            { series: input.series ?? [], colors: input.colors },
            fitted.series.length === 1 ? point : series,
            fitted.series.length,
          ),
        )
      : [];
  const labelPlan = plan(density);
  if (density && fitted && input.gapWidth === undefined) {
    return widenGapIfLineBlocked(density, fitted, barsCount, layout, dataLabelPx, plan, labelPlan);
  }
  return labelPlan;
}

/** Shared frame for the native exporter and SVG. Scatter and waterfall supply their own scale. */
export function chartFrame(model: CategoricalChartModel | null, input: FrameInput) {
  const { bounds, style, axis, labels } = input;
  const { fonts, showTicks } = chartMetrics(style, labels);
  const legend = resolveFrameLegend(input, model);
  const bars = model?.series.filter((s) => s.kind === "bar") ?? [];
  const vertical = Boolean(model && model.orientation !== "horizontal" && ["bar", "line", "area"].includes(model.kind));
  const compact = vertical && style?.autoPlotLayout === true;
  if (bars.length) fonts.dataLabel = (style?.dataLabelFontPt ?? 8) * chartPointScale(style);
  let axes = model ? categoricalAxes(model, axis) : undefined;
  const scale = input.scale ?? model?.scale;
  const layoutFor = (current: typeof model) =>
    chartLayout(
      { w: bounds[2], h: bounds[3] },
      buildLayoutOptions(current, input, legend, fonts, showTicks, compact, axes, current?.scale ?? scale),
    );
  let layout = layoutFor(model);
  const density = bars.length && model ? computeBarDensity(model, bars, input, layout, legend, compact) : undefined;
  if (density) fonts.dataLabel = density.dataLabelFontPt * chartPointScale(style);
  const withManualPlot = (frame: ChartLayout) =>
    density?.plotManualLayout
      ? applyManualPlotLayout(frame, density.plotManualLayout, bounds, showTicks, legend)
      : frame;
  layout = withManualPlot(layout);
  const fitted =
    model && vertical && labels !== false ? fitChartScales(model, axis, layout.plot.h, fonts.dataLabel) : model;
  if (fitted && fitted !== model) {
    axes = categoricalAxes(fitted, axis);
    layout = withManualPlot(layoutFor(fitted));
  }
  const labelPlan = planFrameLabels(fitted, density, bars.length, layout, fonts.dataLabel, input);
  const placed = labelPlan.flat();
  const fittedScale = fitted?.scale ?? scale;
  return {
    labelPlan,
    barCollisions: placed.filter((p) => p.barCollision).length,
    lineCollisions: placed.filter((p) => p.lineCollision).length,
    density,
    layout,
    legend,
    scale: fittedScale,
    tickDecimals: fittedScale?.tickDecimals ?? 0,
    secondaryScale: fitted?.secondaryScale ?? axes?.secondaryScale,
    primaryAxisFormatCode: axes?.primaryAxisFormatCode,
    secondaryAxisFormatCode: axes?.secondaryAxisFormatCode,
  };
}
