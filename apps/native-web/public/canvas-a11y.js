/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */

let a11yUidCounter = 0;

/** @param {unknown} value */
function trimA11yText(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** @param {string | undefined} type */
function chartTypeLabel(type) {
  const key = (type || "bar").toLowerCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** @param {Partial<RenderElement> | null | undefined} el */
function chartSeriesNames(el) {
  const fromSeries = Array.isArray(el?.chartSeries)
    ? el.chartSeries.map((s) => trimA11yText(s?.name)).filter(Boolean)
    : [];
  if (fromSeries.length) return fromSeries;
  const cols = Array.isArray(el?.chartData?.cols) ? el.chartData.cols.slice(1) : [];
  return cols.map((c) => trimA11yText(c)).filter(Boolean);
}

/** @param {Partial<RenderElement> | null | undefined} el */
function chartAxisSummary(el) {
  const axis = el?.chartAxis;
  if (!axis) return "";
  /** @type {string[]} */
  const parts = [];
  if (trimA11yText(axis.x)) parts.push(`X-axis: ${trimA11yText(axis.x)}`);
  if (trimA11yText(axis.y)) parts.push(`Y-axis: ${trimA11yText(axis.y)}`);
  if (trimA11yText(axis.secondaryY)) parts.push(`Secondary Y-axis: ${trimA11yText(axis.secondaryY)}`);
  return parts.join(", ");
}

/** @param {Partial<RenderElement> | null | undefined} el */
export function buildChartFallbackDescription(el) {
  const kind = `${chartTypeLabel(el?.chartType)} chart`;
  const title = trimA11yText(el?.chartTitle);
  const series = chartSeriesNames(el);
  const rows = Array.isArray(el?.chartData?.rows) ? el.chartData.rows : [];
  const categories = rows.map((row) => String(row?.[0] ?? "").trim()).filter(Boolean);
  /** @type {string[]} */
  const parts = [title ? `${kind} titled ${title}` : kind];
  if (series.length) {
    const shown = series.slice(0, 4).join(", ");
    const extra = series.length > 4 ? ` (+${series.length - 4} more)` : "";
    parts.push(`${series.length} series: ${shown}${extra}`);
  }
  if (rows.length) {
    const sample = categories.slice(0, 4).join(", ");
    const catDetail = sample ? ` (${sample}${categories.length > 4 ? ", ..." : ""})` : "";
    parts.push(`${rows.length} ${rows.length === 1 ? "category" : "categories"}${catDetail}`);
  }
  const axisSummary = chartAxisSummary(el);
  if (axisSummary) parts.push(axisSummary);
  return `${parts.join(". ")}.`;
}

/**
 * Compute accessible title/description metadata and unique IDs for a chart SVG.
 * @param {Partial<RenderElement> | null | undefined} el
 */
export function chartA11y(el) {
  // The rail, canvas and presentation can render the same element in one document.
  const suffix = ++a11yUidCounter;
  const title = trimA11yText(el?.chartTitle) || `${chartTypeLabel(el?.chartType)} chart`;
  const desc = trimA11yText(el?.description) || buildChartFallbackDescription(el);
  return {
    titleId: `chart-title-${suffix}`,
    descId: `chart-desc-${suffix}`,
    title,
    desc,
  };
}

/**
 * Compute accessible presentation for an image element.
 * @param {Partial<RenderElement> | null | undefined} el
 */
export function imageA11y(el) {
  if (el?.decorative === true) return { decorative: true, label: "" };
  const alt = trimA11yText(el?.alt);
  return { decorative: false, label: alt || "Slide image" };
}

/**
 * Compute accessible presentation for an icon element.
 * Icons default to decorative (`aria-hidden="true"`) when `decorative !== false` and `alt` is empty.
 * @param {Partial<RenderElement> | null | undefined} el
 */
export function iconA11y(el) {
  if (el?.decorative === true) return { decorative: true, label: "" };
  const alt = trimA11yText(el?.alt);
  if (alt) return { decorative: false, label: alt };
  if (el?.decorative === false) {
    const raw = trimA11yText(el?.iconName)
      .replace(/^(fas|far|fab):/, "")
      .replaceAll("-", " ");
    return { decorative: false, label: raw || "Icon" };
  }
  return { decorative: true, label: "" };
}

/**
 * Compute accessible table semantics for a table element.
 * @param {Partial<RenderElement> | null | undefined} el
 */
export function tableA11y(el) {
  return {
    hasHeaderRow: el?.headerRow !== false,
    caption: trimA11yText(el?.caption),
  };
}
