/** Shared, deterministic categorical chart label placement. All lengths are in slide pixels. */
import {
  isLowContrastBarStraddle,
  measureChartText,
  resolveOverlayLabelInk,
  type BarFadeOpts,
} from "./chart-chrome.js";
import type { TemplateChartStyle } from "./types.js";
import type { ChartLayout } from "./chart-layout.js";
import type { LabelOffset } from "./chart-plan.js";

export type ChartLabelAnchor = {
  seriesIndex: number;
  pointIndex: number;
  x: number;
  /** Default text baseline in chart pixels, before any clipping or offsets. */
  y: number;
  text: string;
  kind: "bar" | "line";
  negative?: boolean;
  defaultPos?: "outEnd" | "t" | "b";
  labelColor?: string;
};

export type ChartLabelPlacement = ChartLabelAnchor &
  LabelOffset & {
    /** Native flip from t to b, excluding any remaining manual adjustment. */
    flip?: "b" | "t";
    flipDy: number;
    overflow?: boolean;
    barCollision?: boolean;
    lineCollision?: boolean;
    ink?: string;
    /** True when contrast fallback over a bar fill must override series.labelColor. */
    inkOverride?: boolean;
  };

export type BarRect = ChartLayout["plot"] & {
  seriesIndex: number;
  pointIndex: number;
  colorHex?: string;
};
export type Stroke = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  seriesIndex: number;
  area?: boolean;
};

type PlacedBox = { x: number; y: number; half: number };
type FadeOpts = BarFadeOpts;

function clipStroke(s: Stroke, left: number, right: number) {
  const a = Math.max(left - 2, Math.min(s.x1, s.x2));
  const b = Math.min(right + 2, Math.max(s.x1, s.x2));
  if (a > b) return [];
  const at = (x: number) => s.y1 + ((x - s.x1) * (s.y2 - s.y1)) / (s.x2 - s.x1);
  const [u, v] = s.x1 === s.x2 ? [s.y1, s.y2] : [at(a), at(b)];
  return [{ top: Math.min(u, v) - 2.1, bottom: Math.max(u, v) + 2.1, area: s.area }];
}

function collectAttemptXs(
  a: ChartLabelAnchor,
  half: number,
  start: number,
  lo: number,
  hi: number,
  limit: number,
  step: number,
  lineHorizLimit: number,
  anchorHitsBar: boolean,
  rectangles: BarRect[],
  placed: PlacedBox[],
  f: number,
): Set<number> {
  const { x, y } = a;
  const attempts = new Set([start, lo, hi]);
  for (let d = 2; d <= Math.min(limit, Math.max(half + 6, step * 1.6)); d += 2) {
    attempts.add(x - d);
    attempts.add(x + d);
  }
  if (anchorHitsBar) {
    for (const r of rectangles) {
      if (x + half > r.x && x - half < r.x + r.w && y > r.y && y - f < r.y + r.h) {
        const rightClear = r.x + r.w + half + 1.5;
        const leftClear = r.x - half - 1.5;
        if (Math.abs(rightClear - x) <= lineHorizLimit) attempts.add(rightClear);
        if (Math.abs(leftClear - x) <= lineHorizLimit) attempts.add(leftClear);
      }
    }
  }
  for (const p of placed) {
    if (Math.abs(p.x - x) < limit + p.half + half + 2) {
      attempts.add(p.x + p.half + half + 2);
      attempts.add(p.x - p.half - half - 2);
    }
  }
  return attempts;
}

type LabelSearchContext = {
  anchors: readonly ChartLabelAnchor[];
  widths: number[];
  placed: PlacedBox[];
  f: number;
  plot: ChartLayout["plot"];
  min: number;
  max: number;
  step: number;
  flipDistance: number;
  lowLane: number;
  plainLine: boolean;
  lineHorizLimit: number;
  rectangles: BarRect[];
  hasRectanglesInput: boolean;
  segments: Stroke[];
  hasSegmentsInput: boolean;
  slot: number;
  fade: FadeOpts;
};

function computeAnchorSpread(ctx: LabelSearchContext, i: number, a: ChartLabelAnchor, half: number): number {
  if (a.defaultPos !== "outEnd" || a.y >= ctx.min + ctx.step) return 0;
  const pair = ctx.anchors.findIndex(
    (b, j) =>
      j > i && b.defaultPos === "outEnd" && b.pointIndex === a.pointIndex && b.y < ctx.min + ctx.step && b.x > a.x,
  );
  if (pair < 0) return 0;
  return Math.max(0, (ctx.widths[pair]! + half + 2 + a.x - ctx.anchors[pair]!.x) / 2);
}

function resolvePreferredY(ctx: LabelSearchContext, i: number, a: ChartLabelAnchor, half: number, flipped: number) {
  const { x, y, kind, defaultPos } = a;
  const outside = defaultPos === "outEnd";
  const line = kind === "line";
  const nearX = (b: ChartLabelAnchor, j: number) =>
    b.defaultPos === "outEnd" && Math.abs(b.x - x) < half + ctx.widths[j]! + 2;
  const low =
    outside &&
    y >= ctx.max - ctx.step &&
    ctx.anchors.some((p, j) => j !== i && p.pointIndex === a.pointIndex && p.y >= ctx.max - ctx.step && nearX(p, j));
  const lift =
    line &&
    !ctx.segments.length &&
    ctx.anchors.some(
      (p, j) =>
        j > i &&
        p.kind === "line" &&
        p.x === x &&
        p.y >= y &&
        p.y - y < ctx.step &&
        ctx.placed.some((q) => q.x === x && q.y > p.y && q.y - p.y < ctx.flipDistance + ctx.step),
    );
  const gap = line && ctx.hasSegmentsInput ? ctx.f + 1.5 : ctx.step;
  const blocksLater = outside && ctx.anchors.some((b, j) => j > i && b.y < ctx.min + gap * 1.5 && nearX(b, j));
  const preferred = low ? ctx.lowLane : lift ? y - ctx.step : ctx.plainLine && y <= ctx.min + 1 ? flipped : y;
  return { preferred, gap, blocksLater };
}

type CandidateParams = {
  ctx: LabelSearchContext;
  a: ChartLabelAnchor;
  cx: number;
  left: number;
  right: number;
  spread: number;
  preferred: number;
  flipped: number;
  pointY: number;
  gap: number;
  blocksLater: boolean;
  anchorHitsBar: boolean;
  owner: BarRect | undefined;
  smallSegment: boolean;
  near: PlacedBox[];
  bars: BarRect[];
  strokes: { top: number; bottom: number; area?: boolean }[];
};

function isValidCandidateY(p: CandidateParams, cy: number): boolean {
  const { ctx, a, owner, smallSegment, near, gap } = p;
  if (owner && !smallSegment && (cy - ctx.f / 2 < owner.y || cy - ctx.f / 2 > owner.y + owner.h)) {
    return false;
  }
  if (cy < ctx.min - 1e-7 || cy > ctx.max + 1e-7 || Math.abs(cy - a.y) > ctx.step * 3) {
    return false;
  }
  if (
    a.defaultPos === "outEnd" &&
    ctx.hasRectanglesInput &&
    (a.negative ? cy < a.y - 11 + ctx.f + 1 : cy > a.y + 3.9)
  ) {
    return false;
  }
  return !near.some((box) => Math.abs(box.y - cy) < gap - 1e-7);
}

function linePenalty(
  p: CandidateParams,
  cy: number,
  hit: boolean,
  areaShade: boolean,
  lowContrastHit: boolean,
): number {
  const { ctx, a, cx, pointY } = p;
  if (a.kind !== "line") return 0;
  const straddles = p.near.some((box) => {
    const loY = Math.min(cy, pointY);
    const hiY = Math.max(cy, pointY);
    return box.y > loY + 1e-7 && box.y < hiY - 1e-7;
  });
  let extra = 0;
  if (areaShade) extra += ctx.step * 1.7;
  if (hit && !p.anchorHitsBar) extra += ctx.step * 1.5;
  if (lowContrastHit) extra += ctx.step * 2.5;
  if (ctx.rectangles.length && Math.abs(cx - a.x) > ctx.lineHorizLimit) extra += ctx.step * 3;
  if (straddles) extra += ctx.step * 2;
  return extra;
}

function scoreCandidateY(p: CandidateParams, cy: number) {
  const { ctx, a, cx, left, right, spread, preferred, flipped, gap, blocksLater } = p;
  const line = a.kind === "line";
  const outside = a.defaultPos === "outEnd";
  const hit = p.bars.some((r) => cy > r.y && cy - ctx.f < r.y + r.h);
  const lowContrastHit =
    a.kind === "line" && isLowContrastBarStraddle(a.labelColor, left, right, cy, ctx.f, ctx.rectangles, ctx.fade);
  const crossing = p.strokes.some((s) => cy > s.top + 1e-7 && cy - ctx.f < s.bottom - 1e-7);
  const areaShade = p.strokes.some((s) => s.area && cy > s.top);
  const flip = line && Math.abs(cy - flipped) < Math.abs(cy - a.y);
  const baseTarget = flip && preferred === a.y ? flipped : preferred;
  const overflow = crossing || (outside && hit);
  const baseCost =
    Math.abs(cx - a.x + spread) * 1.25 +
    Math.abs(cy - baseTarget) +
    (flip && preferred === a.y ? 3 : 0) +
    (blocksLater && cy < ctx.min + gap && cy < a.y ? ctx.step * 2 : 0) +
    (overflow ? ctx.plot.w + ctx.plot.h + 10 * ctx.step : 0);
  const cost = baseCost + linePenalty(p, cy, hit, areaShade, lowContrastHit);
  const placement: ChartLabelPlacement = {
    ...a,
    dx: cx - a.x,
    dy: cy - a.y,
    flip: flip ? (a.defaultPos === "b" ? "t" : "b") : undefined,
    flipDy: flip ? flipped - a.y : 0,
    barCollision: (outside || (line && crossing)) && hit,
    lineCollision: crossing,
    overflow,
  };
  return { cost, placement };
}

function applyContrastInk(
  p: ChartLabelPlacement,
  a: ChartLabelAnchor,
  ctx: LabelSearchContext,
  owner: BarRect | undefined,
): void {
  const res = resolveOverlayLabelInk({
    px: a.x + p.dx,
    midY: a.y + p.dy - ctx.f / 2,
    fontPx: ctx.f,
    text: a.text,
    labelColor: a.labelColor,
    seriesIndex: a.seriesIndex,
    pointIndex: a.pointIndex,
    owner,
    rectangles: ctx.rectangles,
    fade: ctx.fade,
  });
  if (res.ink !== undefined) p.ink = res.ink;
  if (res.inkOverride) p.inkOverride = true;
}

type AnchorSearchSetup = {
  a: ChartLabelAnchor;
  half: number;
  lo: number;
  hi: number;
  start: number;
  spread: number;
  ownLo: number;
  ownHi: number;
  preferred: number;
  flipped: number;
  pointY: number;
  gap: number;
  blocksLater: boolean;
  anchorHitsBar: boolean;
  owner: BarRect | undefined;
  smallSegment: boolean;
  attempts: Set<number>;
};

function searchBestPlacement(ctx: LabelSearchContext, s: AnchorSearchSetup) {
  const line = s.a.kind === "line";
  const outside = s.a.defaultPos === "outEnd";
  let best = Infinity;
  let choice: ChartLabelPlacement | undefined;
  for (const cx of s.attempts) {
    if (cx < s.lo || cx > s.hi || Math.abs(cx - s.a.x + s.spread) > best) continue;
    if (s.owner && (s.ownLo <= s.ownHi ? cx < s.ownLo || cx > s.ownHi : Math.abs(cx - s.start) > 1e-7)) {
      continue;
    }
    const left = cx - s.half;
    const right = cx + s.half;
    const near = ctx.placed.filter((p) => Math.abs(cx - p.x) < s.half + p.half + 2 - 1e-7);
    const bars = ctx.rectangles.filter((r) => r.x < right && r.x + r.w > left);
    const strokes = ctx.segments.flatMap((seg) => clipStroke(seg, left, right));
    const ys = [
      s.preferred,
      s.a.y,
      ...(line ? [s.flipped] : []),
      ctx.min,
      ctx.max,
      ...near.flatMap((p) => [p.y - s.gap, p.y + s.gap]),
      ...(outside ? bars.flatMap((r) => [r.y - 1, r.y + r.h + ctx.f + 1]) : []),
      ...strokes.flatMap((seg) => [seg.top, seg.bottom + ctx.f]),
    ];
    const params: CandidateParams = {
      ctx,
      a: s.a,
      cx,
      left,
      right,
      spread: s.spread,
      preferred: s.preferred,
      flipped: s.flipped,
      pointY: s.pointY,
      gap: s.gap,
      blocksLater: s.blocksLater,
      anchorHitsBar: s.anchorHitsBar,
      owner: s.owner,
      smallSegment: s.smallSegment,
      near,
      bars,
      strokes,
    };
    for (const cy of ys) {
      if (!isValidCandidateY(params, cy)) continue;
      const scored = scoreCandidateY(params, cy);
      if (scored.cost < best) {
        best = scored.cost;
        choice = scored.placement;
      }
    }
    if (!best) break;
  }
  return choice;
}

function placeSingleAnchor(ctx: LabelSearchContext, i: number, a: ChartLabelAnchor): ChartLabelPlacement {
  const { x, y, kind, defaultPos } = a;
  const half = ctx.widths[i]!;
  const line = kind === "line";
  const outside = defaultPos === "outEnd";
  const owner =
    !line && !outside
      ? ctx.rectangles.find((r) => r.seriesIndex === a.seriesIndex && r.pointIndex === a.pointIndex)
      : undefined;
  const flipped = y + (defaultPos === "b" ? -ctx.flipDistance : ctx.flipDistance);
  const limit = Math.min(ctx.slot / 2, Math.max(half + 6, ctx.step * 1.6));
  const lo = Math.max(ctx.plot.x + half, x - limit);
  const hi = Math.min(ctx.plot.x + ctx.plot.w - half, x + limit);
  const spread = computeAnchorSpread(ctx, i, a, half);
  const start = Math.min(hi, Math.max(lo, x - spread));
  const { preferred, gap, blocksLater } = resolvePreferredY(ctx, i, a, half, flipped);
  const anchorHitsBar =
    line && ctx.rectangles.some((r) => x + half > r.x && x - half < r.x + r.w && y > r.y && y - ctx.f < r.y + r.h);
  const attempts = collectAttemptXs(
    a,
    half,
    start,
    lo,
    hi,
    limit,
    ctx.step,
    ctx.lineHorizLimit,
    anchorHitsBar,
    ctx.rectangles,
    ctx.placed,
    ctx.f,
  );
  const choice = searchBestPlacement(ctx, {
    a,
    half,
    lo,
    hi,
    start,
    spread,
    ownLo: owner ? Math.max(lo, owner.x) : lo,
    ownHi: owner ? Math.min(hi, owner.x + owner.w) : hi,
    preferred,
    flipped,
    pointY: line ? y + (defaultPos === "b" ? -(ctx.f + 8) : 6) : y,
    gap,
    blocksLater,
    anchorHitsBar,
    owner,
    smallSegment: Boolean(owner && owner.h < ctx.f + 2),
    attempts,
  });
  const base = Math.max(ctx.min, Math.min(ctx.max, y));
  const covered = ctx.rectangles.some(
    (r) => r.x < start + half && r.x + r.w > start - half && base > r.y && base - ctx.f < r.y + r.h,
  );
  const placement: ChartLabelPlacement = choice ?? {
    barCollision: (outside || line) && covered,
    lineCollision: ctx.segments
      .flatMap((s) => clipStroke(s, start - half, start + half))
      .some((s) => base > s.top && base - ctx.f < s.bottom),
    ...a,
    dx: start - x,
    dy: base - y,
    flipDy: 0,
    overflow: true,
  };
  applyContrastInk(placement, a, ctx, owner);
  ctx.placed.push({ x: x + placement.dx, y: y + placement.dy, half });
  return placement;
}

/** Search the boundaries of free intervals; a coarse grid can skip a narrow feasible lane. */
export function planChartLabelOffsets(input: {
  anchors: readonly ChartLabelAnchor[];
  fontPx: number;
  plot: ChartLayout["plot"];
  layout: Pick<ChartLayout, "title" | "legend" | "categoryBand">;
  rectangles?: BarRect[];
  segments?: Stroke[];
  slot?: number;
  barFillMode?: TemplateChartStyle["barFillMode"];
  barFadeBottomAlpha?: number;
}): ChartLabelPlacement[] {
  const { anchors, fontPx: f, plot, layout, rectangles = [], segments = [], slot = plot.w } = input;
  const header =
    layout.legend && ["top", "topRight"].includes(layout.legend.position) ? layout.legend.area : layout.title;
  const min = Math.max(plot.y, header ? header.y + header.h + 4 : 0) + f;
  const max = Math.min(plot.y + plot.h, (layout.categoryBand?.y ?? Infinity) - 2);
  const step = f + 4;
  const ctx: LabelSearchContext = {
    anchors,
    widths: anchors.map((a) => measureChartText(a.text, f) / 2),
    placed: [],
    f,
    plot,
    min,
    max,
    step,
    flipDistance: f + 14,
    lowLane: Math.min(
      max,
      ...anchors.filter((p) => p.defaultPos === "outEnd" && p.y >= max - step).map((p) => p.y + 1),
    ),
    plainLine: Boolean(segments.length && !segments.some((s) => s.area) && !rectangles.length),
    lineHorizLimit: Math.max(10, slot * 0.18),
    rectangles,
    hasRectanglesInput: Boolean(input.rectangles),
    segments,
    hasSegmentsInput: Boolean(input.segments),
    slot,
    fade: { barFillMode: input.barFillMode, barFadeBottomAlpha: input.barFadeBottomAlpha },
  };
  return anchors.map((a, i) => placeSingleAnchor(ctx, i, a));
}

export { planCategoricalLabels } from "./chart-categorical-labels.js";
