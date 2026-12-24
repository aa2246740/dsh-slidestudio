import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import * as chartRuntime from "@open-slidestudio/pptd-v2";
import { configureChartRuntime, paintChartSvg } from "../public/chart-paint.js";

// Combo value labels: surface halo instead of opaque stickers, shared overlap avoidance, and a
// secondary axis whose ticks sit on the primary gridlines.
configureChartRuntime(chartRuntime);
/** @import { ChartRenderElement } from "../public/chart-paint.js" */
const { CHART_TEXT_PX, measureChartText } = chartRuntime;

/** @param {Partial<ChartRenderElement>} overrides @returns {ChartRenderElement} */
function chart(overrides) {
  return {
    id: "chart-combo-labels",
    type: "chart",
    bounds: [0, 0, 480, 300],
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

const context = { elements: [], backgroundCss: "#ffffff", focusRow: -1 };

const comboData = {
  cols: ["Quarter", "A", "B", "Trend"],
  rows: [
    ["Q1", 60, 30, 20],
    ["Q2", 40, 20, 10],
  ],
};
/** @type {NonNullable<ChartRenderElement["chartSeries"]>} */
const comboSeries = [
  { type: "bar", name: "A", encode: { x: "Quarter", y: "A" } },
  { type: "bar", name: "B", encode: { x: "Quarter", y: "B" } },
  { type: "line", name: "Trend", axis: "secondary", encode: { x: "Quarter", y: "Trend" } },
];

/** @param {Element[]} labels */
function assertNoOverlap(labels) {
  const boxes = labels.map(labelBox);
  boxes.forEach((box, index) => {
    for (const other of boxes.slice(index + 1)) {
      const overlap =
        box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom;
      assert.ok(!overlap, `labels ${JSON.stringify(box)} and ${JSON.stringify(other)} overlap`);
    }
  });
}

test("a combo puts every secondary tick on a primary gridline and halos its labels on the surface", () => {
  const host = mount(
    paintChartSvg(
      chart({
        chartAxis: { yMin: 0, yMax: 12.5, secondaryYMin: 0, secondaryYMax: 2.5 },
        chartLabels: true,
        chartData: {
          cols: ["Quarter", "A", "B", "Trend"],
          rows: [
            ["Q1", 12, 8, 2],
            ["Q2", 10, 7, 1.3],
          ],
        },
        chartSeries: comboSeries,
        chartColors: ["#1F2937", "#14355C", "#E64C2E"],
      }),
      context,
    ),
  );
  const ticks = [...host.querySelectorAll("[data-chart-secondary-tick]")];
  // Primary 0..12.5 by 2.5 has five intervals, so the secondary axis has five too: 0..2.5 by 0.5.
  assert.deepEqual(
    ticks.map((tick) => tick.textContent),
    ["0.0", "0.5", "1.0", "1.5", "2.0", "2.5"],
  );
  const gridYs = [...host.querySelectorAll("line")].map((line) => Number(line.getAttribute("y1")));
  for (const tick of ticks) {
    const y = Number(tick.getAttribute("y")) - 3;
    assert.ok(
      gridYs.some((grid) => Math.abs(grid - y) < 1e-6),
      `secondary ${tick.textContent} on a gridline`,
    );
  }
  const labels = [...host.querySelectorAll("[data-chart-value-label]")];
  assert.ok(labels.some((label) => label.textContent === "12"));
  assert.ok(labels.some((label) => label.textContent === "1.3"));
  assert.equal(host.querySelectorAll('rect[fill="#FFFFFF"]').length, 0, "no opaque label stickers");
  for (const label of labels) {
    assert.equal(label.getAttribute("fill"), "#1F2937");
    assert.match(String(label.getAttribute("style")), /paint-order:stroke;stroke:#FFFFFF;stroke-width:3.5px/);
  }
});

/** Text box of a value label, as the painter reserves it. @param {Element} label */
function labelBox(label) {
  const x = Number(label.getAttribute("x"));
  const y = Number(label.getAttribute("y"));
  const half = measureChartText(String(label.textContent), CHART_TEXT_PX.dataLabel) / 2;
  return { left: x - half, right: x + half, top: y - CHART_TEXT_PX.dataLabel * 0.8, bottom: y + 1 };
}

test("combo value labels never overlap: a colliding label moves or is dropped", () => {
  const host = mount(
    paintChartSvg(
      chart({
        bounds: [0, 0, 360, 240],
        chartLabels: true,
        chartData: {
          cols: ["Year", "Revenue", "Margin"],
          rows: [
            ["2023", 1200, 0.82],
            ["2024", 1180, 0.8],
            ["2025", 1210, 0.84],
            ["2026", 1190, 0.81],
          ],
        },
        chartSeries: [
          { type: "bar", name: "Revenue", encode: { x: "Year", y: "Revenue" } },
          { type: "line", name: "Margin", axis: "secondary", encode: { x: "Year", y: "Margin" } },
        ],
      }),
      context,
    ),
  );
  const labels = [...host.querySelectorAll("[data-chart-value-label]")];
  assert.ok(
    labels.some((label) => label.textContent === "1,200"),
    "the bar label keeps its spot",
  );
  assertNoOverlap(labels);
});

test("stacked combo segment labels join the same overlap check and keep the surface halo", () => {
  const host = mount(
    paintChartSvg(
      chart({ chartGrouping: "stacked", chartLabels: true, chartData: comboData, chartSeries: comboSeries }),
      context,
    ),
  );
  const labels = [...host.querySelectorAll("[data-chart-value-label]")];
  assert.ok(
    labels.some((label) => label.textContent === "60"),
    "segment label",
  );
  assert.ok(
    labels.some((label) => label.textContent === "20"),
    "line label",
  );
  for (const label of labels) assert.match(String(label.getAttribute("style")), /paint-order:stroke/);
  assertNoOverlap(labels);
});

test("combo labels on a dark surface take light ink with a dark halo", () => {
  const host = mount(
    paintChartSvg(chart({ chartLabels: true, chartData: comboData, chartSeries: comboSeries }), {
      ...context,
      backgroundCss: "#0B2A3A",
    }),
  );
  const labels = [...host.querySelectorAll("[data-chart-value-label]")];
  assert.ok(labels.length > 0);
  for (const label of labels) {
    assert.equal(label.getAttribute("fill"), "#F8FAFC");
    assert.match(String(label.getAttribute("style")), /stroke:#0F172A/);
  }
});

test("a combo whose secondary axis spans ±1e308 or ±Number.MAX_VALUE paints finite coordinates", () => {
  for (const [low, high] of [
    [-1e308, 1e308],
    [-Number.MAX_VALUE, Number.MAX_VALUE],
  ]) {
    const markup = paintChartSvg(
      chart({
        chartLabels: true,
        chartData: {
          cols: ["Quarter", "A", "B", "Trend"],
          rows: [
            ["Q1", 60, 30, low],
            ["Q2", 40, 20, high],
          ],
        },
        chartSeries: comboSeries,
      }),
      context,
    );
    assert.doesNotMatch(markup, /NaN|Infinity/, `secondary span [${low}, ${high}]`);
    const host = mount(markup);
    const ticks = [...host.querySelectorAll("[data-chart-secondary-tick]")];
    assert.ok(ticks.length >= 2, "the secondary axis keeps its ticks");
    for (const tick of ticks) assert.ok(Number.isFinite(Number(tick.getAttribute("y"))));
    const line = host.querySelector("polyline, path[d]");
    assert.ok(line, "the secondary line is painted");
  }
});

test("an unlocked dual-axis combo separates bars into the lower corridor and the secondary line above", () => {
  const host = mount(
    paintChartSvg(
      chart({
        chartLabels: true,
        chartData: {
          cols: ["Quarter", "A", "B", "Trend"],
          rows: [
            ["Q1", 12, 8, 2],
            ["Q2", 10, 7, 1.3],
          ],
        },
        chartSeries: comboSeries,
      }),
      context,
    ),
  );
  const bars = [...host.querySelectorAll("rect")].filter((rect) => Number(rect.getAttribute("width")) > 12);
  assert.equal(bars.length, 4);
  const minBarTop = Math.min(...bars.map((rect) => Number(rect.getAttribute("y"))));
  const linePoints = String(host.querySelector("polyline")?.getAttribute("points") || "")
    .trim()
    .split(/\s+/)
    .map((pair) => Number(pair.split(",")[1]));
  assert.equal(linePoints.length, 2);
  assert.ok(Math.max(...linePoints) < minBarTop, "unlocked secondary line stays above primary bars");
});
