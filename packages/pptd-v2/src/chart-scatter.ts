import type { ChartElement } from "./types.js";
import { columnIndex, finiteNumber, missingObservation } from "./chart-columns.js";
import { CHART_TEXT_PX, boundScale, niceScale, type ChartScale } from "./chart-layout.js";

export type ScatterPoint = {
  label: string;
  x: number;
  y: number;
};

export type ScatterChartModel = {
  xName: string;
  yName: string;
  points: ScatterPoint[];
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xScale: ChartScale;
  yScale: ChartScale;
};

export type ScatterLabelPoint = Readonly<{
  label: string;
  x: number;
  y: number;
}>;

export type ScatterLabelPlacement = Readonly<{
  label: string;
  pointX: number;
  pointY: number;
  textX: number;
  baseline: number;
  anchor: "start" | "end";
  box: Readonly<{ left: number; top: number; right: number; bottom: number }>;
}>;

type ScatterInput = Pick<ChartElement, "data" | "series" | "axis">;

/** Build an XY model from `series[0].encode.x/y`, never from column order alone. */
export function scatterChartModel(input: ScatterInput): ScatterChartModel {
  const series = input.series[0];
  const xIndex = columnIndex(input, series?.encode?.x, 1);
  const yIndex = columnIndex(input, series?.encode?.y, 2);
  let labelIndex = 0;
  if (labelIndex === xIndex || labelIndex === yIndex) {
    labelIndex = input.data.cols.findIndex((_, index) => index !== xIndex && index !== yIndex);
  }
  const points = input.data.rows.flatMap((row, index) =>
    missingObservation(row[xIndex]) || missingObservation(row[yIndex])
      ? []
      : [
          {
            label: labelIndex >= 0 ? String(row[labelIndex] ?? `P${index + 1}`) : `P${index + 1}`,
            x: finiteNumber(row[xIndex]),
            y: finiteNumber(row[yIndex]),
          },
        ],
  );
  const xScale = niceScale(points.map((point) => point.x));
  const yScale = boundScale(niceScale(points.map((point) => point.y)), {
    min: input.axis?.yMin,
    max: input.axis?.yMax,
  });
  return {
    xName: input.data.cols[xIndex] ?? series?.encode?.x ?? "X",
    yName: input.data.cols[yIndex] ?? series?.encode?.y ?? "Y",
    points,
    xMin: xScale.min,
    xMax: xScale.max,
    yMin: yScale.min,
    yMax: yScale.max,
    xScale,
    yScale,
  };
}

type LabelBox = { left: number; top: number; right: number; bottom: number };

function scoreScatterCandidate(
  point: ScatterLabelPoint,
  candidate: { dx: number; dy: number; anchor: "start" | "end" },
  labelWidth: number,
  fontSize: number,
  bounds: Readonly<LabelBox>,
  occupied: readonly LabelBox[],
  points: readonly ScatterLabelPoint[],
) {
  const textX = point.x + candidate.dx;
  const baseline = point.y + candidate.dy;
  const left = candidate.anchor === "end" ? textX - labelWidth : textX;
  const box: LabelBox = {
    left,
    top: baseline - fontSize * 1.1,
    right: left + labelWidth,
    bottom: baseline + fontSize * 0.25,
  };
  const outside =
    box.left < bounds.left || box.right > bounds.right || box.top < bounds.top || box.bottom > bounds.bottom
      ? 10_000
      : 0;
  const overlap = occupied.reduce((sum, other) => {
    const inset = fontSize / 3;
    const width = Math.max(0, Math.min(box.right, other.right + inset) - Math.max(box.left, other.left - inset));
    const height = Math.max(0, Math.min(box.bottom, other.bottom + inset) - Math.max(box.top, other.top - inset));
    return sum + width * height;
  }, 0);
  const pointHits = points.reduce((sum, other) => {
    if (other === point) return sum;
    const pad = fontSize * 0.55;
    const inside =
      other.x >= box.left - pad &&
      other.x <= box.right + pad &&
      other.y >= box.top - pad &&
      other.y <= box.bottom + pad;
    return sum + (inside ? 500 : 0);
  }, 0);
  return { ...candidate, textX, baseline, box, score: outside + overlap + pointHits };
}

/** Greedy deterministic label placement shared by the DOM and PPTX renderers. */
export function placeScatterLabels(
  points: readonly ScatterLabelPoint[],
  bounds: Readonly<LabelBox>,
  fontSize: number = CHART_TEXT_PX.scatterLabel,
): ScatterLabelPlacement[] {
  const occupied: LabelBox[] = [];
  return points.map((point) => {
    const labelWidth = Math.max(fontSize * 2.7, Array.from(point.label).length * fontSize);
    const rightSide = point.x > bounds.left + (bounds.right - bounds.left) * 0.62;
    const nearTop = point.y < bounds.top + fontSize * 3.3;
    const horizontal: Array<{ dx: number; anchor: "start" | "end" }> = rightSide
      ? [
          { dx: -fontSize, anchor: "end" },
          { dx: fontSize, anchor: "start" },
        ]
      : [
          { dx: fontSize, anchor: "start" },
          { dx: -fontSize, anchor: "end" },
        ];
    const vertical = nearTop
      ? [fontSize * 1.9, -fontSize, fontSize * 3.2, -fontSize * 2.3]
      : [-fontSize, fontSize * 1.9, -fontSize * 2.3, fontSize * 3.2];
    const scored = horizontal
      .flatMap((hPos) => vertical.map((dy) => ({ ...hPos, dy })))
      .map((candidate) => scoreScatterCandidate(point, candidate, labelWidth, fontSize, bounds, occupied, points));
    scored.sort((left, right) => left.score - right.score);
    const choice = scored[0]!;
    occupied.push(choice.box);
    return {
      label: point.label,
      pointX: point.x,
      pointY: point.y,
      textX: choice.textX,
      baseline: choice.baseline,
      anchor: choice.anchor,
      box: choice.box,
    };
  });
}
