import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import YAML from "yaml";
import {
  canonicalEditElementsIssues,
  canonicalWritePageIssues,
  categoricalChartModel,
  categoryGroups,
  chartLayout,
  chartEditData,
  createEmptyProject,
  listComposedPage,
  loadProject,
  saveProject,
  writePageJsonSchema,
  type ChartElement,
} from "./index.js";

const levels = [
  ["North", "North", "South", "North"],
  ["Q1", "Q2", "Q1", "Q3"],
];

test("changing a value to equal another Q1 never moves its parent", () => {
  const chart = fixture();
  const rows = chart.data.rows.map((row) => [...row]);
  rows[0]![0] = rows[2]![0]!;
  assert.deepEqual(chartEditData({ cols: chart.data.cols, rows }, chart).categoryLevels, levels);
});
function fixture(): ChartElement {
  return {
    elementId: "chart",
    elementType: "chart",
    bounds: [40, 40, 500, 240],
    data: {
      cols: ["Count", "Quarter"],
      rows: [
        [2, "Q1"],
        [3, "Q2"],
        [1, "Q1"],
        [5, "Q3"],
      ],
      categoryLevels: structuredClone(levels),
    },
    series: [{ type: "bar", encode: { x: "Quarter", y: "Count" } }],
  };
}

test("categoryLevels follows the encoded category even for a horizontal bar", () => {
  const chart = fixture();
  for (const horizontal of [false, true]) {
    if (horizontal) chart.series[0]!.encode = { x: "Count", y: "Quarter" };
    assert.deepEqual(canonicalWritePageIssues({ id: "page", elements: [chart] }), []);
    const model = categoricalChartModel(chart);
    assert.equal(model.orientation, horizontal ? "horizontal" : "vertical");
    assert.deepEqual(model.categories, levels[1]);
    assert.deepEqual(model.categoryLevels, levels);
    assert.deepEqual(categoryGroups(model.categoryLevels![0]!), [
      { label: "North", start: 0, end: 2 },
      { label: "South", start: 2, end: 3 },
      { label: "North", start: 3, end: 4 },
    ]);
  }
  delete chart.data.categoryLevels;
  assert.ok(!Object.hasOwn(categoricalChartModel(chart), "categoryLevels"));
  assert.deepEqual(canonicalWritePageIssues({ id: "page", elements: [chart] }), []);
});

test("legacy grouped edits keep the encoded category and reject ambiguous row changes", () => {
  const chart = fixture();
  chart.series[0]!.encode = { x: "Count", y: "Quarter" };
  const data = {
    cols: chart.data.cols,
    rows: [
      [null, "A"],
      [0, "B"],
      [4, "C"],
      [7, "D"],
    ],
  };
  assert.deepEqual(chartEditData(data, chart), {
    ...data,
    categoryLevels: [levels[0], ["A", "B", "C", "D"]],
  });
  assert.throws(() => chartEditData({ ...data, rows: data.rows.slice(1) }, chart), /categoryLevels/);
});

test("clearing all observations keeps grouped years and horizontal labels on their original axes", () => {
  for (const horizontal of [false, true]) {
    const chart = fixture();
    chart.series[0]!.encode = horizontal ? { x: "Count", y: "Quarter" } : { x: "Quarter", y: "Count" };
    const labels = horizontal ? ["A", "B", "C", "D"] : ["2022", "2023", "2024", "2025"];
    chart.data.rows = labels.map((label) => [null, label]);
    chart.data.categoryLevels = [levels[0]!, labels];
    const model = categoricalChartModel(chart);
    assert.equal(model.orientation, horizontal ? "horizontal" : "vertical");
    assert.deepEqual(model.categories, labels);
    assert.deepEqual(model.series[0]!.missing, [true, true, true, true]);
    assert.deepEqual(canonicalWritePageIssues({ id: "page", elements: [chart] }), []);
  }
});

test("provider schema publishes grouped category arrays and write/edit reject malformed levels", () => {
  assert.match(
    JSON.stringify(writePageJsonSchema()),
    /"categoryLevels":\{"type":"array","items":\{"type":"array","items":\{"type":"string"\}/,
  );
  for (const categoryLevels of [
    null,
    "Q",
    [],
    [levels[0]],
    [...levels, levels[1], levels[1]],
    [[], levels[1]],
    [levels[0], ["Q1", "Q2", "Q1", 3]],
    [levels[0], ["Q1", "Q2", "Q1", "Q4"]],
    levels.slice().reverse(),
  ]) {
    const chart = fixture();
    const elements = [{ ...chart, data: { ...chart.data, categoryLevels } }];
    assert.match(canonicalWritePageIssues({ id: "page", elements }).join(), /categoryLevels/);
    assert.match(
      canonicalEditElementsIssues({
        pageId: "page",
        elements,
        expectedPageSha256: "a".repeat(64),
      }).join(),
      /categoryLevels/,
    );
  }
});

test("YAML chart format codes retain their lexical precision and alignment placeholder", (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chart-formats-"));
  ctx.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = createEmptyProject(dir);
  const chart = fixture();
  chart.series[0]!.formatCode = "0.00";
  listComposedPage(project, "pages/one.page", { elements: [chart] });
  saveProject(project);
  const file = path.join(dir, "pages/one.page");
  const source = fs.readFileSync(file, "utf8");
  for (const format of ["0.00", "0.00_", "0", "0.###"]) {
    fs.writeFileSync(file, source.replace('formatCode: "0.00"', "formatCode: " + format));
    const loaded = loadProject(dir);
    assert.equal((loaded.pages[0]!.page.elements[0] as ChartElement).series[0]!.formatCode, format);
    saveProject(loaded);
    assert.equal((loadProject(dir).pages[0]!.page.elements[0] as ChartElement).series[0]!.formatCode, format);
  }
});

test("YAML round-trip preserves levels, rejects malformed files and validates all pages before saving", (ctx) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "categories-"));
  ctx.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = createEmptyProject(dir);
  const chart = fixture();
  listComposedPage(project, "pages/first.page", { elements: [] });
  listComposedPage(project, "pages/second.page", { elements: [chart] });
  saveProject(project);
  const first = path.join(dir, "pages/first.page");
  const second = path.join(dir, "pages/second.page");
  const initial = [first, second].map((file) => fs.readFileSync(file, "utf8"));
  assert.deepEqual(loadProject(dir).pages[1]!.page.elements, [chart]);
  project.pages[0]!.page.notes = "pending";
  for (const invalid of [[[], levels[1]], [levels[0], [1, 2, 3, 4]], levels.slice().reverse()]) {
    Object.assign(chart.data, { categoryLevels: invalid });
    assert.throws(() => saveProject(project), /second.page: elements\[0\].data.categoryLevels/);
    assert.deepEqual(
      [first, second].map((file) => fs.readFileSync(file, "utf8")),
      initial,
    );
    fs.writeFileSync(second, YAML.stringify({ elements: [chart] }));
    assert.throws(() => loadProject(dir), /categoryLevels/);
    fs.writeFileSync(second, initial[1]!);
  }
});

test("an extra row fits between the plot, negative labels, bottom legend and X title", () => {
  const options = {
    legend: { show: true, position: "bottom" as const },
    legendItems: ["Count", "Rate"],
    widestTickLabel: "1,000",
    categoryCount: 4,
    axis: { x: "Quarter" },
    reserveBelowLabel: true,
  };
  const bounds = { w: 360, h: 180 };
  const flat = chartLayout(bounds, options);
  const grouped = chartLayout(bounds, { ...options, categoryLevels: levels });
  const { plot, categoryBand, legend, axisTitleX } = grouped;
  assert.ok(categoryBand && legend && axisTitleX);
  assert.ok(categoryBand.h >= flat.categoryBand!.h + 14);
  assert.ok(plot.y + plot.h + 14 <= categoryBand.y);
  assert.ok(categoryBand.y + categoryBand.h < legend.area.y);
  assert.ok(legend.area.y + legend.area.h < axisTitleX.y);
});

test("parentless grouped edits match numeric signatures before in-place changes", () => {
  const chart = fixture();
  const cols = ["Category", "X", "Y"];
  const rows = [
    ["Other", 8, 7],
    ["Shared", 394, 396],
    ["B", 1, 2],
    ["Shared", 19, 23],
    ["B", 3, 4],
  ];
  chart.series = [{ type: "bar", encode: { x: "Category", y: "X" } }];
  chart.data = {
    cols,
    rows,
    categoryLevels: [["P", "Q", "Q", "R", "R"], rows.map((r) => String(r[0]))],
  };
  const edit = (next: typeof rows) => chartEditData({ cols, rows: next }, chart).categoryLevels?.[0];
  assert.deepEqual(edit([["Shared", "19", "23"], rows[0]!, rows[2]!, ["Shared", 20, 99], rows[4]!]), [
    "R",
    "P",
    "Q",
    "Q",
    "R",
  ]);
  assert.deepEqual(edit([["Shared", 88, 88], rows[3]!, rows[2]!, rows[0]!, rows[4]!]), ["Q", "R", "Q", "P", "R"]);
  assert.deepEqual(edit([rows[0]!, ["Shared", 9, 5], rows[2]!, ["Shared", 8, 6], rows[4]!]), ["P", "Q", "Q", "R", "R"]);
  assert.throws(
    () => edit([["Shared", 1, 1], rows[0]!, ["Shared", 2, 2], rows[2]!, rows[4]!]),
    /重排行请保留父级分组列/,
  );
});

test("chart gapWidth is bounded in both schema and YAML, and survives a three-level round trip", (ctx) => {
  const chart = fixture();
  chart.data.categoryLevels!.unshift(["A", "A", "B", "B"]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chart-spacing-"));
  ctx.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = createEmptyProject(root);
  listComposedPage(project, "pages/a.page", { elements: [chart] });
  for (const gapWidth of [0, 255.5, 500]) {
    chart.legend = { position: gapWidth ? "topRight" : "tr" };
    chart.gapWidth = gapWidth;
    assert.deepEqual(canonicalWritePageIssues({ id: "p", elements: [chart] }), []);
    saveProject(project);
    assert.deepEqual(loadProject(root).pages[0]?.page.elements[0], chart);
  }
  for (const invalid of [-1, 501, Infinity, NaN, "200", null]) {
    Object.assign(chart, { gapWidth: invalid });
    assert.match(canonicalWritePageIssues({ id: "p", elements: [chart] }).join(), /gapWidth/);
    assert.throws(() => saveProject(project), /gapWidth/);
    fs.writeFileSync(path.join(root, "pages/a.page"), YAML.stringify({ elements: [chart] }));
    assert.throws(() => loadProject(root), /gapWidth/);
  }
});
