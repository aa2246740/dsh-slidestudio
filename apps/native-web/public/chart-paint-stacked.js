import {
  axisLinesSvg,
  chartGridSvg,
  chartRuntime,
  presentPointRuns,
  scaleFraction,
  seriesLinesSvg,
} from "./chart-paint-layout.js";
import { escapeHtmlText } from "./rich-text-editor.js";

/** @import { SegmentOptions, StackedOptions, StackedSeries } from "../types/app/chart-paint.js" */

const FOCUS_STROKE = `stroke="#2f86f0" stroke-width="2"`;

/**
 * @param {SegmentOptions} options
 * @param {number} category @param {number} across @param {string} highlight
 * @param {{seriesIndex: number, from: number, to: number, value: number}} segment
 */
function stackedSegmentItemSvg(options, category, across, highlight, segment) {
  const rt = chartRuntime();
  const { horizontal, grouping, bars, along, thickness, showLabels, dataLabelPx, ink, valueText, paint } = options;
  const low = along(Math.min(segment.from, segment.to));
  const high = along(Math.max(segment.from, segment.to));
  const extent = Math.max(0, Math.abs(high - low));
  if (extent <= 0) return "";
  const series = bars[segment.seriesIndex];
  const fill = escapeHtmlText(series?.pointColors?.[category] || paint(segment.seriesIndex, category));
  const geometry = horizontal
    ? { x: low, y: across, width: extent, height: thickness }
    : { x: across, y: high, width: thickness, height: extent };
  const rect = `<rect data-chart-segment data-category="${category}" data-series="${segment.seriesIndex}" x="${geometry.x}" y="${geometry.y}" width="${geometry.width}" height="${geometry.height}" fill="${options.barPaint?.(fill) ?? fill}"${highlight}></rect>`;
  const shown = showLabels && segment.value !== 0 && extent >= dataLabelPx + 2;
  if (!shown) return rect;
  const label =
    grouping === "percentStacked"
      ? rt.percentText(segment.value)
      : series?.formatCode
        ? rt.formatChartValueWithCode(segment.value, series.formatCode)
        : valueText(segment.value);
  if (!label) return rect;
  const labelInk =
    series?.labelColor ||
    rt.insideSegmentLabelInk(fill, rt.estimateInsideLabelWidth(label, dataLabelPx), geometry.width) ||
    options.appearance?.style?.dataLabelTextColor ||
    ink;
  const text = `<text x="${geometry.x + geometry.width / 2}" y="${geometry.y + geometry.height / 2 + 3}" text-anchor="middle" font-size="${dataLabelPx}"${options.appearance?.labelWeight ?? ""} fill="${escapeHtmlText(labelInk)}">${escapeHtmlText(label)}</text>`;
  return rect + text;
}

/**
 * Segment rectangles and labels for the bar series that stack into one column (or row) per category.
 * @param {SegmentOptions} options
 * @returns {string} SVG markup for the segments, without the outer `<svg>` element
 */
export function stackedSegmentsSvg(options) {
  const rt = chartRuntime();
  const { grouping, count, bars, slot, thickness } = options;
  const focusRow = options.focusRow ?? -1;
  return Array.from({ length: count }, (_, category) => {
    const band = slot(category);
    const across = band.start + (band.size - thickness) / 2;
    const highlight = focusRow === category ? ` ${FOCUS_STROKE}` : "";
    return rt
      .stackedCategory(bars, category, grouping === "percentStacked")
      .segments.map((segment) => stackedSegmentItemSvg(options, category, across, highlight, segment))
      .join("");
  }).join("");
}

/**
 * @param {StackedSeries[]} lines @param {StackedSeries[]} series
 * @param {StackedOptions["appearance"]} appearance
 * @param {(category: number) => number} bandCenter @param {(value: number) => number} along
 * @param {StackedOptions["paint"]} paint
 */
function stackedLinesSvg(lines, series, appearance, bandCenter, along, paint) {
  const rt = chartRuntime();
  const style = appearance?.style;
  const lineWidth =
    style?.lineWidthPt !== undefined ? Math.max(1.25, style.lineWidthPt * rt.chartPointScale(style)) : 3;
  const lineSmooth = Boolean(style?.lineSmooth);
  const markerR =
    style?.markerSymbol === "none"
      ? 0
      : style?.markerSize !== undefined
        ? Math.max(1.5, Math.min(3, style.markerSize * 0.75))
        : 3;
  return lines
    .map((line, offset) => {
      const seriesIndex = series.indexOf(line);
      const color = escapeHtmlText(paint(seriesIndex, 0));
      const pts = line.values.map((value, category) =>
        line.missing?.[category] ? null : { x: bandCenter(category), y: along(value), value },
      );
      const runs = presentPointRuns(pts);
      const linesSvg = seriesLinesSvg(runs, color, line.lineStyle, {
        width: lineWidth,
        smooth: lineSmooth,
        lineIndex: offset,
      });
      const dots =
        markerR > 0
          ? runs
              .flat()
              .map((point) => `<circle cx="${point.x}" cy="${point.y}" r="${markerR}" fill="${color}"/>`)
              .join("")
          : "";
      return linesSvg + dots;
    })
    .join("");
}

/**
 * @param {StackedOptions} options
 * @returns {string} SVG markup without the outer `<svg>` element
 */
export function paintStackedBarsSvg(options) {
  const { plot, orientation, grouping, categories, series, scale, focusRow, showLabels, ink } = options;
  const { fonts, formatTick, valueText, categoryY, paint } = options;
  const horizontal = orientation === "horizontal";
  /** @param {number} value */
  const along = (value) => {
    const clamped = Math.max(scale.min, Math.min(scale.max, value));
    return horizontal
      ? plot.x + scaleFraction(clamped, scale.min, scale.max) * plot.w
      : plot.y + scaleFraction(-clamped, -scale.max, -scale.min) * plot.h;
  };
  const bars = series.filter((item) => item.kind === "bar");
  const lines = grouping === "stacked" && !horizontal ? series.filter((item) => item.kind !== "bar") : [];
  const count = Math.max(1, categories.length);
  // A stack consumes one slot, regardless of its number of series.
  const gapWidth = options.appearance?.style?.barGapWidth;
  const band = (horizontal ? plot.h : plot.w) / count;
  const thickness = band / (1 + (gapWidth ?? 50) / 100);
  /** @param {number} category */
  const bandStart = (category) => (horizontal ? plot.y + category * band : plot.x + category * band);
  /** @param {number} category */
  const bandCenter = (category) => bandStart(category) + band / 2;

  const grid = chartGridSvg({ ...options, bottom: horizontal ? categoryY : undefined }, scale.ticks, along, formatTick);
  const baseline = along(Math.min(scale.max, Math.max(scale.min, 0)));
  const axes = axisLinesSvg(options.appearance, plot, baseline, horizontal);
  const segmentMarkup = stackedSegmentsSvg({
    appearance: options.appearance,
    barPaint: options.barPaint,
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
  const lineMarkup = stackedLinesSvg(lines, series, options.appearance, bandCenter, along, paint);
  const categoryLabels =
    options.multiLevelLabels ||
    categories
      .map((category, index) =>
        horizontal
          ? `<text x="${plot.x - 7}" y="${bandCenter(index) + 3}" text-anchor="end" font-size="${fonts.category}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(category)}</text>`
          : `<text x="${bandCenter(index)}" y="${categoryY}" text-anchor="middle" font-size="${fonts.category}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(category)}</text>`,
      )
      .join("");
  return `${grid}${axes}${segmentMarkup}${lineMarkup}${categoryLabels}`;
}
