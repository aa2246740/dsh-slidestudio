/**
 * Shared deterministic nice value-axis scaling.
 * Served to the browser as `/runtime/chart-scale.js` with zero Node-only APIs.
 */
import type { ChartElement } from "./types.js";
import type { CategoricalChartModel } from "./chart-semantics.js";
import { clampDouble, decimalsForStep, resolveAxisFormatCode, widestTickText } from "./chart-format.js";

export {
  chartNumberFormatCode,
  chartZeroHiddenFormatCode,
  clampDouble,
  formatChartValue,
  formatChartValueWithCode,
  isPercentFormatCode,
  percentText,
  resolveAxisFormatCode,
  seriesDecimals,
  widestTickText,
} from "./chart-format.js";

export type ChartScale = Readonly<{
  min: number;
  max: number;
  step: number;
  /** Interior gridline values (min..max endpoints included). */
  ticks: number[];
  /** Decimals needed to render `step` exactly. */
  tickDecimals: number;
}>;

const NICE_STEPS = [1, 2, 2.5, 5, 10];

/** Divide before subtracting if a finite pair spans more than the double range. */
export function chartScaleFraction(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  if (value <= min) return 0;
  if (value >= max) return 1;
  const span = max - min;
  return Number.isFinite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
}

function niceStep(roughStep: number): number {
  if (!Number.isFinite(roughStep) || roughStep <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const fraction = roughStep / magnitude;
  for (const nice of NICE_STEPS) {
    if (fraction <= nice) return nice * magnitude;
  }
  return 10 * magnitude;
}

function expandDegenerateRange(lo: number, hi: number, includeZero: boolean): [number, number] {
  if (lo !== hi) return [lo, hi];
  if (lo === 0) return [0, 1];
  const pad = Math.max(Math.abs(lo) * 0.1, 1);
  if (!includeZero) return [clampDouble(lo - pad), clampDouble(hi + pad)];
  return lo < 0 ? [lo, hi + pad] : [lo - pad, hi];
}

/**
 * One deterministic nice scale for the canvas and the exporter. Supports
 * negatives and values < 1, always returns a non-empty tick set, and snaps
 * min/max onto step boundaries so canvas grid and PowerPoint majorUnit match.
 */
export function niceScale(values: readonly number[], opts?: { includeZero?: boolean; tickCount?: number }): ChartScale {
  const tickCount = Math.max(2, Math.floor(opts?.tickCount ?? 5));
  const finite = values.filter((v) => Number.isFinite(v));
  if (!finite.length) {
    return { min: 0, max: 1, step: 0.5, ticks: [0, 0.5, 1], tickDecimals: 1 };
  }
  const includeZero = Boolean(opts?.includeZero);
  let lo = Math.min(...finite);
  let hi = Math.max(...finite);
  if (includeZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  [lo, hi] = expandDegenerateRange(lo, hi, includeZero);
  const span = hi - lo;
  const roughStep = Number.isFinite(span) ? span / tickCount : hi / tickCount - lo / tickCount;
  const step = Number(niceStep(roughStep).toPrecision(2));
  const tickDecimals = decimalsForStep(step);
  const fix = (v: number) => clampDouble(Number(tickDecimals <= 100 ? v.toFixed(tickDecimals) : v.toPrecision(15)));
  const first = Math.floor(Number((lo / step).toPrecision(15)));
  const last = Math.ceil(Number((hi / step).toPrecision(15)));
  // At the limits of double precision the step may underflow or both quotients may round to one index.
  if (!(step > 0) || !Number.isFinite(step) || !(last > first) || last - first > tickCount + 2) {
    const fallback = Number.isFinite(span) ? span : roughStep;
    const ticks = Number.isFinite(span) ? [lo, hi] : [lo, 0, hi];
    return { min: lo, max: hi, step: fallback, ticks, tickDecimals: decimalsForStep(fallback) };
  }
  const ticks: number[] = [];
  for (let index = 0; index <= last - first; index += 1) ticks.push(fix((first + index) * step));
  return { min: fix(first * step), max: fix(last * step), step, ticks, tickDecimals };
}

/** The next larger value of the 1/2/2.5/5 × 10ⁿ ladder. */
function nextNiceStep(step: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const fraction = Number((step / magnitude).toPrecision(3));
  return Number(((NICE_STEPS.find((nice) => nice > fraction + 1e-9) ?? 10) * magnitude).toPrecision(2));
}

const MIN_PRECISE_STEP = Number.MIN_VALUE * 2 ** 20;

/**
 * Secondary axis of a combo chart with exactly the primary number of intervals,
 * so every right-axis tick sits on a primary gridline in both canvas and PPTX.
 */
export function alignedSecondaryScale(values: readonly number[], primary: ChartScale): ChartScale {
  const intervals = Math.max(1, primary.ticks.length - 1);
  const finite = values.filter((v) => Number.isFinite(v));
  if (!finite.length) return niceScale(values, { includeZero: true, tickCount: intervals });
  const lo = Math.min(0, ...finite);
  const hi = Math.max(0, ...finite) || (lo === 0 ? 1 : 0);
  const unit = (hi - lo) / intervals < MIN_PRECISE_STEP ? Number.MIN_VALUE : 1;
  const whole = (value: number) => (unit === 1 ? value : Math.max(1, Math.ceil(value)));
  const [low, high] = [lo / unit, hi / unit];
  const rough = Number.isFinite(high - low) ? (high - low) / intervals : high / intervals - low / intervals;
  let step = whole(Number(niceStep(rough).toPrecision(2)));
  let first = Math.floor(Number((low / step).toPrecision(15)));
  for (let guard = 0; guard < 8 && (first + intervals) * step < high * (1 - 1e-12); guard += 1) {
    step = whole(nextNiceStep(step));
    first = Math.floor(Number((low / step).toPrecision(15)));
  }
  const decimals = decimalsForStep(step);
  const fix = (v: number) => (decimals <= 100 ? Number(v.toFixed(decimals)) : Number(v.toPrecision(15)));
  const ticks = Array.from({ length: intervals + 1 }, (_, index) => fix((first + index) * step) * unit);
  const tickDecimals = decimalsForStep(step * unit);
  if (ticks.every(Number.isFinite)) {
    return { min: ticks[0]!, max: ticks[intervals]!, step: step * unit, ticks, tickDecimals };
  }
  const even = ticks.map((_, index) => lo * (1 - index / intervals) + hi * (index / intervals));
  return { min: lo, max: hi, step: even[1]! - even[0]!, ticks: even, tickDecimals: 0 };
}

/** Rewrite a `ChartScale` to honor explicit `min`/`max` bounds with the same interval count. */
export function boundScale(
  base: ChartScale,
  bounds?: { min?: number; max?: number },
  fixedIntervals?: number,
): ChartScale {
  const min = bounds?.min;
  const max = bounds?.max;
  if (!Number.isFinite(min) && !Number.isFinite(max)) return base;
  const lower = min !== undefined && Number.isFinite(min) ? min : base.min;
  const upper = max !== undefined && Number.isFinite(max) ? max : base.max;
  const intervals = Math.max(1, Math.floor(fixedIntervals ?? base.ticks.length - 1));
  const span = upper - lower;
  const step = Number.isFinite(span) ? span / intervals : upper / intervals - lower / intervals;
  if (!(step > 0) || !Number.isFinite(step)) return base;
  const tickDecimals = Math.max(decimalsForStep(step), decimalsForStep(lower), decimalsForStep(upper));
  const ticks = Array.from({ length: intervals + 1 }, (_, index) =>
    index === 0
      ? lower
      : index === intervals
        ? upper
        : Number.isFinite(span)
          ? lower + step * index
          : index <= intervals / 2
            ? lower + step * index
            : upper - step * (intervals - index),
  );
  return { min: lower, max: upper, step, ticks, tickDecimals };
}

/** Authored ends are independent. A generated maximum is never an author lock. */
export function chartAxisLocks(axis: ChartElement["axis"]) {
  return {
    preservePrimaryMin: Number.isFinite(axis?.yMin),
    preservePrimaryMax: Number.isFinite(axis?.yMax),
    preserveSecondaryMin: Number.isFinite(axis?.secondaryYMin),
    preserveSecondaryMax: Number.isFinite(axis?.secondaryYMax),
  };
}

/** Round the range relative to the baseline, including narrow percentage and time axes. */
export function columnLabelScale(scale: ChartScale, peak: number, plotHeightPx = Infinity, labelFontPx = 0) {
  if (!Number.isFinite(peak) || peak <= scale.min) return scale;
  const reservePx = labelFontPx * 1.5 + 8;
  const ratio = Number.isFinite(plotHeightPx)
    ? Math.max(1.18, plotHeightPx / Math.max(plotHeightPx * 0.42, plotHeightPx - reservePx))
    : 1.18;
  const span = clampDouble((peak - scale.min) * ratio);
  if (scale.max - scale.min >= span) return scale;
  if (Number.isFinite(plotHeightPx)) return boundScale(scale, { max: scale.min + span });
  const nice = niceScale([0, span]);
  return boundScale(scale, { max: clampDouble(scale.min + Math.max(span, nice.max)) }, nice.ticks.length - 1);
}

function axisSeriesValues(
  model: CategoricalChartModel,
  secondary: boolean,
): {
  values: number[];
  strokes: boolean;
} {
  const rows = model.series.filter((s) => (s.axis === "secondary") === secondary);
  const values = rows.flatMap((s) =>
    s.kind === "bar" && model.grouping !== "clustered"
      ? []
      : s.values.filter((v, i) => Number.isFinite(v) && !s.missing?.[i]),
  );
  return { values, strokes: rows.some((s) => s.kind !== "bar") };
}

function expandScaleMargins(
  scale: ChartScale,
  low: number,
  high: number,
  up: boolean,
  down: boolean,
  secondary: boolean,
  strokes: boolean,
  height: number,
  font: number,
): ChartScale {
  const baseSpan = scale.max - scale.min;
  if (
    !Number.isFinite(baseSpan) ||
    !Number.isFinite(high - low) ||
    !Number.isFinite(high - scale.min) ||
    !Number.isFinite(scale.max - low)
  ) {
    return scale;
  }
  const pad = Math.min(
    up && down ? 0.42 : 0.55,
    Math.max(strokes ? 0 : 1 - 1 / 1.18, (font + 6) / Math.max(height, 1)),
  );
  const corridor = secondary && (low - scale.min) / baseSpan >= 0.65 && pad < 0.3;
  const a = up ? pad : 0;
  const b = down ? (corridor ? 0.66 : pad) : 0;
  const span = Math.max(
    scale.max - scale.min,
    (high - scale.min) / (1 - a),
    (scale.max - low) / (1 - b),
    (high - low) / (1 - a - b),
  );
  const min = down ? Math.min(scale.min, low - b * span) : scale.min;
  const max = up ? Math.max(scale.max, high + a * span) : scale.max;
  return min === scale.min && max === scale.max ? scale : boundScale(scale, { min, max });
}

function fitSingleAxisScale(
  model: CategoricalChartModel,
  scale: ChartScale,
  secondary: boolean,
  locks: ReturnType<typeof chartAxisLocks>,
  height: number,
  font: number,
): ChartScale {
  const { values, strokes } = axisSeriesValues(model, secondary);
  if (!values.length) return scale;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const lockMax = secondary ? locks.preserveSecondaryMax : locks.preservePrimaryMax;
  const lockMin = secondary ? locks.preserveSecondaryMin : locks.preservePrimaryMin;
  const up = !lockMax && (strokes || high > 0);
  const down = !lockMin && (strokes || low < 0);
  if (up && !down && !strokes) return columnLabelScale(scale, high, height, font);
  return expandScaleMargins(scale, low, high, up, down, secondary, strokes, height, font);
}

/** Reserve ink at both ends simultaneously. Expanding one end must not eat the opposite margin. */
export function fitChartScales(model: CategoricalChartModel, axis: ChartElement["axis"], height: number, font: number) {
  const locks = chartAxisLocks(axis);
  const scale = fitSingleAxisScale(model, model.scale, false, locks, height, font);
  const secondaryScale =
    model.secondaryScale && fitSingleAxisScale(model, model.secondaryScale, true, locks, height, font);
  if (scale === model.scale && secondaryScale === model.secondaryScale) return model;
  return { ...model, scale, secondaryScale };
}

/** Use identical axis limits, tick formatting and text reserves in SVG and Office. */
export function categoricalAxes(model: CategoricalChartModel, axis: ChartElement["axis"]) {
  const primary = model.series.filter((series) => series.axis !== "secondary");
  const secondary = model.series.filter((series) => series.axis === "secondary");
  const secondaryScale = secondary.length
    ? (model.secondaryScale ??
      boundScale(
        alignedSecondaryScale(
          secondary.flatMap((series) => series.values.filter((_, i) => !series.missing?.[i])),
          model.scale,
        ),
        { min: axis?.secondaryYMin, max: axis?.secondaryYMax },
        model.scale.ticks.length - 1,
      ))
    : undefined;
  const percent = model.grouping === "percentStacked";
  const primaryAxisFormatCode = percent
    ? "0%"
    : resolveAxisFormatCode(
        (primary.length ? primary : model.series).map((series) => series.formatCode),
        model.scale,
      );
  const secondaryAxisFormatCode = secondaryScale
    ? resolveAxisFormatCode(
        secondary.map((series) => series.formatCode),
        secondaryScale,
      )
    : undefined;
  return {
    primaryAxisFormatCode,
    secondaryAxisFormatCode,
    secondaryScale,
    widestTickLabel: widestTickText(model.scale, percent || primaryAxisFormatCode),
    widestSecondaryTickLabel: secondaryScale
      ? widestTickText(secondaryScale, secondaryAxisFormatCode ?? false)
      : undefined,
  };
}
