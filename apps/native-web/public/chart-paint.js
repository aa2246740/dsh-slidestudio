import {
  axisLinesSvg,
  axisTitlesSvg,
  canvasChartSwatch,
  categorySvg,
  chartAppearance,
  chartGridSvg,
  chartLabelsSvg,
  chartLayoutFor,
  chartRuntime,
  chartSemanticInput,
  chartSvgShell,
  fitTextWidth,
  legendSvg,
  multiLevelAxisSvg,
  presentPointRuns,
  scaleFraction,
  seriesLinesSvg,
} from "./chart-paint-layout.js";
import {
  paintComboChartSvg,
  paintDoughnutChartSvg,
  paintRadarChartSvg,
  paintScatterSvg,
  paintStackedChartSvg,
  paintWaterfallSvg,
} from "./chart-paint-special.js";
import { chartFillPlan, injectChartDefs } from "./chart-paint-gradient.js";
import { escapeHtmlText } from "./rich-text-editor.js";
/** @import { RenderElement } from "@open-slidestudio/canvas-session" */
/** @import { CategoricalChartModel, Theme } from "@open-slidestudio/pptd-v2" */
/** @import { SpecialChartInput, ChartFills } from "../types/app/chart-paint.js" */

export { canvasChartSwatch, configureChartRuntime } from "./chart-paint-layout.js";
/** @typedef {RenderElement & {chartFocusRow?: number}} ChartRenderElement */
/** @typedef {{elements: RenderElement[], backgroundCss: string, focusRow: number, neutralChrome?: boolean, chartChrome?: Theme["chartChrome"]}} ChartPaintContext */
/**
 * What the categorical painters below share: the special-chart input plus value-axis helpers and label plan markup.
 * @typedef {SpecialChartInput & {
 *  type: string,
 *  labelInk: string,
 *  yFor: (value: number) => number,
 *  zeroY: number,
 *  gridSvg: string,
 *  axisSvg: string,
 *  labelsSvg: string,
 *  multiLevelLabels: string,
 *  tickText: (tick: number) => string,
 * }} CategoricalPaint
 */

const FOCUS_STROKE = ` stroke="#2f86f0" stroke-width="2"`;

/**
 * The colour behind a chart, by the exporter's shared rule (`chartSurfaceColor` in pptd-v2): the chart's own background, else the topmost opaque plain panel covering it, else the page surface.
 * @param {ChartRenderElement} el @param {ChartPaintContext} context
 */
export function chartSurfaceOf(el, context) {
  const elements = context.elements;
  // The painter may be handed a copy of the element, so locate it by id.
  const index = elements.findIndex((candidate) => candidate === el || (el.id && candidate.id === el.id));
  return chartRuntime().chartSurfaceColor({
    bounds: el.bounds || [0, 0, 0, 0],
    below:
      index <= 0
        ? []
        : elements.slice(0, index).map((other) => ({
            bounds: other.bounds || [0, 0, 0, 0],
            plainRect: other.plainRect === true,
            hidden: other.hidden === true,
            solidCss: other.solidCss,
          })),
    chartCss: el.chartBackgroundCss,
    pageCss: context.backgroundCss,
  });
}

/**
 * The context a chart is painted with. Its surroundings (the element under it, the page background) and its chrome come from `page`.
 * @param {{elements?: RenderElement[], backgroundCss?: string, neutralChrome?: boolean, chartChrome?: Theme["chartChrome"]} | null | undefined} page
 * @param {number} focusRow
 * @returns {ChartPaintContext}
 */
export function chartContextOf(page, focusRow) {
  return {
    elements: Array.isArray(page?.elements) ? page.elements : [],
    backgroundCss: page?.backgroundCss || "",
    focusRow,
    neutralChrome: page?.neutralChrome === true,
    ...(page?.chartChrome ? { chartChrome: page.chartChrome } : {}),
  };
}

/**
 * @param {CategoricalChartModel} categorical @param {string} type
 */
function shouldUseComboPainter(categorical, type) {
  if (categorical.orientation === "horizontal") return false;
  const hasSecondary = categorical.series.some((series) => series.axis === "secondary");
  if (hasSecondary && !["pie", "doughnut", "radar"].includes(type)) return true;
  const kindCount = new Set(categorical.series.map((series) => series.kind)).size;
  return kindCount >= 2 && categorical.grouping === "clustered";
}

/** @param {ChartRenderElement} el @param {ChartPaintContext} context */
export function paintChartSvg(el, context) {
  // Gradient series need their defs inside this chart's own SVG; injecting once here covers every return path of the painter below.
  const fills = chartFillPlan(el.id, el.chartSeries, el.templateChartStyle);
  return injectChartDefs(paintChartMarkup(el, context, fills), fills.defs);
}

/** @param {ChartRenderElement} el */
function chartPaintPlan(el) {
  const rt = chartRuntime();
  const input = chartSemanticInput(el);
  const type = rt.chartKind(input);
  if (type === "waterfall" || type === "scatter") return { type, appearance: chartAppearance(el) };
  const categorical = rt.categoricalChartModel(input);
  const frame = chartLayoutFor(el, categorical);
  return { type, categorical, frame, appearance: chartAppearance(el, frame.density) };
}

/**
 * @param {ChartRenderElement} el
 * @param {ReturnType<typeof chartAppearance>} appearance
 * @param {import("@open-slidestudio/pptd-v2").ChartLayout["title"]} band
 * @param {string} ink
 */
function chartTitleSvg(el, appearance, band, ink) {
  const rt = chartRuntime();
  const w = el.bounds[2];
  const title = el.chartTitle?.trim() || "";
  if (!title) return "";
  const { fonts } = appearance;
  const fill = escapeHtmlText(appearance.titleColor ?? ink);
  const availW = Math.max(24, w - 8);
  const measured = rt.measureChartText(title, fonts.title);
  if (measured <= availW) {
    return `<text data-chart-title="" x="${w / 2}" y="${(band?.y ?? 4) + fonts.title}" text-anchor="middle" font-size="${fonts.title}"${appearance.titleWeight} fill="${fill}">${escapeHtmlText(title)}</text>`;
  }
  if (measured <= availW * 1.28) {
    const size = Math.max(9, Math.floor(fonts.title * (availW / measured) * 10) / 10);
    return `<text data-chart-title="" x="${w / 2}" y="${(band?.y ?? 4) + size}" text-anchor="middle" font-size="${size}"${appearance.titleWeight} fill="${fill}">${escapeHtmlText(title)}</text>`;
  }
  const size = Math.max(8.5, Math.min(fonts.title * 0.75, fonts.title * ((availW * 1.85) / measured)));
  const lines = rt.wrapParentLines(title, availW, size, 2);
  const y0 = (band?.y ?? 2) + size;
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${w / 2}" dy="${i ? size * 1.15 : 0}"${fitTextWidth(line, size, availW)}>${escapeHtmlText(line)}</tspan>`,
    )
    .join("");
  return `<text data-chart-title="" x="${w / 2}" y="${y0}" text-anchor="middle" font-size="${size}"${appearance.titleWeight} fill="${fill}">${tspans}</text>`;
}

/** Ink and grid colours for the surface behind the chart. @param {ChartRenderElement} el @param {ChartPaintContext} context @param {ReturnType<typeof chartAppearance>} appearance */
function chartInk(el, context, appearance) {
  const rt = chartRuntime();
  const darkSurface = rt.isDarkChartSurface(chartSurfaceOf(el, context));
  const chrome = rt.chartChrome(context);
  const style = appearance.style;
  const ink = style?.axisTextColor ?? (darkSurface ? chrome.ink.dark : chrome.ink.light);
  return {
    ink,
    labelInk: style?.dataLabelTextColor ?? ink,
    gridColor: chrome.gridVisible === false ? "none" : darkSurface ? chrome.grid.dark : chrome.grid.light,
  };
}

/** Axis titles at the chart edges, for painters without a reserved title band. @param {ChartRenderElement} el @param {string} ink @param {number} px */
function edgeAxisSvg(el, ink, px) {
  const [, , w, h] = el.bounds;
  const axis = el.chartAxis || {};
  const x = axis.x
    ? `<text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-size="${px}" fill="${ink}">${escapeHtmlText(axis.x)}</text>`
    : "";
  const y = axis.y
    ? `<text transform="translate(10 ${h / 2}) rotate(-90)" text-anchor="middle" font-size="${px}" fill="${ink}">${escapeHtmlText(axis.y)}</text>`
    : "";
  return x + y;
}

/**
 * @param {ChartRenderElement} el @param {ChartPaintContext} context @param {ChartFills} fills
 */
function paintChartMarkup(el, context, fills) {
  const { type, categorical, frame, appearance } = chartPaintPlan(el);
  const [, , w, h] = el.bounds;
  /** @param {number} i */
  const swatch = (i) => escapeHtmlText(fills.paintFor(i) ?? canvasChartSwatch(el, i));
  const { ink, labelInk, gridColor } = chartInk(el, context, appearance);
  const axisSvg = edgeAxisSvg(el, ink, appearance.fonts.axisTitle);
  const showLabels = el.chartLabels !== false;
  const titleSvg = chartTitleSvg(el, appearance, frame?.layout.title, ink);
  if (type === "waterfall") return paintWaterfallSvg(el, w, h, titleSvg, axisSvg, ink, gridColor);
  if (!categorical || !frame) return paintScatterSvg(el, w, h, titleSvg, ink, gridColor);
  if (shouldUseComboPainter(categorical, type)) {
    return paintComboChartSvg(el, w, h, titleSvg, categorical, swatch, ink, gridColor, fills, frame);
  }
  const input = categoricalPaint(el, categorical, frame, appearance, {
    type,
    fills,
    titleSvg,
    axisSvg,
    swatch,
    ink,
    labelInk,
    gridColor,
    showLabels,
    focusRow: el.chartFocusRow ?? context.focusRow,
  });
  return paintCategorical(input);
}

/** @param {CategoricalPaint} input */
function paintCategorical(input) {
  const { type, categorical } = input;
  if (type === "radar") return paintRadarChartSvg(input);
  if (type === "doughnut") return paintDoughnutChartSvg(input);
  if (categorical.grouping !== "clustered") return paintStackedChartSvg(input, input.labelsSvg);
  if (type === "pie") return paintPieSvg(input);
  if (type === "area" || type === "line") return paintLineAreaSvg(input);
  if (categorical.orientation === "horizontal") return paintHorizontalBarsSvg(input);
  return paintColumnBarsSvg(input);
}

/**
 * Collect shared categorical frame, grid, legend, and value formatters once per chart.
 * @param {ChartRenderElement} el @param {CategoricalChartModel} categorical
 * @param {ReturnType<typeof chartLayoutFor>} frame
 * @param {ReturnType<typeof chartAppearance>} appearance
 * @param {{type: string, fills: ChartFills, titleSvg: string, axisSvg: string, swatch: (index: number) => string, ink: string, labelInk: string, gridColor: string, showLabels: boolean, focusRow: number}} base
 * @returns {CategoricalPaint}
 */
function categoricalPaint(el, categorical, frame, appearance, base) {
  const rt = chartRuntime();
  const { fonts, style } = appearance;
  const { ink, gridColor, swatch, type } = base;
  const [, , w, h] = el.bounds;
  const scale = frame.scale ?? categorical.scale;
  const { layout, primaryAxisFormatCode } = frame;
  const plot = layout.plot;
  /** @param {number} v */
  const yFor = (v) => {
    const clamped = Math.min(scale.max, Math.max(scale.min, v));
    return plot.y + scaleFraction(-clamped, -scale.max, -scale.min) * plot.h;
  };
  const zeroY = yFor(Math.max(scale.min, Math.min(0, scale.max)));
  const catBandY = layout.categoryBand ? layout.categoryBand.y + fonts.category : plot.y + plot.h + 13;
  const valueDecimals = rt.seriesDecimals(categorical.series.flatMap((s) => s.values));
  /** @param {number} v @param {string} [formatCode] */
  const valueText = (v, formatCode) =>
    formatCode
      ? rt.formatChartValueWithCode(v, formatCode, valueDecimals || undefined)
      : rt.formatChartValue(v, valueDecimals || undefined);
  /** @param {number} tick */
  const tickText = (tick) => rt.formatChartValueWithCode(tick, primaryAxisFormatCode, scale.tickDecimals);
  const gridSvg =
    type === "pie" ? "" : chartGridSvg({ appearance, plot, fonts, ink, gridColor }, scale.ticks, yFor, tickText);
  const isSliced = type === "pie" || type === "doughnut";
  const legendSeries = isSliced
    ? undefined
    : categorical.series.map((s) => ({ kind: type === "radar" ? "radar" : s.kind, lineStyle: s.lineStyle }));
  const legend = legendSvg(
    layout,
    swatch,
    style?.legendTextColor ?? ink,
    fonts.legend,
    isSliced ? categorical.categories : categorical.series.map((s) => s.name),
    legendSeries,
    style,
  );
  const axisTitles = axisTitlesSvg(layout, el.chartAxis || {}, ink, false, fonts.axisTitle);
  return {
    ...base,
    appearance,
    w,
    h,
    layout,
    categorical: { ...categorical, scale },
    legend,
    axisTitles,
    catBandY,
    primaryAxisFormatCode,
    valueText,
    yFor,
    zeroY,
    gridSvg,
    labelsSvg: chartLabelsSvg(frame.labelPlan, categorical, appearance, ink),
    multiLevelLabels: multiLevelAxisSvg(categorical, layout, ink, fonts.category),
    tickText,
  };
}

/** @param {CategoricalPaint} input */
function paintPieSvg(input) {
  const { layout, categorical, appearance, swatch, ink, showLabels } = input;
  const vals = categorical.series[0]?.values || [];
  const sum = vals.reduce((a, b) => a + b, 0);
  if (sum <= 0) return chartSvgShell(input.w, input.h, `${input.titleSvg}${input.legend}${input.axisSvg}`);
  const cx = layout.plot.x + layout.plot.w / 2;
  const cy = layout.plot.y + layout.plot.h / 2;
  const r = Math.min(layout.plot.w, layout.plot.h) / 2;
  let a0 = -Math.PI / 2;
  /** @type {string[]} */
  const parts = [];
  vals.forEach((v, i) => {
    if (v <= 0) return;
    const a1 = a0 + (v / sum) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M ${cx} ${cy} L ${cx + Math.cos(a0) * r} ${cy + Math.sin(a0) * r} A ${r} ${r} 0 ${large} 1 ${cx + Math.cos(a1) * r} ${cy + Math.sin(a1) * r} Z`;
    parts.push(`<path d="${d}" fill="${swatch(i)}"></path>`);
    if (showLabels) {
      const mid = (a0 + a1) / 2;
      const pct = Math.round((v / sum) * 100);
      const name = categorical.categories[i] ?? "";
      parts.push(
        `<text x="${cx + Math.cos(mid) * r * 0.55}" y="${cy + Math.sin(mid) * r * 0.55}" text-anchor="middle" font-size="${appearance.fonts.dataLabel}"${appearance.labelWeight} fill="${ink}">${escapeHtmlText(name)} ${pct}%</text>`,
      );
    }
    a0 = a1;
  });
  return chartSvgShell(input.w, input.h, `${input.titleSvg}${parts.join("")}${input.legend}${input.axisSvg}`);
}

/** @param {CategoricalPaint} input */
function paintLineAreaSvg(input) {
  const { chartPointScale } = chartRuntime();
  const { layout, categorical, appearance, fills, swatch, ink, yFor, zeroY } = input;
  const { fonts, style } = appearance;
  const plot = layout.plot;
  const categories = categorical.categories;
  const xStep = plot.w / Math.max(1, categories.length);
  const markerRadius = 3;
  /** @param {number} i */
  const center = (i) => plot.x + xStep * i + xStep / 2;
  const lineOpts = style
    ? {
        width: style.lineWidthPt !== undefined ? Math.max(1.25, style.lineWidthPt * chartPointScale(style)) : 3,
        smooth: Boolean(style.lineSmooth),
      }
    : undefined;
  const paths = categorical.series
    .map((series, s) => {
      const color = swatch(s);
      const pts = series.values.map((v, i) => (series.missing?.[i] ? null : { x: center(i), y: yFor(v) }));
      const runs = presentPointRuns(pts);
      if (input.type === "area") {
        return runs
          .filter((run) => run.length >= 2)
          .map((run) => {
            const first = run[0];
            const last = run[run.length - 1];
            if (!first || !last) return "";
            const coords = run.map((p) => `${p.x},${p.y}`).join(" ");
            return `<polygon ${fills.area(color, "55")} stroke="${color}" stroke-width="2" points="${coords} ${last.x},${zeroY} ${first.x},${zeroY}"></polygon>`;
          })
          .join("");
      }
      const dots = runs
        .flat()
        .map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${markerRadius}" fill="${color}"/>`)
        .join("");
      return `${seriesLinesSvg(runs, color, series.lineStyle, lineOpts)}${dots}`;
    })
    .join("");
  const catLabs =
    input.multiLevelLabels ||
    categories
      .map((category, i) =>
        categorySvg(category, center(i), input.catBandY, xStep, fonts.category, ink, layout.categoryBand?.h),
      )
      .join("");
  return chartSvgShell(
    input.w,
    input.h,
    `${input.titleSvg}${input.gridSvg}${axisLinesSvg(appearance, plot, zeroY)}${paths}${input.labelsSvg}${catLabs}${input.legend}${input.axisTitles}`,
  );
}

/** @param {CategoricalPaint} input */
function paintHorizontalBarsSvg(input) {
  const { horizontalBarPlot, widestChartText } = chartRuntime();
  const {
    layout,
    categorical,
    appearance,
    fills,
    swatch,
    ink,
    labelInk,
    gridColor,
    showLabels,
    focusRow,
    valueText,
    tickText,
  } = input;
  const { fonts, style, labelWeight } = appearance;
  const { categories, series: chartSeries, scale } = categorical;
  const plot = layout.plot;
  const seriesCount = Math.max(1, chartSeries.length);
  const maxTickHalf = widestChartText(scale.ticks.map(tickText), fonts.tick) / 2 + 3;
  const rightMargin = appearance.showTicks ? Math.max(0, maxTickHalf - (input.w - (plot.x + plot.w))) : 0;
  const hPlot = horizontalBarPlot(plot, layout.categoryColumns ? [] : categories, fonts.category, rightMargin);
  /** @param {number} v */
  const xFor = (v) =>
    hPlot.x + scaleFraction(Math.min(scale.max, Math.max(scale.min, v)), scale.min, scale.max) * hPlot.w;
  const zeroX = xFor(Math.max(scale.min, Math.min(0, scale.max)));
  const grid = chartGridSvg(
    { appearance, plot: hPlot, fonts, ink, gridColor, bottom: input.catBandY },
    scale.ticks,
    xFor,
    tickText,
  );
  const styled = style?.barGapWidth !== undefined;
  const groupGap = input.multiLevelLabels || styled ? 0 : 7;
  const groupH = categories.length
    ? (hPlot.h - groupGap * Math.max(0, categories.length - 1)) / categories.length
    : hPlot.h;
  const barGap = styled ? 0 : 2;
  const barH = styled
    ? groupH / (seriesCount + style.barGapWidth / 100)
    : Math.max(3, (groupH - barGap * (seriesCount - 1)) / seriesCount);
  /** @param {number} rowIndex @param {number} groupY */
  const rowBars = (rowIndex, groupY) =>
    chartSeries
      .map((series, seriesIndex) => {
        if (series.missing?.[rowIndex]) return "";
        const value = series.values[rowIndex] || 0;
        const x0 = Math.min(xFor(value), zeroX);
        const x1 = Math.max(xFor(value), zeroX);
        const y = groupY + (styled ? (groupH - seriesCount * barH) / 2 : 0) + seriesIndex * (barH + barGap);
        const pointColor = series.pointColors?.[rowIndex];
        const fill = pointColor
          ? escapeHtmlText(pointColor)
          : seriesCount === 1
            ? swatch(rowIndex)
            : swatch(seriesIndex);
        const highlight = focusRow === rowIndex ? FOCUS_STROKE : "";
        const labelText =
          showLabels && (value !== 0 || style || series.formatCode) ? valueText(value, series.formatCode) : "";
        const valueLabel = labelText
          ? `<text x="${value >= 0 ? x1 + 4 : x0 - 4}" y="${y + barH / 2 + 3}" text-anchor="${value >= 0 ? "start" : "end"}" font-size="${fonts.dataLabel}"${labelWeight} fill="${escapeHtmlText(series.labelColor || labelInk)}">${escapeHtmlText(labelText)}</text>`
          : "";
        return `<rect x="${x0}" y="${y}" width="${Math.max(1, x1 - x0)}" height="${barH}" fill="${fills.bar(fill)}"${highlight}></rect>${valueLabel}`;
      })
      .join("");
  const bars = categories
    .map((category, rowIndex) => {
      const groupY = hPlot.y + rowIndex * (groupH + groupGap);
      const categoryLabel = input.multiLevelLabels
        ? ""
        : `<text x="${hPlot.x - 7}" y="${groupY + groupH / 2 + 3}" text-anchor="end" font-size="${fonts.category}" fill="${ink}">${escapeHtmlText(category)}</text>`;
      return categoryLabel + rowBars(rowIndex, groupY);
    })
    .join("");
  return chartSvgShell(
    input.w,
    input.h,
    `${input.titleSvg}${grid}${axisLinesSvg(appearance, hPlot, zeroX, true)}${bars}${input.multiLevelLabels}${input.legend}${input.axisTitles}`,
  );
}

/** @param {CategoricalPaint} input */
function paintColumnBarsSvg(input) {
  const { layout, categorical, appearance, fills, swatch, ink, focusRow, yFor, zeroY } = input;
  const { fonts, style } = appearance;
  const { categories, series: chartSeries } = categorical;
  const plot = layout.plot;
  const seriesCount = Math.max(1, chartSeries.length);
  const slotW = categories.length ? plot.w / categories.length : plot.w;
  const overlapGapRatio = style?.barOverlap === undefined ? 0.08 : -style.barOverlap / 100;
  const gapWidthRatio = (style?.barGapWidth ?? 50) / 100;
  const slotUnits = seriesCount + Math.max(0, seriesCount - 1) * overlapGapRatio + gapWidthRatio;
  const bw = style?.barGapWidth === undefined ? Math.max(3, slotW / slotUnits) : slotW / slotUnits;
  const barGap = bw * overlapGapRatio;
  const clusterW = seriesCount * bw + Math.max(0, seriesCount - 1) * barGap;
  /** @param {number} i @param {number} s @param {number} gx */
  const bar = (i, s, gx) => {
    const series = chartSeries[s];
    if (series?.missing?.[i]) return "";
    const v = series?.values[i] || 0;
    const y = yFor(v);
    const top = Math.min(y, zeroY);
    const height = Math.max(1, Math.abs(zeroY - y));
    const x = gx + s * (bw + barGap);
    const fill = series?.pointColors?.[i]
      ? escapeHtmlText(series.pointColors[i])
      : seriesCount === 1
        ? swatch(i)
        : swatch(s);
    const hl = focusRow === i ? FOCUS_STROKE : "";
    return `<rect x="${x}" y="${top}" width="${bw}" height="${height}" fill="${fills.bar(fill)}"${hl}></rect>`;
  };
  const bars = categories
    .map((category, i) => {
      const gx = plot.x + i * slotW + (slotW - clusterW) / 2;
      const cx = plot.x + (i + 0.5) * slotW;
      const parts = Array.from({ length: seriesCount }, (_, s) => bar(i, s, gx));
      const xLab = input.multiLevelLabels
        ? ""
        : categorySvg(category, cx, input.catBandY, slotW, fonts.category, ink, layout.categoryBand?.h);
      return parts.join("") + xLab;
    })
    .join("");
  return chartSvgShell(
    input.w,
    input.h,
    `${input.titleSvg}${input.gridSvg}${axisLinesSvg(appearance, plot, zeroY)}${bars}${input.labelsSvg}${input.multiLevelLabels}${input.legend}${input.axisTitles}`,
  );
}
