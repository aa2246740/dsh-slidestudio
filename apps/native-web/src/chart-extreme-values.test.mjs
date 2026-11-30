import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import * as chartRuntime from "@open-slidestudio/pptd-v2";
import { configureChartRuntime, paintChartSvg } from "../public/chart-paint.js";

// Extreme values never overflow a chart: stacked totals saturate, percent shares are scaled by the category's
// largest magnitude, and a huge secondary tick text cannot push the plot out of the chart.
configureChartRuntime(chartRuntime);
/** @import { ChartRenderElement } from "../public/chart-paint.js" */
const WIDTH = 700;
const HEIGHT = 300;
const context = { elements: [], backgroundCss: "#ffffff", focusRow: -1 };

/** @param {Partial<ChartRenderElement>} overrides @returns {ChartRenderElement} */
function chart(overrides) {
  return {
    id: "chart-extremes",
    type: "chart",
    bounds: [0, 0, WIDTH, HEIGHT],
    rotation: 0,
    opacity: 1,
    chartTitle: "",
    chartLabels: false,
    chartLegend: true,
    chartAxis: {},
    chartColors: ["#D97757", "#467343"],
    ...overrides,
  };
}

/** @param {string} markup */
function mount(markup) {
  const dom = new JSDOM("<!doctype html><body></body>");
  const host = dom.window.document.createElement("div");
  host.innerHTML = markup;
  return host;
}

/** @type {NonNullable<ChartRenderElement["chartSeries"]>} */
const twoBars = [
  { type: "bar", name: "A", encode: { x: "Quarter", y: "A" } },
  { type: "bar", name: "B", encode: { x: "Quarter", y: "B" } },
];

/** @param {"stacked" | "percentStacked"} grouping */
function extremeStack(grouping) {
  const markup = paintChartSvg(
    chart({
      chartGrouping: grouping,
      chartData: {
        cols: ["Quarter", "A", "B"],
        rows: [
          ["Q1", 1e308, 1e308],
          ["Q2", Number.MAX_VALUE, Number.MAX_VALUE],
        ],
      },
      chartSeries: twoBars,
    }),
    context,
  );
  assert.doesNotMatch(markup, /NaN|Infinity/, grouping);
  const segments = [...mount(markup).querySelectorAll("rect[data-chart-segment]")];
  for (const rect of segments) {
    for (const name of ["x", "y", "width", "height"]) {
      const value = Number(rect.getAttribute(name));
      assert.ok(
        Number.isFinite(value) && value >= 0 && value <= Math.max(WIDTH, HEIGHT),
        `${grouping} ${name}=${value}`,
      );
    }
  }
  return segments;
}

test("a stack of two 1e308 (or two Number.MAX_VALUE) values paints two equal, non-empty segments", () => {
  const segments = extremeStack("stacked");
  assert.equal(segments.length, 4, "every segment is painted");
  for (const category of ["0", "1"]) {
    const heights = segments
      .filter((rect) => rect.getAttribute("data-category") === category)
      .map((rect) => Number(rect.getAttribute("height")));
    assert.equal(heights.length, 2, `category ${category} keeps both segments`);
    assert.ok(heights[0] > 0 && Math.abs(heights[0] - heights[1]) < 0.01, `category ${category} 1:1: ${heights}`);
  }
});

test("an overflowing negative stack mirrors the positive one and a fitting stack keeps exact positions", () => {
  const markup = paintChartSvg(
    chart({
      chartGrouping: "stacked",
      chartData: {
        cols: ["Quarter", "A", "B"],
        rows: [
          ["Q1", -Number.MAX_VALUE, -Number.MAX_VALUE],
          ["Q2", 1e308, 1e307],
        ],
      },
      chartSeries: twoBars,
    }),
    context,
  );
  assert.doesNotMatch(markup, /NaN|Infinity/);
  const segments = [...mount(markup).querySelectorAll("rect[data-chart-segment]")];
  const heights = (/** @type {string} */ category) =>
    segments
      .filter((rect) => rect.getAttribute("data-category") === category)
      .map((rect) => Number(rect.getAttribute("height")));
  const [first, second] = heights("0");
  assert.ok(first > 0 && Math.abs(first - second) < 0.01, `negative halves: ${heights("0")}`);
  // 1e308 + 1e307 fits a double: the 10:1 ratio is kept exactly.
  const [big, small] = heights("1");
  assert.ok(small > 0 && Math.abs(big / small - 10) < 0.01, `fitting stack ratio: ${heights("1")}`);
});

test("a percent stack of two 1e308 values splits each category into two equal halves", () => {
  const segments = extremeStack("percentStacked");
  assert.equal(segments.length, 4, "every segment is painted");
  for (const category of ["0", "1"]) {
    const heights = segments
      .filter((rect) => rect.getAttribute("data-category") === category)
      .map((rect) => Number(rect.getAttribute("height")));
    assert.equal(heights.length, 2);
    assert.ok(heights[0] > 0 && Math.abs(heights[0] - heights[1]) < 0.01, `equal halves: ${heights}`);
  }
});

test("a combo secondary axis spanning ±1e308 keeps its line and ticks inside the chart width", () => {
  for (const [low, high] of [
    [-1e308, 1e308],
    [-Number.MAX_VALUE, Number.MAX_VALUE],
  ]) {
    const markup = paintChartSvg(
      chart({
        chartData: {
          cols: ["Quarter", "A", "B", "Trend"],
          rows: [
            ["Q1", 60, 30, low],
            ["Q2", 40, 20, high],
          ],
        },
        chartSeries: [
          ...twoBars,
          { type: "line", name: "Trend", axis: "secondary", encode: { x: "Quarter", y: "Trend" } },
        ],
      }),
      context,
    );
    const host = mount(markup);
    const line = host.querySelector("polyline");
    assert.ok(line, "the secondary line is painted");
    const points = String(line.getAttribute("points"))
      .trim()
      .split(/\s+/)
      .map((pair) => pair.split(",").map(Number));
    for (const [x, y] of points) {
      assert.ok(x >= 0 && x <= WIDTH, `[${low}, ${high}] line x=${x} inside ${WIDTH}`);
      assert.ok(y >= 0 && y <= HEIGHT, `[${low}, ${high}] line y=${y} inside ${HEIGHT}`);
    }
    const ticks = [...host.querySelectorAll("[data-chart-secondary-tick]")];
    assert.ok(ticks.length > 1, "secondary ticks are painted");
    for (const tick of ticks) {
      const x = Number(tick.getAttribute("x"));
      const text = String(tick.textContent);
      assert.ok(x >= 0 && x < WIDTH, `secondary tick starts inside the chart: ${x}`);
      assert.match(text, /^(0|[−+]?\d(\.\d{1,2})?e[+-]\d+)$/, `compact tick text: ${text}`);
      const right = x + chartRuntime.measureChartText(text, chartRuntime.CHART_TEXT_PX.tick);
      assert.ok(right <= WIDTH, `[${low}, ${high}] tick "${text}" ends at ${right} inside ${WIDTH}`);
    }
    for (const rect of host.querySelectorAll("rect")) {
      const x = Number(rect.getAttribute("x") || 0);
      assert.ok(x >= 0 && x + Number(rect.getAttribute("width") || 0) <= WIDTH, `bar inside the chart: ${x}`);
    }
  }
});
