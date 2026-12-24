import assert from "node:assert/strict";
import { test } from "node:test";
import * as chartRuntime from "@open-slidestudio/pptd-v2";
import { configureChartRuntime, paintChartSvg } from "../public/chart-paint.js";

configureChartRuntime(chartRuntime);

/** @param {Record<string, unknown>} overrides */
const base = (overrides) =>
  /** @type {any} */ ({
    id: "chart-null-test",
    type: "chart",
    bounds: [0, 0, 420, 220],
    rotation: 0,
    opacity: 1,
    chartTitle: "",
    chartLabels: true,
    chartLegend: false,
    ...overrides,
  });

const emptyPage = { elements: [], backgroundCss: "#FFFFFF", focusRow: -1 };

test("small ranges, clipped radar values and single area observations remain visible and finite", () => {
  /** @param {string} type @param {(number|null)[]} values @param {Record<string, number>} [chartAxis] */
  const chart = (type, values, chartAxis) =>
    paintChartSvg(
      base({
        chartLabels: false,
        chartData: { cols: ["x", "v"], rows: values.map((value, i) => ["q" + i, value]) },
        chartSeries: [{ type }],
        chartAxis,
      }),
      emptyPage,
    );
  const tiny = chart("line", [0, 1e-11, 2e-11]);
  const y = Array.from(tiny.matchAll(/<circle [^>]*cy="([^"]+)"/g), (match) => Number(match[1]));
  assert.ok(Math.max(...y) - Math.min(...y) > 120);
  assert.equal((chart("area", [10, null, 20]).match(/<circle\b/g) ?? []).length, 2);
  const rings = Array.from(chart("radar", [0, 1, 3]).matchAll(/data-chart-grid points="[^,]+,([^ ]+)/g), (match) =>
    Number(match[1]),
  );
  assert.equal(rings.length, 4);
  assert.ok(Math.abs(rings[0] - rings[1] - (rings[0] - rings[3]) / 3) < 0.01);
  assert.doesNotMatch(chart("radar", [0, 1, Number.MAX_VALUE], { yMin: 0, yMax: 10 }), /Infinity|NaN/);
});

test("stacked bar+line chart skips missing bar segments and splits line polylines", () => {
  const svg = paintChartSvg(
    base({
      chartGrouping: "stacked",
      chartData: {
        cols: ["Cat", "Bar", "Rate"],
        rows: [
          ["A", 10, 5],
          ["B", null, null],
          ["C", 20, 12],
          ["D", 15, 18],
        ],
      },
      chartSeries: [
        { type: "bar", name: "Bar", encode: { x: "Cat", y: "Bar" } },
        { type: "line", name: "Rate", encode: { x: "Cat", y: "Rate" } },
      ],
    }),
    emptyPage,
  );

  assert.equal((svg.match(/data-chart-segment/g) ?? []).length, 3);
  assert.doesNotMatch(svg, /data-category="1"/);
  assert.equal((svg.match(/<circle\b/g) ?? []).length, 3);
  assert.equal((svg.match(/<polyline\b/g) ?? []).length, 1);
  assert.doesNotMatch(svg, /text-anchor="middle"[^>]*>0<\/text>/);
});

test("radar chart omits missing spokes instead of closing polygon through zero", () => {
  const svg = paintChartSvg(
    base({
      chartData: {
        cols: ["Dim", "Score"],
        rows: [
          ["A", 80],
          ["B", null],
          ["C", 90],
          ["D", 70],
        ],
      },
      chartSeries: [{ type: "radar", name: "Score", encode: { x: "Dim", y: "Score" } }],
      chartAxis: { yMin: 0, yMax: 100 },
    }),
    emptyPage,
  );

  assert.doesNotMatch(svg, /<polygon data-chart-series=/);
  assert.equal((svg.match(/<polyline data-chart-series="0"/g) ?? []).length, 1);
  assert.match(svg, />80<\/text>/);
  assert.match(svg, />90<\/text>/);
  assert.match(svg, />70<\/text>/);
  assert.doesNotMatch(svg, /text-anchor="middle"[^>]*>0<\/text>/);
});

test("area chart splits polygons across missing slots without bridging nulls", () => {
  const svg = paintChartSvg(
    base({
      chartData: {
        cols: ["Cat", "Val"],
        rows: [
          ["A", 10],
          ["B", 20],
          ["C", null],
          ["D", 15],
          ["E", 25],
        ],
      },
      chartSeries: [{ type: "area", name: "Val", encode: { x: "Cat", y: "Val" } }],
    }),
    emptyPage,
  );

  assert.equal((svg.match(/<polygon\b/g) ?? []).length, 2);
});
