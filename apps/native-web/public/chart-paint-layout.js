import { escapeHtmlText } from "./rich-text-editor.js";

/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */
/** @typedef {import("@open-slidestudio/pptd-v2").CategoricalChartModel} CategoricalChartModel */
/** @typedef {import("@open-slidestudio/pptd-v2").ChartLayout} ChartLayout */
/** @import { Box, ChartRuntime, ChartStyle, GridOptions, LayoutOptions, MultiLevelCtx, ValueHalo } from "../types/app/chart-paint.js" */

/** @type {ChartRuntime | null} */
let runtime = null;

/** @param {number} span */
const flooredSpan = (span) => Math.max(1e-9, span);

/** @param {number} value @param {number} min @param {number} max @param {(span: number) => number} [divisor] */
export function scaleFraction(value, min, max, divisor = flooredSpan) {
  let span = max - min;
  let offset = value - min;
  if (!Number.isFinite(span) || !Number.isFinite(offset)) {
    span = max / 2 - min / 2;
    offset = value / 2 - min / 2;
  }
  const fraction = offset / divisor(span);
  return Number.isFinite(fraction) ? fraction : 0;
}

/** @param {ChartRuntime} next */
export function configureChartRuntime(next) {
  runtime = next;
}

/** @returns {ChartRuntime} */
export function chartRuntime() {
  if (!runtime) throw new Error("Chart runtime is not configured; call configureChartRuntime first");
  return runtime;
}

/** @param {boolean | undefined} bold */
function weight(bold) {
  return bold === undefined ? "" : ` font-weight="${bold ? 700 : 400}"`;
}

/** @param {RenderElement} el @param {ReturnType<ChartRuntime["chartFrame"]>["density"]} [density] */
export function chartAppearance(el, density) {
  const style = density
    ? {
        ...el.templateChartStyle,
        barGapWidth: density.barGapWidth ?? el.gapWidth ?? el.templateChartStyle?.barGapWidth ?? 50,
        barOverlap: density.barOverlap,
        dataLabelFontPt: density.dataLabelFontPt,
      }
    : el.templateChartStyle;
  return {
    style,
    ...chartRuntime().chartMetrics(style, el.chartLabels),
    titleWeight: weight(style?.titleBold ?? (style?.nativeChartTitle ? true : undefined)),
    titleColor: el.chartTitleColor ?? style?.titleTextColor,
    labelWeight: weight(style?.dataLabelBold),
  };
}

/** @typedef {ReturnType<typeof chartAppearance>} Appearance */

/** @param {Partial<Appearance> | undefined} appearance @param {ChartLayout["plot"]} plot
 * @param {number} baseline @param {boolean} [horizontal] */
export function axisLinesSvg(appearance, plot, baseline, horizontal = false) {
  const style = appearance?.style;
  if (!style) return "";
  const { x, y, w, h } = plot;
  const color = escapeHtmlText(style.categoryAxisLineColor ?? "#808080");
  const width =
    style.categoryAxisLineWidthPt === undefined
      ? 1
      : style.categoryAxisLineWidthPt * chartRuntime().chartPointScale(style);
  const category = horizontal
    ? `x1="${baseline}" x2="${baseline}" y1="${y}" y2="${y + h}"`
    : `x1="${x}" x2="${x + w}" y1="${baseline}" y2="${baseline}"`;
  const value = horizontal
    ? `x1="${x}" x2="${x + w}" y1="${y + h}" y2="${y + h}"`
    : `x1="${x}" x2="${x}" y1="${y}" y2="${y + h}"`;
  return (
    (style.categoryAxisLineColor || style.categoryAxisLineWidthPt
      ? `<line data-category-axis="" ${category} stroke="${color}" stroke-width="${width}"/>`
      : "") +
    (style.hideValueAxisLine === false
      ? `<line data-value-axis="" ${value} stroke="${color}" stroke-width="${width}"/>`
      : "")
  );
}

/** @param {RenderElement} el @param {number} i */
export function canvasChartSwatch(el, i) {
  const declaredSeriesCount = Array.isArray(el.chartSeries) ? el.chartSeries.length : 0;
  const dataSeriesCount = Math.max(0, (el.chartData?.cols?.length || 0) - 1);
  const seriesCount = Math.max(declaredSeriesCount, dataSeriesCount);
  // A strict one-series fade follows the series colour unless a point is explicitly coloured.
  if (
    el.templateChartStyle?.barFillMode === "vertical-fade" &&
    seriesCount === 1 &&
    el.chartSeries?.[0]?.type === "bar" &&
    !el.chartColors?.[i]
  ) {
    i = 0;
  }
  return chartRuntime().chartSwatch(
    {
      colors: el.chartColors,
      // Explicit colors return before reading series; retain that short-circuit.
      get series() {
        if (!el.chartSeries) throw new TypeError("Chart series are missing");
        return el.chartSeries;
      },
    },
    i,
    seriesCount,
  );
}

/** @param {RenderElement} el @returns {Parameters<ChartRuntime["chartKind"]>[0]} */
export function chartSemanticInput(el) {
  return {
    data: el.chartData || { cols: [], rows: [] },
    series: Array.isArray(el.chartSeries) && el.chartSeries.length ? el.chartSeries : [{ type: el.chartType || "bar" }],
    // The render model carries the bar grouping; without it stacked bars read as clustered.
    grouping: el.chartGrouping,
    labels: el.chartLabels,
    axis: el.chartAxis,
  };
}

/** @param {RenderElement} el @param {CategoricalChartModel | null} categorical @param {LayoutOptions} [opts] */
export function chartLayoutFor(el, categorical, opts = {}) {
  return chartRuntime().chartFrame(categorical, {
    ...opts,
    bounds: el.bounds,
    gapWidth: el.gapWidth,
    colors: el.chartColors,
    series: el.chartSeries,
    legend: el.chartLegend,
    axis: el.chartAxis,
    labels: el.chartLabels,
    title: el.chartTitle || opts.title,
    style: el.templateChartStyle,
  });
}

/** @param {Box} box @param {string} color @param {{kind?: string, lineStyle?: string} | undefined} meta @param {ChartStyle | undefined} style */
function legendGlyphSvg(box, color, meta, style) {
  const { x, y, w, h } = box;
  if (meta?.kind !== "line" && meta?.kind !== "radar") {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
  }
  const cx = x + w / 2;
  const cy = y + h / 2;
  if (meta.lineStyle === "none") {
    return `<circle cx="${cx}" cy="${cy}" r="${Math.min(2.4, Math.min(w, h) * 0.32)}" fill="${color}"/>`;
  }
  const dash =
    meta.lineStyle === "dashed"
      ? ' stroke-dasharray="3.5 2"'
      : meta.lineStyle === "dotted"
        ? ' stroke-dasharray="1.8 1.6"'
        : "";
  const sw = Math.max(1.5, Math.min(2, h * 0.24));
  const showDot = meta.kind === "radar" ? style?.radarStyle === "marker" : style?.markerSymbol !== "none";
  const dot = showDot ? `<circle cx="${cx}" cy="${cy}" r="${Math.min(1.9, h * 0.24)}" fill="${color}"/>` : "";
  return `<line x1="${x - 1}" y1="${cy}" x2="${x + w + 1}" y2="${cy}" stroke="${color}" stroke-width="${sw}" stroke-linecap="butt"${dash}/>${dot}`;
}

/** @param {ChartLayout} layout @param {(i: number) => string} swatch @param {string} ink @param {number} [fontPx] @param {string[]} [names] @param {Array<{kind?: string, lineStyle?: string}>} [series] @param {ChartStyle} [style] */
export function legendSvg(layout, swatch, ink, fontPx = chartRuntime().CHART_TEXT_PX.legend, names, series, style) {
  if (!layout.legend) return "";
  return layout.legend.items
    .map((item, i) => {
      const label = names?.[i] ?? item.name;
      const color = escapeHtmlText(swatch(i));
      const glyph = legendGlyphSvg(item.swatch, color, series?.[i], style);
      return `${glyph}<text x="${item.textAnchor.x}" y="${item.textAnchor.y}" font-size="${fontPx}"${fitTextWidth(label, fontPx, item.text.w)} fill="${ink}">${escapeHtmlText(label)}</text>`;
    })
    .join("");
}

/** @template T @param {(T | null)[]} points @returns {T[][]} */
export function presentPointRuns(points) {
  return chartRuntime().presentPointRuns(points);
}

/** @param {string} text @param {number} size @param {number} width */
export function fitTextWidth(text, size, width) {
  const measured = chartRuntime().measureChartText(String(text).trim(), size);
  if (measured <= width) return "";
  const clamped = Math.max(Math.max(1, width), measured * 0.78);
  return ` textLength="${clamped}" lengthAdjust="spacingAndGlyphs"`;
}

/**
 * @param {string} label @param {number} x @param {number} y @param {number} slot
 * @param {number} size @param {string} ink @param {number} [height]
 */
export function categorySvg(label, x, y, slot, size, ink, height = 0) {
  const width = Math.max(12, slot - 5);
  const maxLines = height > 0 ? Math.max(1, Math.min(3, Math.floor((height + 2) / (size * 1.15)))) : 1;
  const lines = maxLines > 1 ? chartRuntime().wrapParentLines(label, width, size, maxLines) : [label];
  const content = lines
    .map(
      (line, i) =>
        `<tspan x="${x}" dy="${i ? size * 1.18 : 0}"${fitTextWidth(line, size, width)}>${escapeHtmlText(line)}</tspan>`,
    )
    .join("");
  return `<text x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="${ink}">${content}</text>`;
}

/**
 * @param {ChartLayout["axisTitleX"]} rect
 * @param {string | undefined} rawText
 * @param {string} ink @param {number} [size]
 */
export function axisTitleXSvg(rect, rawText, ink, size = chartRuntime().CHART_TEXT_PX.axisTitle) {
  if (!rect) return "";
  const text = String(rawText || "");
  if (!text) return "";
  const lines = text.split(/\n+/).length;
  if (lines > 1) {
    const y = rect.y + rect.h - 3 - (lines - 1) * size * 1.2;
    return categorySvg(text, rect.x + rect.w / 2, y, rect.w - 3, size, ink, rect.h);
  }
  const maxW = Math.max(1, rect.w - 8);
  const fit = fitTextWidth(text, size, maxW);
  return `<text x="${rect.x + rect.w / 2}" y="${rect.y + rect.h - 3}" text-anchor="middle" font-size="${size}" fill="${ink}"${fit}>${escapeHtmlText(text)}</text>`;
}

/** @param {{label: string, start: number, end: number}} group @param {MultiLevelCtx} ctx */
function multiLevelGroupSvg(group, ctx) {
  const { label, start, end } = group;
  const { rank, horizontal, origin, step, mid, depth, offset, categoryPx, ink, plot, band } = ctx;
  const center = origin + ((start + end) / 2) * step;
  const width = Math.max(1, (horizontal ? depth : (end - start) * step) - 6);
  const x = horizontal ? mid : center;
  const lines = horizontal ? [label] : chartRuntime().wrapParentLines(label, width, categoryPx, rank === 0 ? 4 : 3);
  const size = Math.min(categoryPx, horizontal ? step * 0.8 : depth / Math.max(1, lines.length * 1.22));
  const lineH = size * 1.22;
  const y = (horizontal ? center : mid) + size * 0.34 - ((lines.length - 1) * lineH) / 2;
  const level = rank ? "parent" : "leaf";
  const edge = origin + start * step;
  const line = horizontal
    ? `x1="${band.x + 2}" x2="${plot.x - 2}" y1="${edge}" y2="${edge}"`
    : `x1="${edge}" x2="${edge}" y1="${band.y}" y2="${band.y + offset - 2}"`;
  const divider =
    !rank || !start
      ? ""
      : `<line data-category-divider="" ${line} stroke="${ink}" stroke-opacity="0.3" stroke-width="1"/>`;
  const text = lines
    .map(
      (part, i) =>
        `<tspan x="${x}" dy="${i ? lineH : 0}"${fitTextWidth(part, size, width)}>${escapeHtmlText(part)}</tspan>`,
    )
    .join("");
  return (
    divider +
    `<text data-category-level="${level}" x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="${ink}">${text}</text>`
  );
}

/**
 * @param {CategoricalChartModel} model @param {ChartLayout} layout @param {string} ink @param {number} [categoryPx]
 */
export function multiLevelAxisSvg(model, layout, ink, categoryPx = chartRuntime().CHART_TEXT_PX.category) {
  const levels = model.categoryLevels;
  const band = layout.categoryColumns ?? layout.categoryBand;
  if (!levels || levels.length < 2 || !band) return "";
  const { plot } = layout;
  const horizontal = Boolean(layout.categoryColumns);
  const step = (horizontal ? plot.h : plot.w) / Math.max(1, model.categories.length);
  const origin = horizontal ? plot.y : plot.x;
  let offset = 0;
  return levels
    .slice()
    .reverse()
    .map((labels, rank) => {
      const index = levels.length - rank - 1;
      const depth = horizontal
        ? band.w / levels.length
        : (layout.categoryRowHeights?.[index] ?? band.h / levels.length);
      const mid = horizontal ? plot.x - offset - depth / 2 : band.y + offset + depth / 2;
      offset += depth;
      const groups =
        rank === 0
          ? labels.map((label, start) => ({ label, start, end: start + 1 }))
          : chartRuntime().categoryGroups(labels, levels.slice(0, index));
      const ctx = { rank, horizontal, origin, step, mid, depth, offset, categoryPx, ink, plot, band };
      return groups.map((group) => multiLevelGroupSvg(group, ctx)).join("");
    })
    .join("");
}

const SLIDE_FONT_STACK = "Arial, '微软雅黑', 'Microsoft YaHei', 'PingFang SC', sans-serif";

/** The outer `<svg>` every chart painter returns, in the element's own pixel frame. @param {number} w @param {number} h @param {string} body */
export function chartSvgShell(w, h, body) {
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" font-family="${SLIDE_FONT_STACK}">${body}</svg>`;
}

/**
 * Axis titles placed in the bands the shared layout reserved for them.
 * @param {ChartLayout} layout @param {{x?: string, y?: string, secondaryY?: string}} axis @param {string} ink
 * @param {boolean} [secondary] also paint the secondary value-axis title
 * @param {number} [px]
 */
export function axisTitlesSvg(layout, axis, ink, secondary = false, px = chartRuntime().CHART_TEXT_PX.axisTitle) {
  const { axisTitleX: x, axisTitleY: y, axisTitleSecondaryY: right } = layout;
  const xTitle = axisTitleXSvg(x, axis.x, ink, px);
  const yTitle = y
    ? `<text transform="translate(${y.x + px - 2} ${y.y + y.h / 2}) rotate(-90)" text-anchor="middle" font-size="${px}" fill="${ink}">${escapeHtmlText(axis.y || "")}</text>`
    : "";
  const rightTitle =
    secondary && right
      ? `<text transform="translate(${right.x + 4} ${right.y + right.h / 2}) rotate(90)" text-anchor="middle" font-size="${px}" fill="${ink}">${escapeHtmlText(axis.secondaryY || "")}</text>`
      : "";
  return xTitle + yTitle + rightTitle;
}

/** @param {GridOptions} options @param {number[]} ticks @param {(tick: number) => number} along @param {(tick: number) => string} format */
export function chartGridSvg(options, ticks, along, format) {
  const {
    plot: { x, y, w, h },
    appearance,
    bottom,
    inset = 6,
    secondary,
  } = options;
  const grid = escapeHtmlText(options.gridColor);
  const ink = escapeHtmlText(options.ink);
  /** @param {number} tx @param {number} ty @param {string} anchor @param {string} label @param {string} [extra] */
  function tickText(tx, ty, anchor, label, extra = "") {
    return `<text${extra} x="${tx}" y="${ty}" text-anchor="${anchor}" font-size="${options.fonts.tick}" fill="${ink}">${escapeHtmlText(label)}</text>`;
  }
  return ticks
    .map((tick, index) => {
      const p = along(tick);
      const line =
        bottom === undefined
          ? `x1="${x}" y1="${p}" x2="${x + w}" y2="${p}"`
          : `x1="${p}" y1="${y}" x2="${p}" y2="${y + h}"`;
      const label =
        bottom === undefined
          ? tickText(x - inset, p + 3, "end", format(tick))
          : tickText(p, bottom, "middle", format(tick));
      const rightTick = secondary
        ? tickText(x + w + 6, p + 3, "start", secondary(index), ' data-chart-secondary-tick=""')
        : "";
      return (
        (appearance?.showGrid === false ? "" : `<line ${line} stroke="${grid}" stroke-width="1"/>`) +
        (appearance?.showTicks === false ? "" : label + rightTick)
      );
    })
    .join("");
}

/** @param {{x: number, y: number}[]} pts */
function smoothLinePath(pts) {
  const first = pts[0];
  if (!first) return "";
  let d = `M ${first.x} ${first.y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    if (!p0 || !p1 || !p2 || !p3) continue;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/** @param {{x: number, y: number}[][]} runs @param {string} color @param {string} [style] @param {{width?: number, smooth?: boolean, lineIndex?: number}} [opts] */
export function seriesLinesSvg(runs, color, style, opts) {
  if (style === "none") return "";
  const dash = style === "dotted" ? ' stroke-dasharray="2 3"' : style === "dashed" ? ' stroke-dasharray="6 4"' : "";
  const strokeW = opts?.width !== undefined ? opts.width : 3;
  const smooth = Boolean(opts?.smooth);
  const lineAttr = opts?.lineIndex !== undefined ? ` data-chart-line="${opts.lineIndex}"` : "";
  return runs
    .filter((run) => run.length >= 2)
    .map((run) =>
      smooth && run.length >= 3
        ? `<path${lineAttr} fill="none" stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round"${dash} d="${smoothLinePath(run)}"></path>`
        : `<polyline${lineAttr} fill="none" stroke="${color}" stroke-width="${strokeW}"${dash} points="${run.map((p) => `${p.x},${p.y}`).join(" ")}"></polyline>`,
    )
    .join("");
}

/** @param {ReturnType<ChartRuntime["chartFrame"]>["labelPlan"]} plan @param {CategoricalChartModel} model @param {Appearance} appearance @param {string} ink @param {ValueHalo} [valueHalo] */
export function chartLabelsSvg(plan, model, appearance, ink, valueHalo) {
  return plan
    .flat()
    .map(({ seriesIndex, pointIndex, x, y, dx, dy, text, ink: contrast, inkOverride }) => {
      const fill =
        (inkOverride && contrast) ||
        model.series[seriesIndex]?.labelColor ||
        contrast ||
        appearance.style?.dataLabelTextColor ||
        valueHalo?.ink ||
        ink;
      const halo = valueHalo
        ? ` data-chart-value-label="" ${contrast === "#FFFFFF" ? valueHalo.darkStyle : valueHalo.style}`
        : "";
      return `<text x="${x + dx}" y="${y + dy}" text-anchor="middle" font-size="${appearance.fonts.dataLabel}"${appearance.labelWeight} fill="${escapeHtmlText(fill)}" data-chart-label="${seriesIndex}:${pointIndex}"${halo}>${escapeHtmlText(text)}</text>`;
    })
    .join("");
}
