import assert from "node:assert/strict";
import { it } from "node:test";
import type { ChartElement, TemplateChartStyle } from "./types.js";
import { chartFrame } from "./chart-layout.js";
import { categoricalChartModel } from "./chart-semantics.js";
import { categoricalAxes, formatChartValueWithCode, niceScale } from "./chart-scale.js";
import { pasteChartTable } from "./chart-columns.js";
import {
  estimateInsideLabelWidth,
  insideSegmentLabelInk,
  intersectsRadarRing,
  planBarChartDensity,
  planDualAxisCorridors,
  planRadarLabelOffsets,
} from "./chart-plan.js";

const narrow = {
  chartWidthPx: 320,
  chartHeightPx: 180,
  style: { autoPlotLayout: true, hideValueAxisLabelsWhenDataLabeled: true, barGapWidth: 150 },
  series: [{ values: [13184.67, 20116.32], formatCode: "#,##0.00" }],
};

it("preserves a readable single series in narrow charts and leaves wide plots alone", () => {
  const plan = planBarChartDensity(narrow);
  assert.equal(plan.plotManualLayout?.w, 0.94);
  assert.equal(plan.dataLabelFontPt, 8);
  assert.ok(plan.barGapWidth! < 150);
  assert.equal(plan.capacityStatus, "tight");
  assert.equal(planBarChartDensity({ ...narrow, chartWidthPx: 720 }).plotManualLayout, undefined);
  assert.equal(planBarChartDensity({ ...narrow, style: { autoPlotLayout: false } }).plotManualLayout, undefined);
});

it("compares the formatted width against clustered slots and reports overflow at the font floor", () => {
  const series = Array.from({ length: 3 }, () => ({
    values: [0.15, 0.24, 0.31, 0.72, 0.78],
    formatCode: "0.00%",
  }));
  const dense = planBarChartDensity({ ...narrow, series, style: { dataLabelFontPt: 12 } });
  assert.ok(dense.barOverlap! < 0);
  assert.equal(dense.dataLabelFontPt, 8);
  assert.equal(dense.capacityStatus, "overflow");
  assert.equal(planBarChartDensity({ ...narrow, series, style: { dataLabelFontPt: 7 } }).dataLabelFontPt, 7);
  const missing = planBarChartDensity({
    ...narrow,
    series: [{ values: [1e14, 2], missing: [true, false] }],
    chartWidthPx: 120,
  });
  assert.equal(missing.capacityStatus, "tight");
});

it("stacks share a slot and identify undersized segments without shrinking all labels", () => {
  for (const grouping of ["stacked", "percentStacked"] as const) {
    const plan = planBarChartDensity({
      ...narrow,
      grouping,
      series: [{ values: [1, 50] }, { values: [99, 50] }],
    });
    assert.equal(plan.barOverlap, 100);
    assert.ok(plan.dataLabelFontPt >= 8);
    assert.equal(plan.capacityStatus, "overflow");
    assert.deepEqual(plan.hideDenseStackedIndices, [{ seriesIndex: 0, index: 0 }]);
  }
});

it("separates signed primary/secondary ranges and honors each one-sided lock independently", () => {
  const primary = niceScale([-20, 100], { includeZero: true });
  const args = { primary, secondaryValues: [-3, 5] };
  const plan = planDualAxisCorridors(args);
  const { min, max } = plan.secondary;
  assert.ok((100 - plan.primary.min) / (plan.primary.max - plan.primary.min) <= 0.61);
  assert.ok((-3 - min) / (max - min) > 0.65 && max > 5 && plan.primary.min <= -20);
  assert.equal(plan.primary.ticks.length, plan.secondary.ticks.length);
  const left = planDualAxisCorridors({ ...args, axis: { yMin: -30 } });
  assert.equal(left.primary.min, -30);
  assert.ok(left.primary.max > primary.max);
  assert.deepEqual(left.secondary, plan.secondary);
  const right = planDualAxisCorridors({ ...args, axis: { secondaryYMax: 10 } });
  assert.deepEqual(right.primary, plan.primary);
  assert.equal(right.secondary.max, 10);
  assert.ok(right.secondary.min < -3 && (-3 - right.secondary.min) / (10 - right.secondary.min) > 0.65);
  assert.deepEqual(
    planDualAxisCorridors({
      ...args,
      axis: { yMin: -25, yMax: 125, secondaryYMin: -5, secondaryYMax: 15 },
    }).secondary.ticks.at(-1),
    15,
  );
});

it("radar offsets follow rank on every spoke, preserving series order, ties and missing points", () => {
  for (const n of [3, 5, 8]) {
    const values = Array<number>(n).fill(70);
    const series = [{ values: values.map((v) => v + 1) }, { values }, { values, missing: [true] }];
    const result = planRadarLabelOffsets({ series, scale: { min: 0, max: 100 } });
    assert.equal(result[2]![0], undefined);
    for (let k = 0; k < n; k++) {
      const angle = -Math.PI / 2 + (2 * Math.PI * k) / n;
      const dot = (i: number) => result[i]![k]!.dx * Math.cos(angle) + result[i]![k]!.dy * Math.sin(angle);
      assert.ok(dot(1) < -0.08 && dot(0) <= 0 && dot(0) >= -0.02);
      if (k) assert.notDeepEqual(result[1]![k], result[2]![k]);
    }
  }
});

it("rounds to seconds before truncating the displayed minute", () => {
  for (const [value, expected] of [
    [0.7742351852, "18:34"],
    [0.7701428241, "18:29"],
    [0.799455787, "19:11"],
    [0.7932527778, "19:02"],
    [0.9999, "23:59"],
  ] as const) {
    for (const code of ["hh:mm", "h:mm"]) assert.equal(formatChartValueWithCode(value, code), expected);
  }
  assert.equal(formatChartValueWithCode(0.999999, "h:mm"), "0:00");
  assert.equal(formatChartValueWithCode(0.999999, "hh:mm"), "00:00");
  assert.equal(formatChartValueWithCode(0.999999, "hh:mm:ss"), "00:00:00");
  assert.equal(formatChartValueWithCode(0.9999, "hh:mm:ss"), "23:59:51");
});

it("missing cells do not supply a false zero to radar, line or combo axes", () => {
  for (const type of ["line", "radar"]) {
    const model = categoricalChartModel({
      data: {
        cols: ["X", "Y"],
        rows: [
          ["A", 82],
          ["B", null],
          ["C", 91],
        ],
      },
      series: [{ type }],
    });
    assert.ok(model.scale.min > 0);
  }
  for (const type of ["bar", "area"]) {
    const model = categoricalChartModel({
      data: {
        cols: ["X", "Y", "Z"],
        rows: [
          ["A", 10, 81],
          ["B", 20, null],
          ["C", 15, 82],
        ],
      },
      series: [{ type }, { type: "line", axis: "secondary" }],
    });
    const secondary = categoricalAxes(model, undefined).secondaryScale!;
    assert.ok(secondary.min > 70 && secondary.max >= 82);
  }
});

it("leaves a numeric data row intact when a group or leaf happens to match a column title", () => {
  const data = pasteChartTable("Group,Category,3\nQ,A,4", ["Category", "Amount"], [["A", 1]], ["P"]);
  assert.deepEqual(data?.categoryLevels, [
    ["Group", "Q"],
    ["Category", "A"],
  ]);
});

it("keeps outer radar labels off category names", () => {
  const offsets = planRadarLabelOffsets({
    series: [{ values: [94, 94, 94, 94] }, { values: [99, 99, 99, 99] }],
    scale: { min: 0, max: 100 },
  });
  assert.ok(offsets[1]![1]!.dx <= 0);
});

it("keeps the baseline and reserves headroom for narrow, time and percent axes", () => {
  for (const [yMin, peak] of [
    [0.99, 1],
    [0.65, 0.799],
    [0.5, 0.976],
    [0, 433.5],
  ] as const) {
    const input = {
      data: { cols: ["X", "Y"], rows: [["A", peak]] },
      axis: { yMin },
      series: [{ type: "bar" }],
    };
    const model = categoricalChartModel(input);
    assert.equal(model.scale.min, yMin);
    assert.ok(model.scale.max >= yMin + (peak - yMin) * 1.18);
    assert.equal(categoricalChartModel({ ...input, axis: { yMin, yMax: peak } }).scale.max, peak);
    if (peak === 1) assert.equal(categoricalChartModel({ ...input, labels: false }).scale.max, 1);
  }
  const plan = planDualAxisCorridors({
    primary: niceScale([0, 0.0977]),
    secondaryValues: [0.9951, 0.9809],
    axis: { yMin: 0, secondaryYMin: 0.8 },
  });
  assert.equal(plan.primary.min, 0);
  assert.equal(plan.secondary.min, 0.8);
  assert.ok(0.0977 / plan.primary.max <= 0.62);
  assert.ok((0.9809 - 0.8) / (plan.secondary.max - 0.8) > 0.66 && plan.secondary.max > 0.9951);
});

it("uses both vertical plot fractions, preserving title and top legend clearance", () => {
  const model = categoricalChartModel({
    series: [{ type: "bar" }],
    data: { cols: ["X", "Y"], rows: [["A", 40]] },
  });
  for (const [title, legend, minY] of [
    ["T", true, 0.25],
    ["", true, 0.17],
    ["T", false, 0.19],
    ["", false, 0.08],
  ] as const) {
    const { layout, density } = chartFrame(model, {
      bounds: [0, 0, 310, 420],
      title,
      legend: { show: legend, position: "top" },
      style: narrow.style,
    });
    const box = density!.plotManualLayout!;
    assert.ok(box.y >= minY && box.y + box.h <= 0.85);
    assert.equal(layout.plot.y, box.y * 420);
    assert.equal(layout.plot.h, box.h * 420);
  }
});

it("checks both box axes in addition to the radar edge normals", () => {
  assert.equal(intersectsRadarRing(4, 100, { x: 101, y: -5, w: 8, h: 10 }), false);
  assert.equal(intersectsRadarRing(4, 100, { x: -5, y: -109, w: 10, h: 8 }), false);
  assert.equal(intersectsRadarRing(5, 100, { x: -6, y: 81, w: 12, h: 5 }), false);
  assert.equal(intersectsRadarRing(5, 100, { x: -6, y: 79, w: 12, h: 5 }), true);
});

it("retains authored ends for close dual-axis points, near-top lines and locked clusters", () => {
  for (const [axis, values] of [
    [{ secondaryYMax: 0.1 }, [0.007099464, 0.000141809]],
    [{ yMax: 3.456, secondaryYMin: 0, secondaryYMax: 1.12 }, [0.987]],
    [{ yMin: 0, secondaryYMin: 0, secondaryYMax: 0.0035 }, [0.0015]],
    [{ yMax: 45750.4, secondaryYMin: 0.6, secondaryYMax: 1.81656 }, [0.75, 1.2]],
    [{ yMin: 0, yMax: 300000, secondaryYMin: -2, secondaryYMax: 3 }, [-0.06, 2.18]],
  ] as const) {
    const bounds: { yMin?: number; yMax?: number; secondaryYMin?: number; secondaryYMax?: number } = axis;
    const { primary, secondary } = planDualAxisCorridors({
      primary: niceScale([0, bounds.yMax ?? 8000]),
      secondaryValues: [...values],
      axis,
    });
    for (const [actual, expected] of [
      [primary.min, bounds.yMin],
      [primary.max, bounds.yMax],
      [secondary.min, bounds.secondaryYMin],
      [secondary.max, bounds.secondaryYMax],
    ])
      if (expected !== undefined) assert.equal(actual, expected);
  }
});

it("tightens only high positive line and area trends without overriding authored endpoints", () => {
  for (const type of ["line", "area", "bar"]) {
    const data = {
      cols: ["X", "Y"],
      rows: [
        ["A", 0.8738],
        ["B", 0.8885],
      ],
    };
    const source = { series: [{ type }], data };
    const { scale } = categoricalChartModel(source);
    assert.ok(scale.min < 0.8738 && scale.max > 0.8885);
    assert.equal(scale.min > 0.8, type !== "bar");
    const locked = categoricalChartModel({ ...source, axis: { yMin: 0.7, yMax: 1 } });
    assert.deepEqual([locked.scale.min, locked.scale.max], [0.7, 1]);
    data.rows[0]![1] = 0.2;
    assert.equal(categoricalChartModel(source).scale.min, 0);
  }
});

it("widens narrow stacked bars so inside white labels fit without spilling, and switches ink when still wider", () => {
  const plan = planBarChartDensity({
    chartWidthPx: 142.45,
    chartHeightPx: 201,
    grouping: "stacked",
    labels: true,
    gapWidth: 150,
    style: {
      scaleTextAndStrokes: false,
      autoPlotLayout: true,
      hideValueAxisLabelsWhenDataLabeled: true,
      dataLabelFontPt: 8,
      barGapWidth: 150,
    },
    series: [
      { values: [2393.46, 3789.29], formatCode: "#,##0.00" },
      { values: [500, 120], formatCode: "#,##0.00" },
    ],
  });
  const labelW = estimateInsideLabelWidth("3,789.29", 8);
  assert.ok((plan.barGapWidth ?? 150) < 100, `expected widened gapWidth < 100, got ${plan.barGapWidth}`);
  assert.ok(
    (plan.barWidthPx ?? 0) >= labelW + 2,
    `expected barWidthPx (${plan.barWidthPx}) >= labelW+2 (${labelW + 2})`,
  );
  assert.equal(insideSegmentLabelInk("#C00000", labelW, plan.barWidthPx!), "#FFFFFF");
  assert.equal(insideSegmentLabelInk("#C00000", labelW, 20), "#1F2329");
  assert.equal(insideSegmentLabelInk("#F2F2F2", labelW, 60), "#1F2329");
});

it("reserves full CJK title band and outEnd label headroom on short titled bar charts", () => {
  const element: ChartElement = {
    elementId: "short-bar",
    elementType: "chart",
    bounds: [188, 397, 126.55, 101.2],
    title: "业务规模",
    gapWidth: 200,
    axis: { yMin: 0 },
    legend: false,
    labels: true,
    data: {
      cols: ["类别", "2025年", "2026年"],
      rows: [["核心业务量（万笔）", 41.88, 42.37]],
    },
    series: [
      { type: "bar", name: "2025年", encode: { x: "类别", y: "2025年" } },
      { type: "bar", name: "2026年", encode: { x: "类别", y: "2026年" } },
    ],
  };
  const style: TemplateChartStyle = {
    ...narrow.style,
    scaleTextAndStrokes: false,
    nativeChartTitle: true,
    titleFontPt: 14,
    axisFontPt: 8,
    dataLabelFontPt: 8,
  };
  const frame = chartFrame(categoricalChartModel(element), {
    ...element,
    title: "业务规模",
    style,
  });
  assert.ok(frame.layout.plot.y >= 26, `expected plot.y >= 26, got ${frame.layout.plot.y}`);
  assert.ok(frame.scale!.max >= 58, `expected short column headroom max >= 58, got ${frame.scale!.max}`);
});

it("shifts a combo line label off a narrow dark bar edge and separates cross-magnitude lines", () => {
  const fadeStyle: TemplateChartStyle = {
    scaleTextAndStrokes: false,
    autoPlotLayout: true,
    hideValueAxisLabelsWhenDataLabeled: true,
    dataLabelFontPt: 8,
    barFillMode: "vertical-fade",
    barFadeBottomAlpha: 20000,
  };
  const straddle: ChartElement = {
    elementId: "combo_straddle_dark_bar",
    elementType: "chart",
    bounds: [0, 0, 267.9, 173],
    title: "各区域新增数同比变动",
    gapWidth: 55,
    axis: { yMin: 0, yMax: 1900, secondaryYMin: -3.2, secondaryYMax: 2 },
    legend: { show: true, position: "top" },
    labels: true,
    data: {
      cols: ["类别", "2025年", "2026年", "同比"],
      rows: [
        ["区域A", 122, 40, -0.67],
        ["区域B", 142, 173, 0.22],
        ["区域C", 541, 529, -0.02],
        ["区域D", 131, 74, -0.44],
        ["区域E", 1511, 703, -0.53],
        ["区域F", 403, 122, -0.7],
        ["区域G", 48, 120, 1.5],
      ],
    },
    series: [
      { type: "bar", name: "2025年", fill: "#6B6B6B" },
      { type: "bar", name: "2026年", fill: "#C00000" },
      { type: "line", name: "同比", fill: "#44546A", axis: "secondary", formatCode: "0%", labelColor: "#44546A" },
    ],
  };
  const sFrame = chartFrame(categoricalChartModel(straddle), {
    ...straddle,
    title: "各区域新增数同比变动",
    style: fadeStyle,
  });
  assert.equal(sFrame.barCollisions + sFrame.lineCollisions, 0);
  const hk = sFrame.labelPlan[2]![4]!;
  assert.ok(!hk.overflow && hk.dx >= 7 && hk.dx <= 10 && hk.dy === 0);

  const crossMag: ChartElement = {
    elementId: "combo_cross_magnitude",
    elementType: "chart",
    bounds: [0, 0, 269.3, 262.6],
    title: "服务工单统计",
    gapWidth: 200,
    legend: { show: true, position: "top" },
    labels: true,
    data: {
      cols: ["类别", "总量", "占比", "发生率"],
      rows: [
        ["2025年", 3998.67, 0.007099464, 0.000141809],
        ["2026年", 4015.33, 0.007468234, 0.000192946],
      ],
    },
    series: [
      { type: "bar", name: "总量", fill: "#C00000", pointColors: ["#BFBFBF", "#C00000"] },
      { type: "line", name: "占比", fill: "#404040", axis: "secondary", formatCode: "0.00%", lineStyle: "dotted" },
      { type: "line", name: "发生率", fill: "#BFBFBF", axis: "secondary", formatCode: "0.00%" },
    ],
  };
  const cFrame = chartFrame(categoricalChartModel(crossMag), {
    ...crossMag,
    title: "服务工单统计",
    style: fadeStyle,
  });
  assert.equal(cFrame.barCollisions + cFrame.lineCollisions, 0);
  for (const p of cFrame.labelPlan.flat()) {
    assert.ok(!p.overflow && p.dx === 0 && p.dy === 0 && p.flip === undefined);
  }
  const barY = cFrame.labelPlan[0]![0]!.y;
  const lowLineY = cFrame.labelPlan[2]![0]!.y;
  const highLineY = cFrame.labelPlan[1]![0]!.y;
  assert.ok(highLineY < lowLineY - 20 && lowLineY < barY - 20);
  assert.equal(cFrame.labelPlan[1]![0]!.text, "0.71%");
  assert.equal(cFrame.labelPlan[2]![0]!.text, "0.01%");
});
