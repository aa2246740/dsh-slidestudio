import type { RenderElement } from "@open-slidestudio/canvas-session";
import type {
  CategoricalChartModel,
  CategoricalChartSeries,
  ChartLayout,
  ChartScale,
  TemplateChartStyle,
  Theme,
} from "@open-slidestudio/pptd-v2";
import type { chartAppearance } from "../../public/chart-paint-layout.js";
import type { chartFillPlan } from "../../public/chart-paint-gradient.js";

export type ChartRuntime = Pick<
  typeof import("@open-slidestudio/pptd-v2"),
  | "categoricalChartModel"
  | "chartKind"
  | "chartSurfaceColor"
  | "isDarkChartSurface"
  | "waterfallChartModel"
  | "scatterChartModel"
  | "placeScatterLabels"
  | "presentPointRuns"
  | "stackedCategory"
  | "CHART_TEXT_PX"
  | "chartChrome"
  | "chartFrame"
  | "chartScaleFraction"
  | "chartLayout"
  | "chartMetrics"
  | "chartPointScale"
  | "chartSwatch"
  | "categoryGroups"
  | "estimateInsideLabelWidth"
  | "formatChartValue"
  | "formatChartValueWithCode"
  | "horizontalBarPlot"
  | "insideSegmentLabelInk"
  | "measureChartText"
  | "percentText"
  | "planRadarLabelOffsets"
  | "radarGeometry"
  | "radarPoint"
  | "resolveChartLegend"
  | "seriesDecimals"
  | "widestChartText"
  | "widestTickText"
  | "alignedSecondaryScale"
  | "wrapParentLines"
>;
export type LayoutOptions = {
  scale?: ChartScale;
  secondaryScale?: ChartScale;
  categories?: string[];
  title?: string;
};
export type MultiLevelCtx = {
  rank: number;
  horizontal: boolean;
  origin: number;
  step: number;
  mid: number;
  depth: number;
  offset: number;
  categoryPx: number;
  ink: string;
  plot: ChartLayout["plot"];
  band: NonNullable<ChartLayout["categoryBand"]>;
};
export type ValueHalo = { ink: string; style: string; darkStyle: string };
export type RadarPt = { x: number; y: number; angle: number; value: number; index: number };
export type RadarStyle = { unfilled: boolean; marker: boolean; lineWidth: number };
export type Box = { x: number; y: number; w: number; h: number };
export type ChartStyle = TemplateChartStyle;

type Appearance = ReturnType<typeof chartAppearance>;
export type PartialAppearance = Partial<Appearance>;
export type ChartFills = ReturnType<typeof chartFillPlan>;
export type SpecialChartInput = {
  el?: RenderElement;
  appearance: Appearance;
  fills: ChartFills;
  w: number;
  h: number;
  layout: ChartLayout;
  titleSvg: string;
  legend: string;
  axisTitles: string;
  categorical: CategoricalChartModel;
  swatch: (index: number) => string;
  ink: string;
  gridColor: string;
  showLabels: boolean;
  focusRow: number;
  catBandY: number;
  primaryAxisFormatCode?: string;
  valueText: (value: number, formatCode?: string) => string;
};

type Series = Pick<CategoricalChartSeries, "name" | "values" | "missing" | "formatCode" | "labelColor">;
export type StackedSeries = Series & Pick<CategoricalChartSeries, "kind" | "pointColors" | "lineStyle">;
type AxisOptions = Pick<SpecialChartInput, "ink" | "gridColor" | "showLabels" | "valueText"> & {
  appearance?: PartialAppearance;
  plot: ChartLayout["plot"];
  categories: string[];
  scale: Omit<ChartScale, "step">;
  fonts: Pick<Appearance["fonts"], "tick" | "category" | "dataLabel">;
  formatTick: (value: number) => string;
};
export type RadarOptions = AxisOptions & { series: (Series & { paint: string })[] };
type BarOptions = Pick<AxisOptions, "appearance" | "ink" | "showLabels" | "valueText"> & {
  barPaint?: ChartFills["bar"];
  grouping: "stacked" | "percentStacked";
  paint: (seriesIndex: number, categoryIndex: number) => string;
};
export type SegmentOptions = BarOptions & {
  horizontal: boolean;
  count: number;
  bars: StackedSeries[];
  along: (value: number) => number;
  slot: (category: number) => { start: number; size: number };
  thickness: number;
  focusRow?: number;
  dataLabelPx: number;
};
export type StackedOptions = AxisOptions &
  BarOptions & {
    multiLevelLabels?: string;
    orientation: CategoricalChartModel["orientation"];
    series: StackedSeries[];
    focusRow: number;
    categoryY: number;
  };

export type GridOptions = Pick<AxisOptions, "appearance" | "plot" | "ink" | "gridColor" | "fonts"> & {
  bottom?: number;
  inset?: number;
  secondary?: (index: number) => string;
};
export type ChartRenderElement = RenderElement & { chartFocusRow?: number };
export type ChartPaintContext = {
  elements: RenderElement[];
  backgroundCss: string;
  focusRow: number;
  neutralChrome?: boolean;
  chartChrome?: Theme["chartChrome"];
};
export type CategoricalPaint = SpecialChartInput & {
  type: string;
  labelInk: string;
  yFor: (value: number) => number;
  zeroY: number;
  gridSvg: string;
  axisSvg: string;
  labelsSvg: string;
  multiLevelLabels: string;
  tickText: (tick: number) => string;
};
export type GradientFill = {
  type: "gradient";
  gradientType?: "linear" | "radial";
  angle?: number;
  stops: { position: number; color: string; alpha?: number }[];
};
