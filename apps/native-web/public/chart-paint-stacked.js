import { chartRuntime, scaleFraction } from "./chart-paint-layout.js";
import { escapeHtmlText } from "./rich-text-editor.js";

/**
 *  Stacked and percent-stacked bar markup, plus line-kind series in a stacked combo. Positive segments stack away from zero (up or right), negative ones the other way. A percent-stacked
 *  category takes each segment's signed share of the category's absolute total, so a category without negatives fills the whole plot extent and a negative share reaches below zero. Pure: the caller supplies plot geometry and text sizes.
 * @typedef {{name: string, values: number[], kind: string}} StackedSeries
 */

const FOCUS_STROKE = `stroke="#2f86f0" stroke-width="2"`;
/** Segments shorter than this carry no data label, so labels do not overlap their neighbours. */
const MIN_LABEL_EXTENT = 9;

/** A finite cell value: NaN reads as 0 and ±Infinity saturates at ±Number.MAX_VALUE. @param {number | undefined} value */
function clampFinite(value) {
  const number = Number(value) || 0;
  return Math.min(Number.MAX_VALUE, Math.max(-Number.MAX_VALUE, number));
}

/** @param {number[]} values @param {1 | -1} sign the exact same-sign total, ±Infinity when it overflows a double */
function signedTotal(values, sign) {
  return values.reduce((sum, value) => (Math.sign(value) === sign ? sum + value : sum), 0);
}

/**
 * Stack a category whose same-sign total overflows a double. Positions are summed on values divided by a power of two
 * (exact, and small enough that no sum overflows), then mapped back: a side whose total fits keeps its exact
 * positions, an overflowing side is stretched onto the ±Number.MAX_VALUE the stacked axis saturates at. Every
 * segment keeps its share, so two 1e308 (or two Number.MAX_VALUE) segments paint as two equal halves. Labels keep
 * the original values.
 * @param {number[]} values @param {(value: number) => string} valueText
 */
function overflowSegments(values, valueText) {
  const unit = 2 ** Math.ceil(Math.log2(values.length));
  const scaled = values.map((value) => value / unit);
  /** @param {1 | -1} sign */
  const stretch = (sign) => {
    const total = signedTotal(scaled, sign);
    return Number.isFinite(total * unit) ? unit : Number.MAX_VALUE / Math.abs(total);
  };
  const factor = { 1: stretch(1), [-1]: stretch(-1) };
  const ends = { 1: 0, [-1]: 0 };
  return values.map((value, seriesIndex) => {
    const sign = value < 0 ? -1 : 1;
    const from = ends[sign];
    ends[sign] += scaled[seriesIndex];
    return { seriesIndex, from: from * factor[sign], to: ends[sign] * factor[sign], label: valueText(value), value };
  });
}

/** Stack segments for one category. Returns value-space spans, each with its label text. Same-sign totals beyond
 *  ±Number.MAX_VALUE stack proportionally (see `overflowSegments`) and percent shares are taken on values scaled by
 *  the category's largest magnitude, so extreme values (two 1e308 segments) never overflow to Infinity, distort
 *  their ratio, or collapse to an empty bar.
 * @param {StackedSeries[]} bars @param {number} category @param {"stacked" | "percentStacked"} grouping
 * @param {(value: number) => string} valueText
 */
function categorySegments(bars, category, grouping, valueText) {
  const values = bars.map((series) => clampFinite(series.values[category]));
  let positive = 0;
  let negative = 0;
  /** @param {number} seriesIndex @param {number} amount @param {string} label @param {number} value */
  const segment = (seriesIndex, amount, label, value) => {
    const from = amount >= 0 ? positive : negative;
    if (amount >= 0) positive = clampFinite(positive + amount);
    else negative = clampFinite(negative + amount);
    return { seriesIndex, from, to: amount >= 0 ? positive : negative, label, value };
  };
  if (grouping === "percentStacked") {
    const maxAbs = Math.max(0, ...values.map(Math.abs));
    if (maxAbs <= 0) return [];
    const scaledTotal = values.reduce((sum, value) => sum + Math.abs(value / maxAbs), 0);
    return values.map((value, seriesIndex) => {
      const share = value / maxAbs / scaledTotal;
      return segment(seriesIndex, share, chartRuntime().percentText(share), share);
    });
  }
  if (!Number.isFinite(signedTotal(values, 1)) || !Number.isFinite(signedTotal(values, -1))) {
    return overflowSegments(values, valueText);
  }
  return values.map((value, seriesIndex) => segment(seriesIndex, value, valueText(value), value));
}

/**
 *  Segment rectangles and labels for the bar series that stack into one column (or row) per category. `slot(category)` gives where a band starts and how long it is along the category
 *  axis; `along(value)` maps a value onto the value axis. The bar is `thickness` wide, centred in its band. Pure, like `paintStackedBarsSvg`.
 * @param {{
 *  horizontal: boolean, grouping: "stacked" | "percentStacked", count: number, bars: StackedSeries[], along: (value: number) => number, slot: (category: number) => {start: number, size: number}, thickness: number, focusRow?: number,
 *  showLabels: boolean, dataLabelPx: number, ink: string, valueText: (value: number) => string, paint: (seriesIndex: number, categoryIndex: number) => string, }} options
 * @returns {string} SVG markup for the segments, without the outer `<svg>` element
 */
export function stackedSegmentsSvg(options) {
  const { horizontal, grouping, count, bars, along, slot, thickness } = options;
  const { showLabels, dataLabelPx, ink, valueText, paint } = options;
  const focusRow = options.focusRow ?? -1;
  return Array.from({ length: count }, (_, category) => {
    const band = slot(category);
    const across = band.start + (band.size - thickness) / 2;
    const highlight = focusRow === category ? ` ${FOCUS_STROKE}` : "";
    return categorySegments(bars, category, grouping, valueText)
      .map((segment) => {
        const low = along(Math.min(segment.from, segment.to));
        const high = along(Math.max(segment.from, segment.to));
        const extent = Math.max(0, Math.abs(high - low));
        if (extent <= 0) return "";
        const fill = escapeHtmlText(paint(segment.seriesIndex, category));
        const geometry = horizontal
          ? { x: low, y: across, width: extent, height: thickness }
          : { x: across, y: high, width: thickness, height: extent };
        const rect = `<rect data-chart-segment data-category="${category}" data-series="${segment.seriesIndex}" x="${geometry.x}" y="${geometry.y}" width="${geometry.width}" height="${geometry.height}" fill="${fill}"${highlight}></rect>`;
        const shown = showLabels && segment.value !== 0 && extent >= MIN_LABEL_EXTENT;
        if (!shown) return rect;
        const text = `<text x="${geometry.x + geometry.width / 2}" y="${geometry.y + geometry.height / 2 + 3}" text-anchor="middle" font-size="${dataLabelPx}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(segment.label)}</text>`;
        return rect + text;
      })
      .join("");
  }).join("");
}

/**
 * @param {{
 *  plot: {x: number, y: number, w: number, h: number}, orientation: "vertical" | "horizontal", grouping: "stacked" | "percentStacked", categories: string[], series: StackedSeries[],
 *  scale: {min: number, max: number, ticks: number[], tickDecimals: number}, focusRow: number, showLabels: boolean, ink: string, gridColor: string, fonts: {tick: number, category: number, dataLabel: number},
 *  formatTick: (value: number) => string, valueText: (value: number) => string, categoryY: number, paint: (seriesIndex: number, categoryIndex: number) => string, }} options
 * @returns {string} SVG markup without the outer `<svg>` element
 */
export function paintStackedBarsSvg(options) {
  const { plot, orientation, grouping, categories, series, scale, focusRow, showLabels, ink } = options;
  const { gridColor, fonts, formatTick, valueText, categoryY, paint } = options;
  const horizontal = orientation === "horizontal";
  /** @param {number} value */
  const along = (value) =>
    horizontal
      ? plot.x + scaleFraction(value, scale.min, scale.max) * plot.w
      : plot.y + plot.h - scaleFraction(value, scale.min, scale.max) * plot.h;
  const bars = series.filter((item) => item.kind === "bar");
  const lines = grouping === "stacked" && !horizontal ? series.filter((item) => item.kind !== "bar") : [];
  const count = Math.max(1, categories.length);
  // Same spacing as the clustered painter, with the bar taking two thirds of each band.
  const gap = horizontal ? 7 : 10;
  const band = horizontal ? (plot.h - gap * (count - 1)) / count : (plot.w - gap * (count - 1)) / count;
  const thickness = band / 1.5;
  /** @param {number} category */
  const bandStart = (category) => (horizontal ? plot.y + category * (band + gap) : plot.x + category * (band + gap));
  /** @param {number} category */
  const bandCenter = (category) => bandStart(category) + band / 2;

  const grid = scale.ticks
    .map((tick) => {
      const position = along(tick);
      const label = escapeHtmlText(formatTick(tick));
      return horizontal
        ? `<line x1="${position}" y1="${plot.y}" x2="${position}" y2="${plot.y + plot.h}" stroke="${escapeHtmlText(gridColor)}" stroke-width="1"/><text x="${position}" y="${categoryY}" text-anchor="middle" font-size="${fonts.tick}" fill="${escapeHtmlText(ink)}">${label}</text>`
        : `<line x1="${plot.x}" y1="${position}" x2="${plot.x + plot.w}" y2="${position}" stroke="${escapeHtmlText(gridColor)}" stroke-width="1"/><text x="${plot.x - 6}" y="${position + 3}" text-anchor="end" font-size="${fonts.tick}" fill="${escapeHtmlText(ink)}">${label}</text>`;
    })
    .join("");

  const segmentMarkup = stackedSegmentsSvg({
    horizontal,
    grouping,
    count: categories.length,
    bars,
    along,
    slot: (category) => ({ start: bandStart(category), size: band }),
    thickness,
    focusRow,
    showLabels,
    dataLabelPx: fonts.dataLabel,
    ink,
    valueText,
    paint,
  });

  // Line-kind series in a stacked combo share the bar scale, plotted at each category centre.
  const lineMarkup = lines
    .map((line, offset) => {
      const seriesIndex = series.indexOf(line);
      const color = escapeHtmlText(paint(seriesIndex, 0));
      const points = line.values.map((value, category) => ({
        x: bandCenter(category),
        y: along(value),
        value,
      }));
      const list = points.map((point) => `${point.x},${point.y}`).join(" ");
      const dots = points.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="3" fill="${color}"/>`).join("");
      const labels = showLabels
        ? points
            .map(
              (point) =>
                `<text x="${point.x}" y="${Math.max(plot.y + 11, point.y - 7)}" text-anchor="middle" font-size="${fonts.dataLabel}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(valueText(point.value))}</text>`,
            )
            .join("")
        : "";
      return `<polyline data-chart-line="${offset}" points="${list}" fill="none" stroke="${color}" stroke-width="3"></polyline>${dots}${labels}`;
    })
    .join("");

  const categoryLabels = categories
    .map((category, index) =>
      horizontal
        ? `<text x="${plot.x - 7}" y="${bandCenter(index) + 3}" text-anchor="end" font-size="${fonts.category}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(category)}</text>`
        : `<text x="${bandCenter(index)}" y="${categoryY}" text-anchor="middle" font-size="${fonts.category}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(category)}</text>`,
    )
    .join("");
  return `${grid}${segmentMarkup}${lineMarkup}${categoryLabels}`;
}
