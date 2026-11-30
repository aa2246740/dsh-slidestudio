import { escapeHtmlText } from "./rich-text-editor.js";
import { chartRuntime } from "./chart-paint-layout.js";

/**
 *  Doughnut chart markup: the pie geometry with an annular hole. Slices start at the top and run clockwise, sized by their share of the total. The inner radius is half the outer radius,
 *  matching the exporter's `c:holeSize val="50"`. Pure: the caller supplies geometry and sizes.
 */

/** Fraction of the outer radius left as the hole. */
export const DOUGHNUT_HOLE_RATIO = 0.5;

/** A share this close to 1 is the whole doughnut; float rounding can leave it just under 1. */
const WHOLE_SHARE = 1 - 1e-9;
/** Leader lines leave the ring radially by this much before they bend toward the text. */
const LEADER_RADIAL = 8;
/** The outside layout keeps at least this fraction of the plot's radius for the ring. */
const MIN_OUTSIDE_RING = 0.5;
const DARK_SLICE_INK = "#FFFFFF";
const LIGHT_SLICE_INK = "#1F2937";

/** @param {string} css @returns {[number, number, number] | undefined} */
export function cssRgb(css) {
  const text = String(css || "").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : undefined;
}

/** WCAG relative luminance of an sRGB colour. @param {[number, number, number]} rgb */
export function relativeLuminance(rgb) {
  const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 *  Ink and halo for chart labels painted over the chart surface. The chart chrome already chose a light ink for a dark surface, so the
 *  ink tells which side the surface is on: a dark surface gets light ink with a dark halo, a light one dark ink with a light halo.
 *  `surfaceCss`, when a plain colour, is the halo itself so the halo melts into the surface.
 * @param {string} chromeInk @param {string} [surfaceCss]
 */
export function chartLabelPaint(chromeInk, surfaceCss) {
  const inkRgb = cssRgb(chromeInk);
  const dark = inkRgb ? relativeLuminance(inkRgb) > 0.4 : false;
  const surface = cssRgb(surfaceCss || "");
  const halo = surface ? `rgb(${surface.join(",")})` : dark ? "#0F172A" : "#FFFFFF";
  return { dark, ink: dark ? "#F8FAFC" : "#1F2937", halo };
}

/** The halo style that keeps a label crisp over bars, lines and gridlines. @param {string} halo */
export function haloStyle(halo) {
  return `style="paint-order:stroke;stroke:${escapeHtmlText(halo)};stroke-width:3.5px;stroke-linejoin:round;"`;
}

/** WCAG contrast ratio between two relative luminances. @param {number} a @param {number} b */
function contrastRatio(a, b) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Relative luminance of the two slice inks; the near-black one is not black, so its true value decides close calls. */
const DARK_SLICE_INK_LUMINANCE = relativeLuminance([255, 255, 255]);
const LIGHT_SLICE_INK_LUMINANCE = relativeLuminance([31, 41, 55]);

/** Ink that reads on a slice fill: whichever of white and near-black has the higher contrast. @param {string} paint */
export function sliceInk(paint) {
  const rgb = cssRgb(paint);
  // A gradient or unknown paint reads like the palette's dark fills.
  if (!rgb) return DARK_SLICE_INK;
  const luminance = relativeLuminance(rgb);
  return contrastRatio(luminance, LIGHT_SLICE_INK_LUMINANCE) > contrastRatio(luminance, DARK_SLICE_INK_LUMINANCE)
    ? LIGHT_SLICE_INK
    : DARK_SLICE_INK;
}

/** @typedef {{left: number, top: number, right: number, bottom: number}} Box */
/** @param {Box} a @param {Box} b */
export function boxesOverlap(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Fewest leading characters of a category an outside label keeps; with less, the labels go inside the ring. */
const MIN_NAME_CHARS = 3;

/** Shorten `name` with an ellipsis until `name + suffix` measures at most `maxWidth`. @param {string} name @param {string} suffix @param {number} maxWidth @param {number} size */
function fitLabel(name, suffix, maxWidth, size) {
  const { measureChartText } = chartRuntime();
  const chars = Array.from(name);
  for (let keep = chars.length; keep >= Math.min(chars.length, MIN_NAME_CHARS); keep -= 1) {
    const text = keep === chars.length ? `${name}${suffix}` : `${chars.slice(0, keep).join("").trimEnd()}…${suffix}`;
    if (measureChartText(text.trim(), size) <= maxWidth) return text.trim();
  }
  return undefined;
}

/**
 * @typedef {{index: number, start: number, end: number, share: number, dx: number, dy: number, name: string, pct: string}} Slice
 * @param {number[]} values @param {string[]} categories
 * @returns {Slice[]}
 */
function doughnutSlices(values, categories) {
  const sum = values.reduce((total, value) => total + (value > 0 ? value : 0), 0);
  if (sum <= 0) return [];
  let angle = -Math.PI / 2;
  return values.flatMap((value, index) => {
    if (!(value > 0)) return [];
    const start = angle;
    const share = value / sum;
    angle += share * Math.PI * 2;
    const mid = (start + angle) / 2;
    return [
      {
        index,
        start,
        end: angle,
        share,
        dx: Math.cos(mid),
        dy: Math.sin(mid),
        name: String(categories[index] ?? ""),
        pct: `${Math.round(share * 100)}%`,
      },
    ];
  });
}

/**
 *  The outside label layout, when the plot has room: the ring radius and each slice's fitted text. Long category names are ellipsized
 *  (the legend carries them in full). Undefined when even the shortest labels would squeeze the ring or overflow the plot height.
 * @param {Slice[]} slices @param {{x: number, y: number, w: number, h: number}} plot @param {number} size
 */
function outsideLayout(slices, plot, size) {
  const { measureChartText } = chartRuntime();
  const lineHeight = size + 4;
  const gap = LEADER_RADIAL + 6;
  const radius = Math.min(plot.w / 2, plot.h / 2 - LEADER_RADIAL - 2);
  const perSide = Math.max(slices.filter((s) => s.dx < 0).length, slices.filter((s) => s.dx >= 0).length);
  if (radius <= 0 || perSide * lineHeight > plot.h) return undefined;
  const full = slices.map((slice) => `${slice.name} ${slice.pct}`.trim());
  const widest = Math.max(0, ...full.map((text) => measureChartText(text, size)));
  const fitted = Math.min(radius, plot.w / 2 - gap - widest);
  const outer = Math.max(fitted, radius * MIN_OUTSIDE_RING);
  const room = plot.w / 2 - gap - outer;
  const texts = slices.map((slice) => fitLabel(slice.name, ` ${slice.pct}`, room, size));
  if (texts.some((text) => text === undefined)) return undefined;
  return { outer, gap, lineHeight, texts: /** @type {string[]} */ (texts) };
}

/**
 *  Leader lines and labels outside the ring. Each leader leaves its slice radially, then runs horizontally to the text, so it never
 *  cuts across a neighbouring slice; leaders are painted under the text.
 * @param {Slice[]} slices @param {ReturnType<typeof outsideLayout> & {}} layout
 * @param {{cx: number, cy: number, plot: {x: number, y: number, w: number, h: number}, size: number, ink: string}} frame
 */
function outsideLabelsSvg(slices, layout, frame) {
  const { cx, cy, plot, size, ink } = frame;
  const { outer, gap, lineHeight, texts } = layout;
  const paint = chartLabelPaint(ink);
  /** @type {string[]} */
  const leaders = [];
  /** @type {string[]} */
  const labels = [];
  for (const direction of [-1, 1]) {
    const side = slices
      .map((slice, order) => ({ slice, text: texts[order] ?? "" }))
      .filter(({ slice }) => (direction < 0 ? slice.dx < 0 : slice.dx >= 0))
      .sort((a, b) => a.slice.dy - b.slice.dy);
    const xText = cx + direction * (outer + gap);
    let nextY = plot.y + lineHeight / 2;
    side.forEach(({ slice, text }, row) => {
      const elbowR = outer + LEADER_RADIAL;
      const elbow = { x: cx + slice.dx * elbowR, y: cy + slice.dy * elbowR };
      const yMax = plot.y + plot.h - (side.length - row - 0.5) * lineHeight;
      const y = Math.min(yMax, Math.max(nextY, elbow.y));
      nextY = y + lineHeight;
      const tail = xText - direction * 3;
      // Past the elbow the leader runs outward to a column clear of the ring, down that column to the label's line, then
      // across to the text. Every leg after the elbow moves away from the ring, so none crosses a slice.
      const column = cx + direction * elbowR;
      leaders.push(
        `<polyline data-chart-leader="${slice.index}" points="${cx + slice.dx * outer},${cy + slice.dy * outer} ${elbow.x},${elbow.y} ${column},${elbow.y} ${column},${y} ${tail},${y}" fill="none" stroke="${escapeHtmlText(ink)}" stroke-width="0.75" stroke-linejoin="round" opacity="0.8"/>`,
      );
      labels.push(
        `<text data-chart-slice-label="${slice.index}" x="${xText}" y="${y + size * 0.32}" text-anchor="${direction < 0 ? "end" : "start"}" font-size="${size}" fill="${paint.ink}" ${haloStyle(paint.halo)}>${escapeHtmlText(text)}</text>`,
      );
    });
  }
  return leaders.join("") + labels.join("");
}

/**
 *  Percentages on the ring, for a plot too narrow for outside labels (the legend names the categories). Each label takes the ink that
 *  reads on its own slice; a label whose slice arc cannot hold it, or that would touch a larger slice's label, is left off.
 * @param {Slice[]} slices @param {{cx: number, cy: number, outer: number, inner: number, size: number, paints: string[]}} frame
 */
function insideLabelsSvg(slices, frame) {
  const { measureChartText } = chartRuntime();
  const { cx, cy, outer, inner, size, paints } = frame;
  const radius = (outer + inner) / 2;
  const thickness = outer - inner;
  /** @type {Box[]} */
  const placed = [];
  return [...slices]
    .sort((a, b) => b.share - a.share)
    .map((slice) => {
      const width = measureChartText(slice.pct, size);
      const arc = slice.share * Math.PI * 2 * radius;
      if (thickness < size + 2 || arc < Math.max(width, size) + 4) return "";
      const x = cx + slice.dx * radius;
      const y = cy + slice.dy * radius;
      const box = { left: x - width / 2 - 1, right: x + width / 2 + 1, top: y - size * 0.6, bottom: y + size * 0.6 };
      if (placed.some((other) => boxesOverlap(box, other))) return "";
      placed.push(box);
      const ink = sliceInk(paints[slice.index] ?? "");
      return `<text data-chart-slice-label="${slice.index}" x="${x}" y="${y + size * 0.34}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${ink}">${escapeHtmlText(slice.pct)}</text>`;
    })
    .join("");
}

/**
 * @param {{
 *  plot: {x: number, y: number, w: number, h: number}, categories: string[], values: number[], paints: string[], ink: string, showLabels: boolean, fonts: {dataLabel: number}, }} options
 * @returns {string} SVG markup without the outer `<svg>` element
 */
export function paintDoughnutSvg(options) {
  const { plot, categories, values, paints, ink, showLabels, fonts } = options;
  const cx = plot.x + plot.w / 2;
  const cy = plot.y + plot.h / 2;
  const slices = doughnutSlices(values, categories);
  if (!slices.length) return "";
  const size = fonts.dataLabel;
  const outside = showLabels ? outsideLayout(slices, plot, size) : undefined;
  const outer = outside ? outside.outer : Math.min(plot.w, plot.h) / 2;
  const inner = outer * DOUGHNUT_HOLE_RATIO;
  /** @param {number} angle @param {number} radius */
  const point = (angle, radius) => `${cx + Math.cos(angle) * radius} ${cy + Math.sin(angle) * radius}`;
  /** @param {number} start @param {number} end */
  const slicePath = (start, end) => {
    const large = end - start > Math.PI ? 1 : 0;
    return (
      `M ${point(start, outer)} A ${outer} ${outer} 0 ${large} 1 ${point(end, outer)} ` +
      `L ${point(end, inner)} A ${inner} ${inner} 0 ${large} 0 ${point(start, inner)} Z`
    );
  };
  /** A category that holds the whole doughnut. An arc whose endpoints coincide has no direction,
   *  so each circle is drawn as two half arcs; the inner circle runs the other way, which leaves the hole unfilled under the default nonzero fill rule.
   * @param {number} start
   */
  const ringPath = (start) => {
    const middle = start + Math.PI;
    const end = start + Math.PI * 2;
    return (
      `M ${point(start, outer)} A ${outer} ${outer} 0 0 1 ${point(middle, outer)} ` +
      `A ${outer} ${outer} 0 0 1 ${point(end, outer)} Z ` +
      `M ${point(start, inner)} A ${inner} ${inner} 0 0 0 ${point(middle, inner)} ` +
      `A ${inner} ${inner} 0 0 0 ${point(end, inner)} Z`
    );
  };
  const ring = slices
    .map(({ index, start, end, share }) => {
      const d = share >= WHOLE_SHARE ? ringPath(start) : slicePath(start, end);
      return `<path data-chart-slice="${index}" d="${d}" fill="${escapeHtmlText(paints[index] ?? "")}"></path>`;
    })
    .join("");
  if (!showLabels) return ring;
  if (outside) return ring + outsideLabelsSvg(slices, outside, { cx, cy, plot, size, ink });
  return ring + insideLabelsSvg(slices, { cx, cy, outer, inner, size, paints });
}
