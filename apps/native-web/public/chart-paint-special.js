import {
  axisLinesSvg,
  axisTitlesSvg,
  categorySvg,
  chartAppearance,
  chartGridSvg,
  chartLabelsSvg,
  chartLayoutFor,
  chartRuntime,
  chartSemanticInput,
  chartSvgShell,
  legendSvg,
  multiLevelAxisSvg,
  presentPointRuns,
  scaleFraction,
  seriesLinesSvg,
} from "./chart-paint-layout.js";
import { chartLabelPaint, haloStyle, paintDoughnutSvg } from "./chart-paint-doughnut.js";
import { paintRadarSvg } from "./chart-paint-radar.js";
import { paintStackedBarsSvg, stackedSegmentsSvg } from "./chart-paint-stacked.js";
import { escapeHtmlText } from "./rich-text-editor.js";

/** @import { SpecialChartInput, ChartFills } from "../types/app/chart-paint.js" */
/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */
/** @typedef {import("@open-slidestudio/pptd-v2").CategoricalChartModel} CategoricalChartModel */

/** @param {number} value @param {boolean} [signed] */
function chartNumber(value, signed = false) {
  return chartRuntime().formatChartValue(value, undefined, { signed });
}

/** @param {RenderElement} el @param {number} w @param {number} h @param {string} titleSvg @param {string} axisSvg @param {string} ink @param {string} gridColor */
export function paintWaterfallSvg(el, w, h, titleSvg, axisSvg, ink, gridColor) {
  const { waterfallChartModel, formatChartValue } = chartRuntime();
  const appearance = chartAppearance(el);
  const { fonts } = appearance;
  const model = waterfallChartModel(chartSemanticInput(el));
  const { layout } = chartLayoutFor(el, null, {
    scale: model.scale,
    categories: model.bars.map((bar) => bar.label),
  });
  const plot = layout.plot;
  /** @param {number} value */
  const yFor = (value) => plot.y + scaleFraction(-value, -model.scale.max, -model.scale.min) * plot.h;
  const group = plot.w / Math.max(1, model.bars.length);
  const barW = group / (1 + (el.gapWidth ?? el.templateChartStyle?.barGapWidth ?? 50) / 100);
  const grid = chartGridSvg({ appearance, plot, fonts, ink, gridColor }, model.scale.ticks, yFor, (tick) =>
    formatChartValue(tick, model.scale.tickDecimals),
  );
  const palette = Array.isArray(el.chartColors) ? el.chartColors.map(escapeHtmlText) : [];
  const increaseColor = palette[0] || "#10B981";
  const decreaseColor = palette[1] || "#EF4444";
  const subtotalColor = palette[2] || "#F59E0B";
  const totalColor = palette[3] || palette[2] || "#2563EB";
  const bars = model.bars
    .map((bar, index) => {
      const centerX = plot.x + group * (index + 0.5);
      const x = centerX - barW / 2;
      const yTop = Math.max(plot.y, yFor(Math.max(bar.start, bar.end)));
      const yBottom = Math.min(plot.y + plot.h, yFor(Math.min(bar.start, bar.end)));
      const height = Math.max(2, yBottom - yTop);
      const color =
        bar.kind === "increase"
          ? increaseColor
          : bar.kind === "decrease"
            ? decreaseColor
            : bar.kind === "subtotal"
              ? subtotalColor
              : totalColor;
      const value = chartNumber(bar.value, bar.kind === "increase" || bar.kind === "decrease");
      const labelY = Math.max(plot.y + 11, yTop - 4);
      const categoryY = layout.categoryBand ? layout.categoryBand.y + fonts.category : plot.y + plot.h + 14;
      const next = model.bars[index + 1];
      const connector = next
        ? `<line x1="${x + barW}" y1="${yFor(next.kind === "total" ? bar.end : next.start)}" x2="${plot.x + group * (index + 1.5) - barW / 2}" y2="${yFor(next.kind === "total" ? bar.end : next.start)}" stroke="#9CA3AF" stroke-width="1" stroke-dasharray="3 3"/>`
        : "";
      return `${connector}<rect x="${x}" y="${yTop}" width="${barW}" height="${height}" rx="1" fill="${color}"/><text x="${centerX}" y="${labelY}" text-anchor="middle" font-size="${fonts.dataLabel}"${appearance.labelWeight} fill="${ink}">${escapeHtmlText(value)}</text><text x="${centerX}" y="${categoryY}" text-anchor="middle" font-size="${fonts.category}" fill="${ink}">${escapeHtmlText(bar.label)}</text>`;
    })
    .join("");
  return chartSvgShell(w, h, `${titleSvg}${grid}${bars}${axisSvg}`, el);
}

/** @param {RenderElement} el @param {number} w @param {number} h @param {string} titleSvg @param {string} ink @param {string} gridColor */
export function paintScatterSvg(el, w, h, titleSvg, ink, gridColor) {
  const { scatterChartModel, placeScatterLabels, formatChartValue } = chartRuntime();
  const appearance = chartAppearance(el);
  const { fonts } = appearance;
  const model = scatterChartModel(chartSemanticInput(el));
  const { layout } = chartLayoutFor(el, null, {
    scale: model.yScale,
    categories: [],
  });
  const plot = layout.plot;
  /** @param {number} value */
  const xFor = (value) => plot.x + scaleFraction(value, model.xMin, model.xMax) * plot.w;
  /** @param {number} value */
  const yFor = (value) => plot.y + scaleFraction(-value, -model.yMax, -model.yMin) * plot.h;
  const thresholdX = plot.x + plot.w * 0.7;
  const thresholdY = plot.y + plot.h * 0.3;
  const quadrants = `<rect x="${plot.x}" y="${plot.y}" width="${thresholdX - plot.x}" height="${thresholdY - plot.y}" fill="#FEF3C7" opacity="0.45"/><rect x="${thresholdX}" y="${plot.y}" width="${plot.x + plot.w - thresholdX}" height="${thresholdY - plot.y}" fill="#FEE2E2" opacity="0.7"/><rect x="${plot.x}" y="${thresholdY}" width="${thresholdX - plot.x}" height="${plot.y + plot.h - thresholdY}" fill="#ECFDF5" opacity="0.7"/><rect x="${thresholdX}" y="${thresholdY}" width="${plot.x + plot.w - thresholdX}" height="${plot.y + plot.h - thresholdY}" fill="#FEF3C7" opacity="0.45"/>`;
  const gridOptions = { appearance, plot, fonts, ink, gridColor };
  const grid =
    chartGridSvg({ ...gridOptions, bottom: plot.y + plot.h + 13 }, model.xScale.ticks, xFor, (tick) =>
      formatChartValue(tick, model.xScale.tickDecimals),
    ) +
    chartGridSvg({ ...gridOptions, inset: 7 }, model.yScale.ticks, yFor, (tick) =>
      formatChartValue(tick, model.yScale.tickDecimals),
    );
  const placements = placeScatterLabels(
    model.points.map((point) => ({
      label: point.label,
      x: xFor(point.x),
      y: yFor(point.y),
    })),
    { left: 2, top: 4, right: w - 2, bottom: h - 3 },
    fonts.scatterLabel,
  );
  const points = placements
    .map(
      ({ label, pointX, pointY, textX, baseline, anchor }) =>
        `<circle cx="${pointX}" cy="${pointY}" r="6" fill="#DC2626" stroke="#FFFFFF" stroke-width="2"/><text x="${textX}" y="${baseline}" text-anchor="${anchor}" font-size="${fonts.scatterLabel}" font-weight="600" fill="#0B1F3A" style="paint-order:stroke;stroke:#FFFFFF;stroke-width:3px;stroke-linejoin:round;">${escapeHtmlText(label)}</text>`,
    )
    .join("");
  const axes = `<text x="${plot.x + plot.w / 2}" y="${h - 3}" text-anchor="middle" font-size="${fonts.axisTitle}" fill="${ink}">${escapeHtmlText(el.chartAxis?.x || model.xName)}</text><text transform="translate(10 ${plot.y + plot.h / 2}) rotate(-90)" text-anchor="middle" font-size="${fonts.axisTitle}" fill="${ink}">${escapeHtmlText(el.chartAxis?.y || model.yName)}</text>`;
  return chartSvgShell(w, h, `${titleSvg}${quadrants}${grid}${points}${axes}`, el);
}

/**
 * @param {CategoricalChartModel} categorical
 * @param {CategoricalChartModel["series"]} sideBySide
 * @param {{ x: number, y: number, w: number, h: number }} plot
 * @param {number} xStep @param {number} barWidth @param {number} gap
 * @param {(value: number, axis: "primary" | "secondary") => number} yFor
 * @param {(index: number) => string} swatch @param {ChartFills} fills
 */
function comboSideBarsSvg(categorical, sideBySide, plot, xStep, barWidth, gap, yFor, swatch, fills) {
  return sideBySide
    .map((series, seriesIndex) =>
      series.values
        .map((value, rowIndex) => {
          if (series.missing?.[rowIndex]) return "";
          const stride = barWidth * (1 + gap);
          const groupWidth = barWidth + stride * (sideBySide.length - 1);
          const x = plot.x + xStep * (rowIndex + 0.5) - groupWidth / 2 + seriesIndex * stride;
          const baseY = yFor(0, series.axis);
          const y = yFor(value, series.axis);
          const top = Math.min(y, baseY);
          const height = Math.max(1, Math.abs(baseY - y));
          const color = series.pointColors?.[rowIndex]
            ? escapeHtmlText(series.pointColors[rowIndex])
            : swatch(categorical.series.indexOf(series));
          return `<rect x="${x}" y="${top}" width="${barWidth}" height="${height}" fill="${fills.bar(color)}"/>`;
        })
        .join(""),
    )
    .join("");
}

/**
 * @param {CategoricalChartModel} categorical
 * @param {{ x: number, y: number, w: number, h: number }} plot @param {number} xStep
 * @param {(value: number, axis: "primary" | "secondary") => number} yFor
 * @param {(index: number) => string} swatch @param {ChartFills} fills
 * @param {import("@open-slidestudio/pptd-v2").TemplateChartStyle | undefined} style
 */
function comboLinesSvg(categorical, plot, xStep, yFor, swatch, fills, style) {
  const { chartPointScale } = chartRuntime();
  const markerR =
    style?.markerSymbol === "none"
      ? 0
      : style?.markerSize !== undefined
        ? Math.max(1.5, Math.min(3, style.markerSize * 0.75))
        : 3;
  const lineOpts = style
    ? {
        width: style.lineWidthPt !== undefined ? Math.max(1.25, style.lineWidthPt * chartPointScale(style)) : 3,
        smooth: Boolean(style.lineSmooth),
      }
    : undefined;
  return categorical.series
    .filter((series) => series.kind === "line" || series.kind === "area")
    .map((series) => {
      const color = swatch(categorical.series.indexOf(series));
      const points = series.values.map((value, index) =>
        series.missing?.[index] ? null : { x: plot.x + xStep * (index + 0.5), y: yFor(value, series.axis), value },
      );
      const runs = presentPointRuns(points);
      const zeroY = yFor(0, series.axis);
      const area =
        series.kind === "area"
          ? runs
              .filter((run) => run.length >= 2)
              .map((run) => {
                const first = run[0];
                const last = run[run.length - 1];
                if (!first || !last) return "";
                return `<polygon points="${run.map((p) => `${p.x},${p.y}`).join(" ")} ${last.x},${zeroY} ${first.x},${zeroY}" ${fills.area(color, "33")}/>`;
              })
              .join("")
          : "";
      const dots =
        markerR > 0
          ? runs
              .flat()
              .map((point) => `<circle cx="${point.x}" cy="${point.y}" r="${markerR}" fill="${color}"/>`)
              .join("")
          : "";
      return `${area}${seriesLinesSvg(runs, color, series.lineStyle, lineOpts)}${dots}`;
    })
    .join("");
}

/**
 * @param {RenderElement} el @param {number} w @param {number} h @param {string} titleSvg
 * @param {CategoricalChartModel} categorical @param {(index: number) => string} swatch
 * @param {string} ink @param {string} gridColor @param {ChartFills} fills
 * @param {ReturnType<typeof chartLayoutFor>} frame
 */
export function paintComboChartSvg(el, w, h, titleSvg, categorical, swatch, ink, gridColor, fills, frame) {
  const { formatChartValueWithCode, percentText } = chartRuntime();
  const primaryScale = frame.scale ?? categorical.scale;
  const { layout, primaryAxisFormatCode, secondaryAxisFormatCode, secondaryScale, density } = frame;
  const appearance = chartAppearance(el, density);
  const { fonts, style } = appearance;
  const plot = layout.plot;
  /** @param {number} value @param {"primary" | "secondary"} axis */
  const yFor = (value, axis) => {
    const scale = axis === "secondary" ? secondaryScale : primaryScale;
    if (!scale) return plot.y + plot.h;
    const bounded = Math.max(scale.min, Math.min(scale.max, value));
    return plot.y + scaleFraction(-bounded, -scale.max, -scale.min) * plot.h;
  };
  /** @param {number} tick */
  const primaryTickText = (tick) =>
    categorical.grouping === "percentStacked"
      ? percentText(tick)
      : formatChartValueWithCode(tick, primaryAxisFormatCode, primaryScale.tickDecimals);
  const grid = chartGridSvg(
    {
      appearance,
      plot,
      fonts,
      ink,
      gridColor,
      secondary: secondaryScale
        ? (index) =>
            formatChartValueWithCode(
              secondaryScale.ticks[index] ?? secondaryScale.min,
              secondaryAxisFormatCode,
              secondaryScale.tickDecimals,
            )
        : undefined,
    },
    primaryScale.ticks,
    (tick) => yFor(tick, "primary"),
    primaryTickText,
  );
  const categories = categorical.categories;
  const xStep = categories.length ? plot.w / categories.length : plot.w;
  const barSeries = categorical.series.filter((series) => series.kind === "bar");
  const labelPaint = chartLabelPaint(ink, el.chartBackgroundCss);
  const valueHalo = el.templateChartStyle
    ? undefined
    : { ink: labelPaint.ink, style: haloStyle(labelPaint.halo), darkStyle: haloStyle("#0F172A") };
  const labelsSvg = chartLabelsSvg(frame.labelPlan, categorical, appearance, ink, valueHalo);
  const stacked = categorical.grouping !== "clustered";
  const stackedGrouping = categorical.grouping === "percentStacked" ? "percentStacked" : "stacked";
  const stackedSeries = stacked ? barSeries.filter((series) => series.axis !== "secondary") : [];
  const stackedColors = stackedSeries.map((series) => swatch(categorical.series.indexOf(series)));
  const sideBySide = barSeries.filter((series) => !stackedSeries.includes(series));
  const gap = -(style?.barOverlap ?? -8) / 100;
  const barWidth =
    xStep /
    (Math.max(1, sideBySide.length) + Math.max(0, sideBySide.length - 1) * gap + (style?.barGapWidth ?? 50) / 100);
  const stackedBars = stacked
    ? stackedSegmentsSvg({
        horizontal: false,
        grouping: stackedGrouping,
        count: categories.length,
        bars: stackedSeries,
        along: (value) => yFor(value, "primary"),
        slot: (category) => ({ start: plot.x + xStep * category, size: xStep }),
        thickness: barWidth,
        appearance,
        barPaint: fills.bar,
        showLabels: false,
        dataLabelPx: fonts.dataLabel,
        ink,
        valueText: (value) => formatChartValueWithCode(value, stackedSeries[0]?.formatCode),
        paint: (index) => stackedColors[index] ?? "",
      })
    : "";
  const bars = comboSideBarsSvg(categorical, sideBySide, plot, xStep, barWidth, gap, yFor, swatch, fills);
  const lines = comboLinesSvg(categorical, plot, xStep, yFor, swatch, fills, style);
  const categoryLabels =
    multiLevelAxisSvg(categorical, layout, ink, fonts.category) ||
    categories
      .map((category, index) => {
        const y = layout.categoryBand ? layout.categoryBand.y + fonts.category : plot.y + plot.h + 14;
        return categorySvg(
          category,
          plot.x + xStep * (index + 0.5),
          y,
          xStep,
          fonts.category,
          ink,
          layout.categoryBand?.h,
        );
      })
      .join("");
  const legend = legendSvg(
    layout,
    swatch,
    style?.legendTextColor ?? ink,
    fonts.legend,
    undefined,
    categorical.series.map((s) => ({ kind: s.kind, lineStyle: s.lineStyle })),
    style,
  );
  const axisTitles = axisTitlesSvg(layout, el.chartAxis || {}, ink, true, fonts.axisTitle);
  return chartSvgShell(
    w,
    h,
    `${titleSvg}${grid}${axisLinesSvg(appearance, plot, yFor(0, "primary"))}${stackedBars}${bars}${lines}${labelsSvg}${categoryLabels}${legend}${axisTitles}`,
    el,
  );
}

/** @param {SpecialChartInput} input */
export function paintRadarChartSvg(input) {
  const { formatChartValue } = chartRuntime();
  const { categorical, layout } = input;
  const body = paintRadarSvg({
    appearance: input.appearance,
    plot: layout.plot,
    categories: categorical.categories,
    series: categorical.series.map((series, index) => ({
      name: series.name,
      values: series.values,
      missing: series.missing,
      paint: input.swatch(index),
      formatCode: series.formatCode,
      labelColor: series.labelColor,
    })),
    scale: categorical.scale,
    ink: input.ink,
    gridColor: input.gridColor,
    showLabels: input.showLabels,
    fonts: input.appearance.fonts,
    formatTick: (tick) => formatChartValue(tick, categorical.scale.tickDecimals),
    valueText: input.valueText,
  });
  return chartSvgShell(input.w, input.h, input.titleSvg + body + input.legend, input.el);
}

/** @param {SpecialChartInput} input */
export function paintDoughnutChartSvg(input) {
  const { categorical, layout } = input;
  const body = paintDoughnutSvg({
    plot: layout.plot,
    categories: categorical.categories,
    values: categorical.series[0]?.values ?? [],
    paints: categorical.categories.map((_, index) => input.swatch(index)),
    ink: input.ink,
    showLabels: input.showLabels,
    fonts: input.appearance.fonts,
  });
  return chartSvgShell(input.w, input.h, input.titleSvg + body + input.legend, input.el);
}

/** @param {SpecialChartInput} input @param {string} labelsSvg */
export function paintStackedChartSvg(input, labelsSvg) {
  const { formatChartValueWithCode, horizontalBarPlot, percentText, widestChartText } = chartRuntime();
  const { categorical, layout } = input;
  const percent = categorical.grouping === "percentStacked";
  const scale = categorical.scale;
  const single = categorical.series.length === 1;
  /** @param {number} tick */
  const formatTick = (tick) =>
    percent ? percentText(tick) : formatChartValueWithCode(tick, input.primaryAxisFormatCode, scale.tickDecimals);
  const halfTick = widestChartText(scale.ticks.map(formatTick), input.appearance.fonts.tick) / 2 + 3;
  const rightMargin = input.appearance.showTicks
    ? Math.max(0, halfTick - (input.w - layout.plot.x - layout.plot.w))
    : 0;
  const body = paintStackedBarsSvg({
    appearance: input.appearance,
    barPaint: input.fills.bar,
    multiLevelLabels: multiLevelAxisSvg(categorical, layout, input.ink, input.appearance.fonts.category),
    plot:
      categorical.orientation === "horizontal"
        ? horizontalBarPlot(
            layout.plot,
            layout.categoryColumns ? [] : categorical.categories,
            input.appearance.fonts.category,
            rightMargin,
          )
        : layout.plot,
    orientation: categorical.orientation,
    grouping: percent ? "percentStacked" : "stacked",
    categories: categorical.categories,
    series: categorical.series,
    scale,
    focusRow: input.focusRow,
    showLabels: input.showLabels && categorical.orientation === "horizontal",
    ink: input.ink,
    gridColor: input.gridColor,
    fonts: input.appearance.fonts,
    formatTick,
    valueText: input.valueText,
    categoryY: input.catBandY,
    // A one-series bar chart colours each category, as the clustered painter does.
    paint: (seriesIndex, categoryIndex) => (single ? input.swatch(categoryIndex) : input.swatch(seriesIndex)),
  });
  return chartSvgShell(input.w, input.h, input.titleSvg + body + labelsSvg + input.legend + input.axisTitles, input.el);
}
