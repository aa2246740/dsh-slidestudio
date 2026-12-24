import { chartRuntime, fitTextWidth, presentPointRuns, scaleFraction } from "./chart-paint-layout.js";
import { escapeHtmlText } from "./rich-text-editor.js";

/** @import { Box, RadarOptions, RadarPt, RadarStyle } from "../types/app/chart-paint.js" */

export const RADAR_LABEL_RESERVE = 18;

/** @param {Box} plot */
export function radarGeometry(plot) {
  return {
    cx: plot.x + plot.w / 2,
    cy: plot.y + plot.h / 2,
    radius: Math.max(0, Math.min(plot.w, plot.h) / 2 - RADAR_LABEL_RESERVE),
  };
}

/** @param {{cx: number, cy: number, radius: number}} geometry @param {{min: number, max: number}} scale @param {number} index @param {number} count @param {number} value */
function radarPoint(geometry, scale, index, count, value) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
  const r = geometry.radius * scaleFraction(value, scale.min, scale.max);
  return { x: geometry.cx + r * Math.cos(angle), y: geometry.cy + r * Math.sin(angle), angle };
}

/** @param {RadarPt} pt @param {{dx: number, dy: number} | undefined} offset @param {number} radius @param {number} dotR @param {number} dataLabelPx */
function radarLabelPosition(pt, offset, radius, dotR, dataLabelPx) {
  const dy = dataLabelPx * 0.35;
  const cos = Math.cos(pt.angle);
  const sin = Math.sin(pt.angle);
  if (!offset) {
    return { lx: pt.x + cos * 11, ly: pt.y + sin * 11 + dy, anchor: "middle" };
  }
  if (offset.dx * cos + offset.dy * sin < -0.05) {
    return {
      lx: pt.x + offset.dx * radius * 1.55,
      ly: pt.y + offset.dy * radius * 1.55 + dy,
      anchor: "middle",
    };
  }
  // Isotropic radius offsets avoid wide-aspect collision on side vertices.
  const tPx = (-offset.dx * sin + offset.dy * cos) * radius * 1.6;
  if (Math.abs(cos) > 0.7) {
    return {
      lx: pt.x + Math.sign(cos) * (dotR + 5),
      ly: pt.y + cos * tPx + dy,
      anchor: cos > 0 ? "start" : "end",
    };
  }
  const out = Math.max(10, dataLabelPx * 1.15 + dotR);
  return {
    lx: pt.x + cos * out - sin * tPx * 0.6,
    ly: pt.y + sin * out + cos * tPx * 0.6 + dy,
    anchor: "middle",
  };
}

/** @param {(RadarPt | null)[]} pts @param {number} seriesIndex @param {string} paint @param {RadarStyle} style */
function radarSeriesShape(pts, seriesIndex, paint, style) {
  const hasGap = pts.some((pt) => pt === null);
  if (!hasGap) {
    const points = pts.map((p) => `${p?.x},${p?.y}`).join(" ");
    const fill = style.unfilled ? 'fill="none"' : `fill="${paint}" fill-opacity="0.2"`;
    return `<polygon data-chart-series="${seriesIndex}" points="${points}" ${fill} stroke="${paint}" stroke-width="${style.lineWidth}"></polygon>`;
  }
  const runs = presentPointRuns(pts);
  if (runs.length > 1 && pts[0] !== null && pts[pts.length - 1] !== null) {
    const tail = runs.pop();
    const head = runs[0];
    if (tail && head) runs[0] = [...tail, ...head];
  }
  return runs
    .map((run) => {
      const lone = run[0];
      if (!lone) return "";
      if (run.length >= 2) {
        return `<polyline data-chart-series="${seriesIndex}" points="${run.map((p) => `${p.x},${p.y}`).join(" ")}" fill="none" stroke="${paint}" stroke-width="${style.lineWidth}"></polyline>`;
      }
      return style.marker
        ? ""
        : `<circle data-chart-series="${seriesIndex}" cx="${lone.x}" cy="${lone.y}" r="3" fill="${paint}"/>`;
    })
    .join("");
}

/**
 * @param {string[]} categories @param {{cx: number, cy: number, radius: number}} geometry
 * @param {RadarOptions["plot"]} plot @param {number} spokePad @param {number} categoryPx @param {string} ink
 */
function radarCategoryLabelsSvg(categories, geometry, plot, spokePad, categoryPx, ink) {
  const { cx, cy, radius } = geometry;
  const count = categories.length;
  return categories
    .map((category, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = cx + (radius + spokePad) * cos;
      const y = cy + (radius + spokePad) * sin;
      const anchor = cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle";
      const baseline = sin > 0.5 ? y + 10 : sin < -0.5 ? y - 2 : y + 4;
      const width =
        anchor === "middle"
          ? 2 * Math.min(x - plot.x, plot.x + plot.w - x)
          : anchor === "end"
            ? x - plot.x
            : plot.x + plot.w - x;
      return `<text x="${x}" y="${baseline}" text-anchor="${anchor}" font-size="${categoryPx}"${fitTextWidth(category, categoryPx, width)} fill="${escapeHtmlText(ink)}">${escapeHtmlText(category)}</text>`;
    })
    .join("");
}

/** @param {RadarOptions} options @returns {string} SVG markup without the outer `<svg>` element */
export function paintRadarSvg(options) {
  const rt = chartRuntime();
  const { plot, categories, series, scale, ink, gridColor, showLabels, fonts } = options;
  const appearance = options.appearance;
  const style = appearance?.style;
  const marker = style?.radarStyle === "marker";
  const unfilled = marker || style?.radarStyle === "standard";
  const lineWidth = style?.radarLineWidthPt === undefined ? 2 : style.radarLineWidthPt * rt.chartPointScale(style);
  const geometry = radarGeometry(plot);
  const { cx, cy, radius } = geometry;
  const count = categories.length;
  /** @param {number} value */
  const ringRadius = (value) => radius * scaleFraction(value, scale.min, scale.max);
  // Keep 4-5 concentric web rings independent of tick label visibility; compute radii directly from fractions so ±Number.MAX_VALUE stays finite.
  const rings = Math.max(4, Math.min(5, scale.ticks.length - 1));
  const grid = Array.from({ length: rings }, (_, ringIndex) => {
    const r = radius * ((ringIndex + 1) / rings);
    const ring = Array.from({ length: count }, (_, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      return `${cx + r * Math.cos(angle)},${cy + r * Math.sin(angle)}`;
    }).join(" ");
    return `<polygon data-chart-grid points="${ring}" fill="none" stroke="${escapeHtmlText(gridColor)}" stroke-width="1"></polygon>`;
  }).join("");
  const ticks =
    appearance?.showTicks === false
      ? ""
      : scale.ticks
          .map(
            (tick) =>
              `<text x="${cx + 4}" y="${cy - ringRadius(tick) - 2}" text-anchor="start" font-size="${fonts.tick}" fill="${escapeHtmlText(ink)}">${escapeHtmlText(options.formatTick(tick))}</text>`,
          )
          .join("");
  const spokes = categories
    .map((_, index) => {
      const outer = radarPoint(geometry, scale, index, count, scale.max);
      return `<line data-chart-spoke x1="${cx}" y1="${cy}" x2="${outer.x}" y2="${outer.y}" stroke="${escapeHtmlText(gridColor)}" stroke-width="1"></line>`;
    })
    .join("");
  const spokePad = showLabels ? Math.max(18, fonts.dataLabel * 2.1) : 12;
  const categoryLabels = radarCategoryLabelsSvg(categories, geometry, plot, spokePad, fonts.category, ink);
  const offsets =
    showLabels && series.length > 0 ? rt.planRadarLabelOffsets({ series, scale, categoryCount: count }) : undefined;
  const dotR = marker ? ((style?.radarMarkerSize ?? 4) * rt.chartPointScale(style)) / 2 : 1.5;
  const polygons = series
    .map((row, seriesIndex) => {
      const paint = escapeHtmlText(row.paint);
      const pts = row.values
        .slice(0, count)
        .map((value, index) =>
          row.missing?.[index] ? null : { ...radarPoint(geometry, scale, index, count, value), value, index },
        );
      const shape = radarSeriesShape(pts, seriesIndex, paint, { unfilled, marker, lineWidth });
      const dots = marker
        ? pts.map((pt) => (pt ? `<circle cx="${pt.x}" cy="${pt.y}" r="${dotR}" fill="${paint}"/>` : "")).join("")
        : "";
      const labels = showLabels
        ? pts
            .filter((p) => p !== null)
            .map((pt) => {
              const { lx, ly, anchor } = radarLabelPosition(
                pt,
                offsets?.[seriesIndex]?.[pt.index],
                radius,
                dotR,
                fonts.dataLabel,
              );
              const fill = escapeHtmlText(row.labelColor || style?.dataLabelTextColor || ink);
              return `<text x="${lx}" y="${ly}" text-anchor="${anchor}" font-size="${fonts.dataLabel}"${appearance?.labelWeight ?? ""} fill="${fill}" data-chart-label="${seriesIndex}:${pt.index}">${escapeHtmlText(options.valueText(pt.value, row.formatCode))}</text>`;
            })
            .join("")
        : "";
      return shape + dots + labels;
    })
    .join("");
  return `${grid}${spokes}${ticks}${polygons}${categoryLabels}`;
}
