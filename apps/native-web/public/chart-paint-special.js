import {
  axisTitlesSvg,
  chartLayoutFor,
  chartRuntime,
  chartSemanticInput,
  chartSvgShell,
  legendSvg,
  scaleFraction,
} from "./chart-paint-layout.js";
import { areaFillAttributes } from "./chart-paint-gradient.js";
import { boxesOverlap, chartLabelPaint, haloStyle, paintDoughnutSvg } from "./chart-paint-doughnut.js";
import { paintRadarSvg } from "./chart-paint-radar.js";
import { paintStackedBarsSvg, stackedSegmentsSvg } from "./chart-paint-stacked.js";
import { escapeHtmlText } from "./rich-text-editor.js";

/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */
/** @typedef {import("@open-slidestudio/pptd-v2").CategoricalChartModel} CategoricalChartModel */
/** @typedef {ReturnType<typeof chartLayoutFor>["layout"]} ChartLayout */
/**
 *  Everything a categorical special painter needs. `legend` and `axisTitles` are markup the caller built for the shared chrome; `swatch` returns the escaped paint for an index.
 * @typedef {{w: number, h: number, layout: ChartLayout, titleSvg: string, legend: string, axisTitles: string, categorical: CategoricalChartModel, swatch: (index: number) => string, ink: string, gridColor: string, showLabels: boolean, focusRow: number, catBandY: number, valueText: (value: number) => string}} SpecialChartInput
 */
/** @param {number} value @param {boolean} [signed] */
function chartNumber(value, signed = false) {
  const { formatChartValue } = chartRuntime();
  return formatChartValue(value, undefined, { signed });
}

/**
 *  A value label that wants to sit at `x`. `baselines` are its candidate baselines, best first; `priority` decides who keeps a spot when
 *  two labels compete (higher wins, ties keep paint order).
 * @typedef {{x: number, baselines: number[], text: string, priority: number}} ValueLabel
 */

/**
 *  Place value labels without overlap. Each label takes its first candidate baseline (clamped into the plot) whose box clears every
 *  label already placed and every obstacle; a label with no clear spot is left off instead of covering a more important one.
 *  Labels carry a halo in the chart surface colour, not an opaque sticker, so they stay crisp over bars, lines and gridlines.
 * @param {ValueLabel[]} labels @param {{x: number, y: number, w: number, h: number}} plot
 * @param {import("./chart-paint-doughnut.js").Box[]} obstacles @param {{ink: string, halo: string}} paint
 */
export function placeValueLabelsSvg(labels, plot, obstacles, paint) {
  const { CHART_TEXT_PX, measureChartText } = chartRuntime();
  const size = CHART_TEXT_PX.dataLabel;
  const placed = [...obstacles];
  /** @type {string[]} */
  const out = [];
  const ordered = labels
    .map((label, order) => ({ label, order }))
    .sort((a, b) => b.label.priority - a.label.priority || a.order - b.order);
  for (const { label } of ordered) {
    const half = measureChartText(label.text, size) / 2 + 1;
    const x = Math.max(plot.x + half, Math.min(label.x, plot.x + plot.w - half));
    const baseline = label.baselines
      .map((candidate) => Math.max(plot.y + size, Math.min(candidate, plot.y + plot.h - 2)))
      .find((candidate) => {
        const box = { left: x - half, right: x + half, top: candidate - size * 0.85, bottom: candidate + size * 0.2 };
        return !placed.some((other) => boxesOverlap(box, other));
      });
    if (baseline === undefined) continue;
    placed.push({ left: x - half, right: x + half, top: baseline - size * 0.85, bottom: baseline + size * 0.2 });
    out.push(
      `<text data-chart-value-label="" x="${x}" y="${baseline}" text-anchor="middle" font-size="${size}" fill="${paint.ink}" ${haloStyle(paint.halo)}>${escapeHtmlText(label.text)}</text>`,
    );
  }
  return out.join("");
}

/**
 *  Segment labels of the stacked primary bars of a combo, centred in their segments, so they join the shared overlap check.
 * @param {{name: string, values: number[]}[]} bars @param {number} count @param {boolean} percent
 * @param {(value: number) => number} yFor @param {(category: number) => number} centerX @param {(value: number) => string} valueText
 * @returns {ValueLabel[]}
 */
function stackedValueLabels(bars, count, percent, yFor, centerX, valueText) {
  const { CHART_TEXT_PX, percentText } = chartRuntime();
  return Array.from({ length: count }, (_, category) => {
    const total = bars.reduce((sum, series) => sum + Math.abs(series.values[category] || 0), 0);
    const ends = { positive: 0, negative: 0 };
    return bars.flatMap((series) => {
      const raw = series.values[category] || 0;
      const value = percent ? (total > 0 ? raw / total : 0) : raw;
      const key = value >= 0 ? "positive" : "negative";
      const from = ends[key];
      ends[key] += value;
      const extent = Math.abs(yFor(ends[key]) - yFor(from));
      if (value === 0 || extent < CHART_TEXT_PX.dataLabel + 2) return [];
      const mid = (yFor(from) + yFor(ends[key])) / 2 + CHART_TEXT_PX.dataLabel * 0.35;
      return [
        { x: centerX(category), baselines: [mid], text: percent ? percentText(value) : valueText(value), priority: 1 },
      ];
    });
  }).flat();
}

/** Value-axis grid + tick labels for a shared scale inside `plot`. */

/** @param {RenderElement} el @param {number} w @param {number} h @param {string} titleSvg @param {string} axisSvg @param {string} ink @param {string} gridColor */
export function paintWaterfallSvg(el, w, h, titleSvg, axisSvg, ink, gridColor) {
  const { waterfallChartModel, CHART_TEXT_PX, formatChartValue } = chartRuntime();
  const model = waterfallChartModel(chartSemanticInput(el));
  const { layout } = chartLayoutFor(el, null, {
    scale: model.scale,
    categories: model.bars.map((bar) => bar.label),
  });
  const plot = layout.plot;
  /** Measured down from the top (max), negated so the overflow-safe fraction reads `(max - value) / (max - min)`. @param {number} value */
  const yFor = (value) => plot.y + scaleFraction(-value, -model.scale.max, -model.scale.min) * plot.h;
  const group = plot.w / Math.max(1, model.bars.length);
  const barW = Math.max(8, Math.min(46, group * 0.58));
  const grid = model.scale.ticks
    .map((tick) => {
      const y = yFor(tick);
      return `<line x1="${plot.x}" y1="${y}" x2="${plot.x + plot.w}" y2="${y}" stroke="${gridColor}" stroke-width="1"/><text x="${plot.x - 6}" y="${y + 3}" text-anchor="end" font-size="${CHART_TEXT_PX.tick}" fill="${ink}">${escapeHtmlText(formatChartValue(tick, model.scale.tickDecimals))}</text>`;
    })
    .join("");
  const palette = Array.isArray(el.chartColors) ? el.chartColors : [];
  const increaseColor = palette[0] || "#10B981";
  const decreaseColor = palette[1] || "#EF4444";
  const totalColor = palette[2] || "#F59E0B";
  const bars = model.bars
    .map((bar, index) => {
      const centerX = plot.x + group * (index + 0.5);
      const x = centerX - barW / 2;
      const yTop = Math.max(plot.y, yFor(Math.max(bar.start, bar.end)));
      const yBottom = Math.min(plot.y + plot.h, yFor(Math.min(bar.start, bar.end)));
      const height = Math.max(2, yBottom - yTop);
      const color = bar.kind === "increase" ? increaseColor : bar.kind === "decrease" ? decreaseColor : totalColor;
      const value = chartNumber(bar.value, bar.kind === "increase" || bar.kind === "decrease");
      const labelY = Math.max(plot.y + 11, yTop - 4);
      const categoryY = layout.categoryBand ? layout.categoryBand.y + CHART_TEXT_PX.category : plot.y + plot.h + 14;
      const next = model.bars[index + 1];
      const connector = next
        ? `<line x1="${x + barW}" y1="${yFor(next.kind === "total" ? bar.end : next.start)}" x2="${plot.x + group * (index + 1.5) - barW / 2}" y2="${yFor(next.kind === "total" ? bar.end : next.start)}" stroke="#9CA3AF" stroke-width="1" stroke-dasharray="3 3"/>`
        : "";
      return `${connector}<rect x="${x}" y="${yTop}" width="${barW}" height="${height}" rx="1" fill="${color}"/><text x="${centerX}" y="${labelY}" text-anchor="middle" font-size="${CHART_TEXT_PX.dataLabel}" fill="${ink}">${escapeHtmlText(value)}</text><text x="${centerX}" y="${categoryY}" text-anchor="middle" font-size="${CHART_TEXT_PX.category}" fill="${ink}">${escapeHtmlText(bar.label)}</text>`;
    })
    .join("");
  return chartSvgShell(w, h, `${titleSvg}${grid}${bars}${axisSvg}`);
}

/** @param {RenderElement} el @param {number} w @param {number} h @param {string} titleSvg @param {string} ink @param {string} gridColor */
export function paintScatterSvg(el, w, h, titleSvg, ink, gridColor) {
  const { scatterChartModel, placeScatterLabels, CHART_TEXT_PX, formatChartValue } = chartRuntime();
  const model = scatterChartModel(chartSemanticInput(el));
  const { layout } = chartLayoutFor(el, null, {
    scale: model.yScale,
    categories: [],
  });
  const plot = layout.plot;
  const xRange = Math.max(1e-9, model.xMax - model.xMin);
  const yRange = Math.max(1e-9, model.yMax - model.yMin);
  /** @param {number} value */
  const xFor = (value) => plot.x + ((value - model.xMin) / xRange) * plot.w;
  /** @param {number} value */
  const yFor = (value) => plot.y + ((model.yMax - value) / yRange) * plot.h;
  const xThreshold = model.xMin + xRange * 0.7;
  const yThreshold = model.yMin + yRange * 0.7;
  const thresholdX = xFor(xThreshold);
  const thresholdY = yFor(yThreshold);
  const quadrants = `<rect x="${plot.x}" y="${plot.y}" width="${thresholdX - plot.x}" height="${thresholdY - plot.y}" fill="#FEF3C7" opacity="0.45"/><rect x="${thresholdX}" y="${plot.y}" width="${plot.x + plot.w - thresholdX}" height="${thresholdY - plot.y}" fill="#FEE2E2" opacity="0.7"/><rect x="${plot.x}" y="${thresholdY}" width="${thresholdX - plot.x}" height="${plot.y + plot.h - thresholdY}" fill="#ECFDF5" opacity="0.7"/><rect x="${thresholdX}" y="${thresholdY}" width="${plot.x + plot.w - thresholdX}" height="${plot.y + plot.h - thresholdY}" fill="#FEF3C7" opacity="0.45"/>`;
  const grid =
    model.xScale.ticks
      .map((tick) => {
        const x = xFor(tick);
        return `<line x1="${x}" y1="${plot.y}" x2="${x}" y2="${plot.y + plot.h}" stroke="${gridColor}" stroke-width="1"/><text x="${x}" y="${plot.y + plot.h + 13}" text-anchor="middle" font-size="${CHART_TEXT_PX.tick}" fill="${ink}">${escapeHtmlText(formatChartValue(tick, model.xScale.tickDecimals))}</text>`;
      })
      .join("") +
    model.yScale.ticks
      .map((tick) => {
        const y = yFor(tick);
        return `<line x1="${plot.x}" y1="${y}" x2="${plot.x + plot.w}" y2="${y}" stroke="${gridColor}" stroke-width="1"/><text x="${plot.x - 7}" y="${y + 3}" text-anchor="end" font-size="${CHART_TEXT_PX.tick}" fill="${ink}">${escapeHtmlText(formatChartValue(tick, model.yScale.tickDecimals))}</text>`;
      })
      .join("");
  const placements = placeScatterLabels(
    model.points.map((point) => ({
      label: point.label,
      x: xFor(point.x),
      y: yFor(point.y),
    })),
    { left: 2, top: 4, right: w - 2, bottom: h - 3 },
    CHART_TEXT_PX.scatterLabel,
  );
  const points = placements
    .map(
      ({ label, pointX, pointY, textX, baseline, anchor }) =>
        `<circle cx="${pointX}" cy="${pointY}" r="6" fill="#DC2626" stroke="#FFFFFF" stroke-width="2"/><text x="${textX}" y="${baseline}" text-anchor="${anchor}" font-size="${CHART_TEXT_PX.scatterLabel}" font-weight="600" fill="#0B1F3A" style="paint-order:stroke;stroke:#FFFFFF;stroke-width:3px;stroke-linejoin:round;">${escapeHtmlText(label)}</text>`,
    )
    .join("");
  const axes = `<text x="${plot.x + plot.w / 2}" y="${h - 3}" text-anchor="middle" font-size="${CHART_TEXT_PX.axisTitle}" fill="${ink}">${escapeHtmlText(el.chartAxis?.x || model.xName)}</text><text transform="translate(10 ${plot.y + plot.h / 2}) rotate(-90)" text-anchor="middle" font-size="${CHART_TEXT_PX.axisTitle}" fill="${ink}">${escapeHtmlText(el.chartAxis?.y || model.yName)}</text>`;
  return chartSvgShell(w, h, `${titleSvg}${quadrants}${grid}${points}${axes}`);
}

/** @param {RenderElement} el @param {number} w @param {number} h @param {string} titleSvg @param {CategoricalChartModel} categorical @param {(index: number) => string} swatch @param {string} ink @param {string} gridColor @param {boolean} showLabels */
export function paintComboChartSvg(el, w, h, titleSvg, categorical, swatch, ink, gridColor, showLabels) {
  const { CHART_TEXT_PX, formatChartValue, alignedSecondaryScale, percentText } = chartRuntime();
  const secondarySeries = categorical.series.filter((series) => series.axis === "secondary");
  const primaryScale = categorical.scale;
  const secondaryScale = secondarySeries.length
    ? alignedSecondaryScale(
        secondarySeries.flatMap((series) => series.values),
        primaryScale,
      )
    : undefined;
  const { layout } = chartLayoutFor(el, categorical, {
    secondaryScale,
  });
  const plot = layout.plot;
  /** @param {number} value @param {"primary" | "secondary"} axis */
  const yFor = (value, axis) => {
    const scale = axis === "secondary" ? secondaryScale : primaryScale;
    if (!scale) return plot.y + plot.h;
    return plot.y + plot.h - scaleFraction(value, scale.min, scale.max, (span) => span || 1) * plot.h;
  };
  const zeroY = yFor(0, "primary");
  // Percent-stacked bars are shares of the primary axis, so its ticks read as percentages.
  /** @param {number} tick */
  const primaryTickText = (tick) =>
    categorical.grouping === "percentStacked" ? percentText(tick) : formatChartValue(tick, primaryScale.tickDecimals);
  const grid = primaryScale.ticks
    .map((tick) => {
      const y = yFor(tick, "primary");
      const left = primaryTickText(tick);
      return `<line x1="${plot.x}" y1="${y}" x2="${plot.x + plot.w}" y2="${y}" stroke="${gridColor}" stroke-width="1"/><text x="${plot.x - 6}" y="${y + 3}" text-anchor="end" font-size="${CHART_TEXT_PX.tick}" fill="${ink}">${escapeHtmlText(left)}</text>`;
    })
    .join("");
  const secondaryTicks =
    secondaryScale?.ticks
      .map((tick) => {
        const y = yFor(tick, "secondary");
        const right = formatChartValue(tick, secondaryScale.tickDecimals);
        return `<text data-chart-secondary-tick="" x="${plot.x + plot.w + 6}" y="${y + 3}" text-anchor="start" font-size="${CHART_TEXT_PX.tick}" fill="${ink}">${escapeHtmlText(right)}</text>`;
      })
      .join("") ?? "";
  const categories = categorical.categories;
  const xStep = categories.length ? plot.w / categories.length : plot.w;
  const barSeries = categorical.series.filter((series) => series.kind === "bar");
  // Stacked grouping stacks the primary-axis bars into one column per category, as the exported chart does. Bars on the secondary axis keep their side-by-side placement.
  const stacked = categorical.grouping !== "clustered";
  const stackedGrouping = categorical.grouping === "percentStacked" ? "percentStacked" : "stacked";
  const stackedSeries = stacked ? barSeries.filter((series) => series.axis !== "secondary") : [];
  const stackedColors = stackedSeries.map((series) => swatch(categorical.series.indexOf(series)));
  const sideBySide = barSeries.filter((series) => !stackedSeries.includes(series));
  const barWidth = Math.max(4, Math.min(34, (xStep * 0.62) / Math.max(1, barSeries.length)));
  // A stacked column takes the footprint of the clustered group it replaces, so the width holds.
  const stackedBars = stacked
    ? stackedSegmentsSvg({
        horizontal: false,
        grouping: stackedGrouping,
        count: categories.length,
        bars: stackedSeries,
        along: (value) => yFor(value, "primary"),
        slot: (category) => ({ start: plot.x + xStep * category, size: xStep }),
        thickness: barWidth * barSeries.length,
        // Segment labels join the shared overlap check below.
        showLabels: false,
        dataLabelPx: CHART_TEXT_PX.dataLabel,
        ink,
        valueText: (value) => formatChartValue(value),
        paint: (index) => stackedColors[index] ?? "",
      })
    : "";
  const labelSize = CHART_TEXT_PX.dataLabel;
  /** @type {ValueLabel[]} */
  const valueLabels =
    stacked && showLabels
      ? stackedValueLabels(
          stackedSeries,
          categories.length,
          stackedGrouping === "percentStacked",
          (value) => yFor(value, "primary"),
          (category) => plot.x + xStep * (category + 0.5),
          (value) => formatChartValue(value),
        )
      : [];
  /** @type {import("./chart-paint-doughnut.js").Box[]} */
  const markers = [];
  const bars = sideBySide
    .map((series, seriesIndex) =>
      series.values
        .map((value, rowIndex) => {
          const groupWidth = barWidth * sideBySide.length;
          const x = plot.x + xStep * (rowIndex + 0.5) - groupWidth / 2 + seriesIndex * barWidth;
          const axisScale = series.axis === "secondary" ? secondaryScale : primaryScale;
          const baseY = axisScale ? yFor(Math.max(axisScale.min, 0), series.axis) : zeroY;
          const y = yFor(value, series.axis);
          const top = Math.min(y, baseY);
          const height = Math.max(1, Math.abs(baseY - y));
          const color = swatch(categorical.series.indexOf(series));
          if (showLabels && value !== 0) {
            const outside = value >= 0 ? top - 4 : top + height + labelSize + 2;
            const step = value >= 0 ? -(labelSize + 2) : labelSize + 2;
            valueLabels.push({
              x: x + barWidth / 2,
              baselines: [outside, outside + step, outside + step * 2],
              text: formatChartValue(value),
              priority: 3,
            });
          }
          return `<rect x="${x}" y="${top}" width="${Math.max(1, barWidth - 2)}" height="${height}" fill="${color}"/>`;
        })
        .join(""),
    )
    .join("");
  const lines = categorical.series
    .filter((series) => series.kind === "line" || series.kind === "area")
    .map((series) => {
      const color = swatch(categorical.series.indexOf(series));
      const points = series.values.map((value, index) => ({
        x: plot.x + xStep * (index + 0.5),
        y: yFor(value, series.axis),
        value,
      }));
      const pointList = points.map((point) => `${point.x},${point.y}`).join(" ");
      const first = points[0];
      const last = points.at(-1);
      const area =
        series.kind === "area" && first && last
          ? `<polygon points="${pointList} ${last.x},${zeroY} ${first.x},${zeroY}" ${areaFillAttributes(color, "33")}/>`
          : "";
      for (const point of points) {
        markers.push({ left: point.x - 3, right: point.x + 3, top: point.y - 3, bottom: point.y + 3 });
        if (!showLabels) continue;
        const above = point.y - 7;
        const below = point.y + labelSize + 5;
        const nudge = labelSize + 2;
        valueLabels.push({
          x: point.x,
          baselines: [above, below, above - nudge, below + nudge, above - nudge * 2, below + nudge * 2],
          text: formatChartValue(point.value),
          priority: 2,
        });
      }
      const dots = points.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="3" fill="${color}"/>`).join("");
      return `${area}<polyline points="${pointList}" fill="none" stroke="${color}" stroke-width="3"/>${dots}`;
    })
    .join("");
  const categoryLabels = categories
    .map((category, index) => {
      const y = layout.categoryBand ? layout.categoryBand.y + CHART_TEXT_PX.category : plot.y + plot.h + 14;
      return `<text x="${plot.x + xStep * (index + 0.5)}" y="${y}" text-anchor="middle" font-size="${CHART_TEXT_PX.category}" fill="${ink}">${escapeHtmlText(category)}</text>`;
    })
    .join("");
  const legend = legendSvg(layout, swatch, ink);
  const axisTitles = axisTitlesSvg(layout, el.chartAxis || {}, ink, true);
  return chartSvgShell(
    w,
    h,
    `${titleSvg}${grid}${secondaryTicks}${stackedBars}${bars}${lines}${placeValueLabelsSvg(valueLabels, plot, markers, chartLabelPaint(ink, el.chartBackgroundCss))}${categoryLabels}${legend}${axisTitles}`,
  );
}

/** @param {SpecialChartInput} input */
export function paintRadarChartSvg(input) {
  const { CHART_TEXT_PX, formatChartValue } = chartRuntime();
  const { categorical, layout } = input;
  const body = paintRadarSvg({
    plot: layout.plot,
    categories: categorical.categories,
    series: categorical.series.map((series, index) => ({
      name: series.name,
      values: series.values,
      paint: input.swatch(index),
    })),
    scale: categorical.scale,
    ink: input.ink,
    gridColor: input.gridColor,
    showLabels: input.showLabels,
    fonts: CHART_TEXT_PX,
    formatTick: (tick) => formatChartValue(tick, categorical.scale.tickDecimals),
    valueText: input.valueText,
  });
  return chartSvgShell(input.w, input.h, input.titleSvg + body + input.legend);
}

/** @param {SpecialChartInput} input */
export function paintDoughnutChartSvg(input) {
  const { CHART_TEXT_PX } = chartRuntime();
  const { categorical, layout } = input;
  const body = paintDoughnutSvg({
    plot: layout.plot,
    categories: categorical.categories,
    values: categorical.series[0]?.values ?? [],
    paints: categorical.categories.map((_, index) => input.swatch(index)),
    ink: input.ink,
    showLabels: input.showLabels,
    fonts: CHART_TEXT_PX,
  });
  return chartSvgShell(input.w, input.h, input.titleSvg + body + input.legend);
}

/**
 *  The plot a horizontal bar chart draws into, to the right of its category names, reserving half of the widest tick label on the right edge so the max tick never clips.
 * @param {{x: number, y: number, w: number, h: number}} plot @param {string[]} categories
 * @param {number} chartW @param {string[]} tickTexts
 */
function horizontalBarPlot(plot, categories, chartW, tickTexts) {
  const { CHART_TEXT_PX, measureChartText } = chartRuntime();
  const labelWidth = categories.reduce(
    (best, label) => Math.max(best, measureChartText(String(label), CHART_TEXT_PX.category)),
    0,
  );
  const maxTickHalf =
    tickTexts.reduce((best, label) => Math.max(best, measureChartText(label, CHART_TEXT_PX.tick)), 0) / 2 + 3;
  const rightMargin = Math.max(0, maxTickHalf - (chartW - (plot.x + plot.w)));
  const x = plot.x + labelWidth + 8;
  return { x, y: plot.y, w: Math.max(1, plot.x + plot.w - x - rightMargin), h: plot.h };
}

/** @param {SpecialChartInput} input */
export function paintStackedChartSvg(input) {
  const { CHART_TEXT_PX, formatChartValue, percentText } = chartRuntime();
  const { categorical, layout } = input;
  const percent = categorical.grouping === "percentStacked";
  const scale = categorical.scale;
  const single = categorical.series.length === 1;
  /** @type {(tick: number) => string} */
  const formatTick = percent ? percentText : (tick) => formatChartValue(tick, scale.tickDecimals);
  const body = paintStackedBarsSvg({
    plot:
      categorical.orientation === "horizontal"
        ? horizontalBarPlot(layout.plot, categorical.categories, input.w, scale.ticks.map(formatTick))
        : layout.plot,
    orientation: categorical.orientation,
    grouping: percent ? "percentStacked" : "stacked",
    categories: categorical.categories,
    series: categorical.series.map((series) => ({
      name: series.name,
      values: series.values,
      kind: series.kind,
    })),
    scale,
    focusRow: input.focusRow,
    showLabels: input.showLabels,
    ink: input.ink,
    gridColor: input.gridColor,
    fonts: CHART_TEXT_PX,
    formatTick,
    valueText: input.valueText,
    categoryY: input.catBandY,
    // A one-series bar chart colours each category, as the clustered painter does.
    paint: (seriesIndex, categoryIndex) => (single ? input.swatch(categoryIndex) : input.swatch(seriesIndex)),
  });
  return chartSvgShell(input.w, input.h, input.titleSvg + body + input.legend + input.axisTitles);
}
