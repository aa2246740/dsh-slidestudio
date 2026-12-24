/**
 * Shared chart mapping: canvas SVG and PPTX export must use the same
 * series, colors, value scale, legend, and layout. Everything geometric and
 * typographic comes from `pptd-v2`'s chart-layout contract so the exported
 * chart lands where the canvas painted it.
 */
import {
  chartFrame,
  chartPointScale,
  estimateInsideLabelWidth,
  formatChartValueWithCode,
  insideSegmentLabelInk,
  percentText,
  presentValues,
  categoricalChartModel,
  chartNumberFormatCode,
  chartSwatch,
  CHART_PALETTE,
  seriesDecimals,
  type CategoricalKind,
  type ChartElement,
  type ChartGrouping,
  type ChartLayout,
  type ChartScale,
  type TemplateChartStyle,
  type ChartSeriesLineStyle,
  type GradientFill,
  type LegendSpec,
} from "@open-slidestudio/pptd-v2";

/** Re-export so mapChart can share the same palette bookkeeping. */
export { chartSwatch };
export const DEFAULT_CHART_PALETTE = CHART_PALETTE;

export type ChartExportSeries = {
  name: string;
  labels: string[];
  values: number[];
  missing?: boolean[];
  pptxType: CategoricalKind;
  axis: "primary" | "secondary";
  color: string;
  /** Per-series Excel format code for its data labels. */
  formatCode: string;
  explicitFormat?: boolean;
  /** Optional line style (`"solid" | "dashed" | "dotted" | "none"`). */
  lineStyle?: ChartSeriesLineStyle;
  /** Optional per-category fill colors written as `<c:dPt>`. */
  pointColors?: string[];
  /** Optional per-series data label ink color. */
  labelColor?: string;
  /** Gradient fill the series paints with; written as `a:gradFill` in its `c:spPr`. */
  gradient?: GradientFill;
};

export type PointLabelShift = { ink?: string; dx: number; dy: number; flip?: "b" | "t"; hidden?: boolean };

export type ChartExportModel = {
  /** Carries label placement shifts for every series in declaration order. */
  density?: Partial<NonNullable<ReturnType<typeof chartFrame>["density"]>> & {
    staggers: PointLabelShift[][];
  };
  pptxType: CategoricalKind;
  /** Bar grouping. Stacked and percent-stacked bars take a full overlap (`c:overlap` 100). */
  grouping: ChartGrouping;
  barDir?: "col" | "bar";
  categories: string[];
  categoryLevels?: string[][];
  series: ChartExportSeries[];
  /** Hex with #; one color per bar (single series) or per series. */
  colors: string[];
  /** Shared nice value axis for the primary axis. */
  scale: ChartScale;
  secondaryScale?: ChartScale;
  /** Primary value axis tick format code. */
  primaryAxisFormatCode: string;
  /** Secondary value axis tick format code. */
  secondaryAxisFormatCode?: string;
  /** Kept for compatibility with existing tests: scale.max. */
  valueMax: number;
  primaryValueMax: number;
  secondaryValueMax?: number;
  title?: string;
  legend: LegendSpec;
  showLegend: boolean;
  showValue: boolean;
  /** Max decimals across all series — the workbook display format. */
  dataLabelFormatCode: string;
  /** True when the model spreads `colors` per category (single series bar). */
  perCategoryColors: boolean;
  /** Element-relative geometry shared with the canvas painter. */
  layout: ChartLayout;
};

function chartTitle(el: ChartElement): string | undefined {
  if (!el.title) return undefined;
  if (typeof el.title === "string") return el.title;
  if (typeof el.title === "object" && "text" in el.title) {
    return String((el.title as { text: string }).text);
  }
  return undefined;
}

/**
 * The gradient a series paints with. A single-series chart shares its one fill across every
 * series, as the editor's chart paint does (`chartFillPlan`).
 */
function seriesGradient(el: ChartElement, index: number): GradientFill | undefined {
  const fill = el.series.length === 1 ? el.series[0]?.fill : el.series[index]?.fill;
  return typeof fill === "object" && fill.type === "gradient" ? fill : undefined;
}

function stackedBarLabelColor(
  item: ReturnType<typeof categoricalChartModel>["series"][number],
  grouping: ChartGrouping,
  orientation: "vertical" | "horizontal",
  swatch: string,
  density: ReturnType<typeof chartFrame>["density"],
  style: TemplateChartStyle | undefined,
): string | undefined {
  if (item.labelColor) return item.labelColor;
  if (item.kind !== "bar" || grouping === "clustered") return undefined;
  const fontPx = (density?.dataLabelFontPt ?? style?.dataLabelFontPt ?? 8) * chartPointScale(style);
  const dec = seriesDecimals(presentValues(item));
  const maxLabelPx = item.values.reduce((best, value, k) => {
    if (item.missing?.[k] || !Number.isFinite(value) || value === 0) return best;
    const txt =
      grouping === "percentStacked"
        ? percentText(value)
        : formatChartValueWithCode(value, item.formatCode, dec || undefined);
    return Math.max(best, estimateInsideLabelWidth(txt, fontPx));
  }, 0);
  return insideSegmentLabelInk(swatch, maxLabelPx, orientation === "horizontal" ? 0 : (density?.barWidthPx ?? 0));
}

function buildExportStaggers(
  semantic: ReturnType<typeof categoricalChartModel>,
  labelPlan: ReturnType<typeof chartFrame>["labelPlan"],
  bounds: ChartElement["bounds"],
  style: TemplateChartStyle | undefined,
): PointLabelShift[][] {
  // CT_ManualLayout factor offsets are fractions of the chart frame, not the inner plot.
  // Only lines allow native t/b. Area labels keep the complete manual displacement.
  if (semantic.orientation === "horizontal" || !["bar", "line", "area"].includes(semantic.kind)) return [];
  return labelPlan.map((row, index) => {
    const series = semantic.series[index]!;
    return series.values.map((_, point) => {
      const placement = row[point];
      if (!placement) return { dx: 0, dy: 0, hidden: true };
      const { dx, dy, flip, flipDy, ink, inkOverride } = placement;
      const line = series?.kind === "line";
      const stackedBarDefault =
        semantic.grouping !== "clustered" && series?.kind === "bar"
          ? (style?.dataLabelTextColor ?? "#1F2329")
          : undefined;
      return {
        ink: (inkOverride ? ink : undefined) ?? series?.labelColor ?? ink ?? stackedBarDefault,
        dx: dx / Math.max(1, bounds[2]),
        dy: (dy - (line ? flipDy : 0)) / Math.max(1, bounds[3]),
        flip: line ? flip : undefined,
      };
    });
  });
}

export function mapChartElement(el: ChartElement, style?: TemplateChartStyle): ChartExportModel {
  const semantic = categoricalChartModel(el);
  const categories = semantic.categories;
  const values = semantic.series.map((series) => series.values);
  const { density, scale, labelPlan, layout, legend, secondaryScale, primaryAxisFormatCode, secondaryAxisFormatCode } =
    chartFrame(semantic, {
      ...el,
      style,
      title: chartTitle(el),
    });
  const staggers = buildExportStaggers(semantic, labelPlan, el.bounds, style);
  const dataLabelFormatCode = chartNumberFormatCode(Math.max(0, ...values.map((v) => seriesDecimals(v))));
  const series: ChartExportSeries[] = semantic.series.map((item, index) => {
    const color = chartSwatch(el, index);
    return {
      name: item.name,
      labels: categories,
      values: item.values,
      ...(item.missing ? { missing: item.missing } : {}),
      pptxType: item.kind,
      axis: item.axis,
      color,
      ...(item.formatCode ? { explicitFormat: true } : {}),
      formatCode: item.formatCode ?? chartNumberFormatCode(seriesDecimals(item.values)),
      ...(item.lineStyle ? { lineStyle: item.lineStyle } : {}),
      ...(item.pointColors ? { pointColors: item.pointColors } : {}),
      labelColor: stackedBarLabelColor(item, semantic.grouping, semantic.orientation, color, density, style),
      gradient: seriesGradient(el, index),
    };
  });
  const pptxType = semantic.kind;
  const perCategoryColors = pptxType === "bar" && semantic.series.length === 1 && !series[0]?.gradient;
  const sliced = pptxType === "pie" || pptxType === "doughnut";
  const colors = sliced
    ? categories.map((_, i) => chartSwatch(el, i, categories.length))
    : perCategoryColors
      ? categories.map((_, i) => chartSwatch(el, i, 1))
      : series.map((_, s) => chartSwatch(el, s, series.length));
  const resolvedScale = scale ?? semantic.scale;
  return {
    pptxType,
    density: { ...density, staggers },
    grouping: semantic.grouping,
    barDir: pptxType === "bar" ? (semantic.orientation === "horizontal" ? "bar" : "col") : undefined,
    categories,
    ...(semantic.categoryLevels ? { categoryLevels: semantic.categoryLevels } : {}),
    series,
    colors,
    scale: resolvedScale,
    secondaryScale,
    primaryAxisFormatCode: primaryAxisFormatCode ?? dataLabelFormatCode,
    secondaryAxisFormatCode,
    valueMax: resolvedScale.max,
    primaryValueMax: resolvedScale.max,
    secondaryValueMax: secondaryScale?.max,
    title: chartTitle(el),
    legend,
    // Include an implicit top legend in the same geometry pass as an explicit one.
    showLegend: legend.show && (el.legend !== undefined || legend.position === "top"),
    showValue: el.labels !== false,
    dataLabelFormatCode,
    perCategoryColors,
    layout,
  };
}

export function hexNoHash(color: string): string {
  return color.replace(/^#/, "").toUpperCase();
}
