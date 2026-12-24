import assert from "node:assert/strict";
import { it } from "node:test";
import type { ChartElement, TemplateChartStyle } from "./types.js";
import { chartFrame, hexContrastRatio } from "./chart-layout.js";
import { categoricalChartModel } from "./chart-semantics.js";
import { measureChartText } from "./chart-plan.js";
import { planChartLabelOffsets } from "./chart-label-plan.js";

const narrowStyle: TemplateChartStyle = {
  autoPlotLayout: true,
  hideValueAxisLabelsWhenDataLabeled: true,
  barGapWidth: 150,
};

const fadeStyle: TemplateChartStyle = {
  scaleTextAndStrokes: false,
  autoPlotLayout: true,
  hideValueAxisLabelsWhenDataLabeled: true,
  dataLabelFontPt: 8,
  barFillMode: "vertical-fade",
  barFadeBottomAlpha: 20000,
};

it("keeps top columns, overlaid lines and coincident lines clear of all reserved boxes", () => {
  const plot = { x: 5, y: 50, w: 285, h: 105 };
  const layout = {
    title: { x: 0, y: 2, w: 300, h: 25 },
    legend: { position: "top" as const, area: { x: 3, y: 30, w: 290, h: 24 }, items: [] },
    categoryBand: { x: 0, y: 160, w: 300, h: 19 },
  };
  const fontPx = 11;
  const anchors = [
    [48, 55, "254765"],
    [66, 59, "238288"],
    [150, 98, "5,730"],
    [150, 96, "0.15%"],
    [220, 98, "0.71%"],
    [220, 100, "0.01%"],
    [253, 54, "98.70%"],
    [50, 170, "8%"],
  ].map(([x, y, text], i) => ({
    seriesIndex: i,
    pointIndex: 0,
    x: Number(x),
    y: Number(y),
    text: String(text),
    kind: i < 3 ? ("bar" as const) : ("line" as const),
    defaultPos: i < 3 ? ("outEnd" as const) : ("t" as const),
  }));
  const plan = planChartLabelOffsets({ anchors, plot, layout, fontPx });
  const boxes = [layout.title, layout.legend.area, layout.categoryBand];
  for (const p of plan) {
    assert.ok(!p.overflow);
    const w = measureChartText(p.text, fontPx);
    const x = p.x + p.dx - w / 2,
      y = p.y + p.dy - fontPx;
    assert.ok(y >= Math.max(plot.y, layout.legend.area.y + layout.legend.area.h + 4));
    assert.ok(y + fontPx <= layout.categoryBand.y - 3);
    for (const b of boxes) assert.ok(x + w <= b.x || x >= b.x + b.w || y + fontPx <= b.y || y >= b.y + b.h);
    boxes.push({ x, y, w, h: fontPx });
  }
  for (const i of [3, 5, 6]) assert.equal(plan[i]!.flip, "b");
});

it("reserves the space above close lines when a column directly below blocks a native flip", () => {
  const plan = planChartLabelOffsets({
    fontPx: 11,
    plot: { x: 0, y: 50, w: 240, h: 155 },
    layout: {},
    anchors: [142, 109, 113].map((y, i) => ({
      seriesIndex: i,
      pointIndex: 0,
      x: 60,
      y,
      text: ["4,015.33", "0.75%", "0.02%"][i]!,
      kind: i ? "line" : "bar",
      defaultPos: i ? "t" : "outEnd",
    })),
  });
  const baselines = plan.map((p) => p.y + p.dy);
  assert.deepEqual(baselines, [142, 94, 113]);
  assert.ok(baselines[0]! - baselines[2]! >= 11 + 4 + 6);
});

it("uses two bounded rows across adjacent clustered columns instead of climbing into the line", () => {
  const anchors = [0, 1].flatMap((seriesIndex) =>
    [0, 1, 2, 3, 4].map((pointIndex) => ({
      seriesIndex,
      pointIndex,
      kind: "bar" as const,
      defaultPos: "outEnd" as const,
      x: 20 + pointIndex * 40 + seriesIndex * 18,
      y: 118 - ((pointIndex + seriesIndex) % 4),
      text: "3149",
    })),
  );
  const plan = planChartLabelOffsets({
    anchors,
    fontPx: 11,
    plot: { x: 0, y: 50, w: 220, h: 75 },
    layout: {},
  });
  assert.equal(new Set(plan.map((p) => p.y + p.dy)).size, 2);
  for (const [i, p] of plan.entries()) {
    assert.ok(!p.overflow && Math.abs(p.dy) <= 1.15 * 15);
    for (const q of plan.slice(0, i))
      assert.ok(
        Math.abs(p.x + p.dx - q.x - q.dx) >= measureChartText(p.text, 11) + 2 ||
          Math.abs(p.y + p.dy - q.y - q.dy) >= 15,
      );
  }
});

it("omits hidden area anchors before planning the line, preserving the original row indexes", () => {
  const model = categoricalChartModel({
    data: {
      cols: ["X", "A", "L"],
      rows: [
        ["a", 0.87, 0.87],
        ["b", 0.89, 0.89],
      ],
    },
    series: [
      { type: "area", encode: { x: "X", y: "A" } },
      { type: "line", encode: { x: "X", y: "L" } },
    ],
  });
  const input = {
    bounds: [0, 0, 257, 114] as [number, number, number, number],
    title: "Example",
    labels: true,
  };
  const { labelPlan } = chartFrame(model, { ...input, style: { areaFillMode: "vertical-fade" } });
  assert.deepEqual(labelPlan[0], []);
  assert.deepEqual(
    labelPlan[1]!.map((p) => [p.seriesIndex, p.pointIndex]),
    [
      [1, 0],
      [1, 1],
    ],
  );
  assert.ok(labelPlan[1]!.every((p) => !p.overflow && p.dy === p.flipDy));
  assert.equal(chartFrame(model, input).labelPlan.flat().length, 4);
});

it("uses packed legend rows once and reserves actual pixels on both ends of a signed plot", () => {
  const model = categoricalChartModel({
    data: {
      cols: ["x", "a", "b"],
      rows: [
        ["X", 42, -40],
        ["Y", 31, -25],
      ],
    },
    series: ["a", "b"].map((y) => ({ name: y.repeat(15), type: "bar", encode: { x: "x", y } })),
  });
  const frame = chartFrame(model, {
    bounds: [0, 0, 200, 160],
    title: "T",
    legend: { position: "top" },
    style: narrowStyle,
  });
  const { plot, legend } = frame.layout;
  assert.ok(legend && legend.items[1]!.text.y > legend.items[0]!.text.y);
  assert.ok(plot.y >= legend.area.y + legend.area.h + 4 - 1e-7);
  assert.equal(frame.density!.plotManualLayout!.y * 160, plot.y);
  const { min, max } = frame.scale!;
  for (const margin of [max - 42, -40 - min]) assert.ok((margin * plot.h) / (max - min) >= (8 * 4) / 3 + 6 - 1e-6);
  assert.equal(frame.barCollisions + frame.lineCollisions, 0);
  assert.ok(frame.labelPlan.flat().every((p) => !p.overflow));
});

it("clips actual diagonal obstacles, keeps outEnd outside adjacent bars and reports impossible locks", () => {
  const input = {
    layout: {},
    plot: { x: 0, y: 0, w: 160, h: 90 },
    fontPx: 10,
    slot: 50,
    rectangles: [
      { x: 28, y: 40, w: 22, h: 50, seriesIndex: 0, pointIndex: 0 },
      { x: 50, y: 32, w: 23, h: 58, seriesIndex: 1, pointIndex: 0 },
    ],
    segments: [{ x1: 20, y1: 55, x2: 140, y2: 5, seriesIndex: 2 }],
    anchors: [
      {
        x: 41,
        y: 36,
        text: "12345",
        kind: "bar" as const,
        defaultPos: "outEnd" as const,
        seriesIndex: 0,
        pointIndex: 0,
      },
      {
        x: 90,
        y: 20,
        text: "99.99%",
        kind: "line" as const,
        defaultPos: "t" as const,
        seriesIndex: 2,
        pointIndex: 0,
      },
    ],
  };
  const plan = planChartLabelOffsets(input);
  assert.deepEqual(planChartLabelOffsets(input), plan);
  for (const label of plan) {
    assert.ok(!label.overflow);
    const half = measureChartText(label.text, 10) / 2,
      x = label.x + label.dx,
      y = label.y + label.dy;
    const stroke = (v: number) => 55 - ((v - 20) * 50) / 120;
    assert.ok(y < stroke(x + half + 2) - 2 || y - 10 > stroke(x - half - 2) + 2);
    for (const bar of input.rectangles) assert.ok(x + half <= bar.x || x - half >= bar.x + bar.w || y <= bar.y);
  }
  const locked = planChartLabelOffsets({
    ...input,
    rectangles: [{ ...input.rectangles[0]!, x: 0, y: 0, w: 160, h: 90 }],
  });
  assert.ok(locked[0]!.overflow && locked[0]!.barCollision);
  assert.ok(!("backdrop" in locked[1]!));
});

it("places the lower of two close lines below its own stroke and keeps the upper label above", () => {
  const model = categoricalChartModel({
    data: {
      cols: ["x", "a", "b", "c"],
      rows: [
        ["x", 4000, 0.007, 0.0001],
        ["y", 4020, 0.0075, 0.0002],
      ],
    },
    axis: { secondaryYMax: 0.1 },
    series: [
      { type: "bar", encode: { x: "x", y: "a" } },
      ...["b", "c"].map((y) => ({
        type: "line",
        axis: "secondary" as const,
        formatCode: "0.00%",
        encode: { x: "x", y },
      })),
    ],
  });
  const frame = chartFrame(model, {
    bounds: [0, 0, 269, 263],
    axis: { secondaryYMax: 0.1 },
    title: "T",
    legend: { position: "top" },
    style: narrowStyle,
  });
  for (const p of frame.labelPlan[2]!) assert.ok(!p.overflow && p.flip === "b" && p.dy > 18);
  for (const p of frame.labelPlan[1]!) assert.ok(!p.flip && p.dy <= 0);
});

it("keeps an earlier bar label out of the ceiling trap so adjacent wide decimals still fit", () => {
  const plan = planChartLabelOffsets({
    fontPx: (8 * 4) / 3,
    plot: { x: 16, y: 47, w: 493, h: 78 },
    layout: { legend: { position: "top", area: { x: 4, y: 27, w: 215, h: 16 }, items: [] } },
    slot: 49.3,
    anchors: [
      { seriesIndex: 0, pointIndex: 3, x: 176.2, y: 86.1, text: "17,604.5", kind: "bar", defaultPos: "outEnd" },
      { seriesIndex: 0, pointIndex: 4, x: 225.5, y: 75.0, text: "23,323.8", kind: "bar", defaultPos: "outEnd" },
      { seriesIndex: 1, pointIndex: 3, x: 200.4, y: 84.3, text: "18,519.29", kind: "bar", defaultPos: "outEnd" },
      { seriesIndex: 1, pointIndex: 4, x: 249.7, y: 72.6, text: "24,586.26", kind: "bar", defaultPos: "outEnd" },
    ],
  });
  assert.ok(plan.every((p) => !p.overflow && !p.barCollision));
});

it("uses fixed template points, authored spacing and separated axes without a title band", () => {
  const element: ChartElement = {
    elementId: "combo",
    elementType: "chart",
    bounds: [0, 0, 280, 180],
    gapWidth: 270,
    series: [
      { type: "bar", name: "Actual" },
      { type: "line", axis: "secondary", name: "Rate" },
    ],
    data: {
      cols: ["Cat", "Actual", "Rate"],
      rows: [
        ["A", 30, 0.5],
        ["B", 50, 0.8],
      ],
    },
    legend: { position: "tr" },
  };
  const style: TemplateChartStyle = {
    ...narrowStyle,
    scaleTextAndStrokes: false,
    nativeChartTitle: true,
    legendPos: "b",
    axisFontPt: 8,
    dataLabelFontPt: 8,
  };
  const frame = chartFrame(categoricalChartModel(element), { ...element, title: undefined, style });
  assert.equal(frame.density?.minSegmentHeightPx, 10);
  assert.equal(frame.layout.title, undefined);
  assert.equal(frame.legend.position, "topRight");
  assert.equal(frame.density?.barGapWidth, 270);
  const primary = frame.scale!,
    secondary = frame.secondaryScale!;
  assert.ok((50 - primary.min) / (primary.max - primary.min) < (0.5 - secondary.min) / (secondary.max - secondary.min));
  assert.equal(frame.barCollisions + frame.lineCollisions, 0);
});

it("keeps thin stacked-bar smallSegment labels horizontally centered and keeps total line above bar", () => {
  const middleThin: ChartElement = {
    elementId: "stacked_middle",
    elementType: "chart",
    bounds: [0, 0, 226.8, 250],
    title: "渠道交易量",
    gapWidth: 150,
    grouping: "stacked",
    legend: { show: true, position: "top" },
    labels: true,
    data: {
      cols: ["类别", "人工", "终端", "平台", "线上", "合计"],
      rows: [
        ["2025", 0.59, 1.36, 0.15, 0.91, 3.01],
        ["2026", 0.52, 1.36, 0.18, 1.11, 3.17],
      ],
    },
    series: [
      { type: "bar", name: "人工", fill: "#FFEDED", labelColor: "#C00000" },
      { type: "bar", name: "终端", fill: "#C00000" },
      { type: "bar", name: "平台", fill: "#D9D9D9" },
      { type: "bar", name: "线上", fill: "#A6A6A6" },
      { type: "line", name: "合计", fill: "#44546A" },
    ],
  };
  const midFrame = chartFrame(categoricalChartModel(middleThin), {
    ...middleThin,
    title: "渠道交易量",
    style: fadeStyle,
  });
  assert.equal(midFrame.barCollisions + midFrame.lineCollisions, 0);
  for (const p of midFrame.labelPlan[2]!) {
    assert.equal(p.dx, 0);
    assert.equal(p.dy, 0);
    assert.equal(p.ink, "#1F2329");
  }

  const bottomThin: ChartElement = {
    elementId: "stacked_bottom",
    elementType: "chart",
    bounds: [0, 0, 142.45, 200.9],
    gapWidth: 150,
    grouping: "stacked",
    legend: false,
    labels: true,
    data: {
      cols: ["类别", "线上A", "线上B", "线上C", "合计"],
      rows: [
        ["2025", 0.1, 2.26, 5.32, 7.68],
        ["2026", 0.12, 3.15, 8.42, 11.69],
      ],
    },
    series: [
      { type: "bar", name: "线上A", fill: "#BFBFBF", labelColor: "#404040" },
      { type: "bar", name: "线上B", fill: "#FFEDED", labelColor: "#C00000" },
      { type: "bar", name: "线上C", fill: "#C00000" },
      { type: "line", name: "合计", fill: "#44546A" },
    ],
  };
  const botFrame = chartFrame(categoricalChartModel(bottomThin), {
    ...bottomThin,
    title: undefined,
    style: fadeStyle,
  });
  assert.equal(botFrame.barCollisions + botFrame.lineCollisions, 0);
  for (const p of botFrame.labelPlan[0]!) assert.equal(p.dx, 0);
  for (const p of botFrame.labelPlan[3]!) {
    assert.equal(p.dx, 0);
    assert.equal(p.flip, undefined);
    assert.ok(p.dy <= 0);
  }
});

it("keeps combo line labels aligned on their own points and overrides low-contrast labelColor over red bars", () => {
  const multiLine: ChartElement = {
    elementId: "combo_multi_line",
    elementType: "chart",
    bounds: [0, 0, 283.5, 252.6],
    gapWidth: 150,
    axis: { yMin: 0, secondaryYMin: 0, secondaryYMax: 0.0035 },
    legend: { show: true, position: "top" },
    labels: true,
    data: {
      cols: ["类别", "工单数", "基准率", "分部率", "风险率"],
      rows: [
        ["2025", 7966, 0.0005269, 0.0016, 0.0000035],
        ["2026", 5730, 0.0003618, 0.0015, 0.0000051],
      ],
    },
    series: [
      { type: "bar", name: "工单数", fill: "#BFBFBF" },
      { type: "line", name: "基准率", fill: "#404040", axis: "secondary", formatCode: "0.00%", lineStyle: "dotted" },
      { type: "line", name: "分部率", fill: "#C00000", axis: "secondary", formatCode: "0.00%", labelColor: "#C00000" },
      { type: "line", name: "风险率", fill: "#BFBFBF", axis: "secondary", formatCode: "0.00%" },
    ],
  };
  const mFrame = chartFrame(categoricalChartModel(multiLine), {
    ...multiLine,
    title: undefined,
    style: fadeStyle,
  });
  assert.equal(mFrame.barCollisions + mFrame.lineCollisions, 0);
  for (const p of mFrame.labelPlan.flat()) {
    assert.equal(p.dx, 0);
    assert.ok(!p.overflow);
  }
  assert.equal(mFrame.labelPlan[2]![0]!.dy, 0);
  assert.equal(mFrame.labelPlan[2]![1]!.flip, "b");

  const redCombo: ChartElement = {
    elementId: "combo_red_bar",
    elementType: "chart",
    bounds: [0, 0, 257.6, 150.2],
    title: "业务量及占比",
    gapWidth: 150,
    axis: { yMax: 45750.4, secondaryYMin: 0.6, secondaryYMax: 1.81656 },
    legend: false,
    labels: true,
    data: {
      cols: ["类别", "业务量", "占比"],
      rows: [
        ["2025", 17840, 0.9178],
        ["2026", 23754, 0.9277],
      ],
    },
    series: [
      { type: "bar", name: "业务量", fill: "#BFBFBF", pointColors: ["#BFBFBF", "#C00000"] },
      { type: "line", name: "占比", fill: "#C00000", axis: "secondary", formatCode: "0.00%", labelColor: "#C00000" },
    ],
  };
  const rFrame = chartFrame(categoricalChartModel(redCombo), {
    ...redCombo,
    title: "业务量及占比",
    style: fadeStyle,
  });
  assert.equal(rFrame.barCollisions + rFrame.lineCollisions, 0);
  const [p0, p1] = rFrame.labelPlan[1]!;
  assert.equal(p0!.dx, 0);
  assert.equal(p0!.dy, 0);
  assert.equal(p0!.inkOverride, undefined);
  assert.equal(p1!.dx, 0);
  assert.equal(p1!.dy, 0);
  assert.equal(p1!.inkOverride, true);
  assert.equal(p1!.ink, "#FFFFFF");
  assert.ok((hexContrastRatio(p1!.ink, "#C00000") ?? 0) >= 4.5);
});
