import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import JSZip from "jszip";
import { createEmptyProject, listComposedPage, saveProject, type ChartElement } from "@open-slidestudio/pptd-v2";
import { exportChartParts } from "./export-chart-support.js";
import { exportProjectToPptx } from "./export-pptd.js";
import { readChartValues } from "./export-ooxml-chart-series.js";
import { directChildren, findChild, makeEl } from "./export-ooxml-style-xml.js";

function trend(type: string): ChartElement {
  return {
    elementType: "chart",
    elementId: "trend",
    bounds: [30, 60, 500, 260],
    series: [{ type, name: "Units", encode: { x: "Quarter", y: "Units" } }],
    data: {
      cols: ["Quarter", "Units", "Rate", "Forecast"],
      rows: [
        ["Q1", 3, 0.1, 4],
        ["Q2", 5, 0.2, 8],
        ["Q1", 6, 0.3, 9],
        ["Q2", 8, 0.4, 11],
      ],
      categoryLevels: [
        ["A&B", "A&B", "<East>", "A&B"],
        ["Q1", "Q2", "Q1", "Q2"],
      ],
    },
    legend: { position: "bottom" },
  };
}

function checkAxis(xml: string, axes: number, series: number) {
  const categoryAxes = [...xml.matchAll(/<c:catAx>[\s\S]*?<\/c:catAx>/g)];
  assert.equal(categoryAxes.length, axes);
  for (const [axis] of categoryAxes) {
    assert.equal(directChildren(axis).at(-1)?.xml, '<c:noMultiLvlLbl val="0"/>');
    assert.equal(axis.match(/<c:noMultiLvlLbl/g)?.length, 1);
  }
  const parts = [...xml.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)];
  assert.equal(parts.length, series);
  for (const [index, [part]] of parts.entries()) {
    const category = findChild(part, "cat")!;
    assert.deepEqual(
      directChildren(category.xml).map((child) => child.localName),
      ["multiLvlStrRef"],
    );
    const reference = directChildren(findChild(category.xml, "multiLvlStrRef")!.xml);
    assert.deepEqual(
      reference.map((child) => child.localName),
      ["f", "multiLvlStrCache"],
    );
    assert.equal(reference[0]!.xml, "<c:f>Sheet1!$A$2:$B$5</c:f>");
    const cache = directChildren(reference[1]!.xml);
    assert.deepEqual(
      cache.map((child) => child.localName),
      ["ptCount", "lvl", "lvl"],
    );
    assert.equal(cache[0]!.xml, '<c:ptCount val="4"/>');
    const points = (level: string) => directChildren(level).map((child) => child.xml);
    const point = (label: string, row: number) => `<c:pt idx="${row}"><c:v>${label}</c:v></c:pt>`;
    assert.deepEqual(points(cache[1]!.xml), ["Q1", "Q2", "Q1", "Q2"].map(point));
    assert.deepEqual(points(cache[2]!.xml), [point("A&amp;B", 0), point("&lt;East&gt;", 2), point("A&amp;B", 3)]);
    const column = ["C", "D", "E"][index]!;
    assert.ok(findChild(part, "tx")!.xml.includes(`Sheet1!$${column}$1`));
    assert.ok(findChild(part, "val")!.xml.includes(`Sheet1!$${column}$2:$${column}$5`));
  }
}

test("scatter axes use value-axis children and preserve units on both axes", async () => {
  const scatter = trend("scatter");
  delete scatter.data.categoryLevels;
  scatter.series = [{ type: "scatter", encode: { x: "Units", y: "Rate" } }];
  const [xml] = await exportChartParts([scatter]);
  const axes = xml!.match(/<c:valAx>[\s\S]*?<\/c:valAx>/g) ?? [];
  assert.equal(axes.length, 2);
  for (const axis of axes) {
    assert.doesNotMatch(axis, /<c:(?:auto|lblAlgn|noMultiLvlLbl|tickLblSkip)\b/);
    assert.match(axis, /<c:majorUnit\b/);
  }
});

test("negative waterfall totals stay negative and crossing stacks span both sides of zero", async () => {
  const el = trend("waterfall");
  el.data = {
    cols: ["Quarter", "Units"],
    rows: [
      ["Start", 3],
      ["Change", -5],
      ["More", -1],
      ["Net", -3],
    ],
  };
  el.colors = ["#112233", "#224466", "#336699", "#4455AA"];
  const [xml] = await exportChartParts([el]);
  const series = [...xml!.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)].map(
    ([part]) => readChartValues(makeEl("c:ser", part)).values,
  );
  assert.ok(xml!.includes("4455AA"));
  assert.deepEqual(series[0], [0, 0, -2, 0]);
  assert.deepEqual(series[2], [0, 3, -1, 0]);
  assert.deepEqual(series[3], [0, -2, 0, 0]);
  assert.deepEqual(series[4], [3, 0, 0, -3]);
});

test("stacked bars suppress zero and tiny point labels without hiding adjacent values", async () => {
  const el = trend("bar");
  el.data = {
    cols: ["Quarter", "Units", "Rate"],
    rows: [
      ["Q1", 0, 1000],
      ["Q2", 1, 999],
      ["Q3", 500, 500],
    ],
  };
  el.grouping = "stacked";
  el.labels = true;
  el.series.push({ type: "bar", name: "Rate", encode: { x: "Quarter", y: "Rate" } });
  const [xml] = await exportChartParts([el]);
  const [first, second] = Array.from(xml!.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g), ([part]) => part);
  assert.match(first!, /<c:idx val="0"\/><c:delete val="1"\/>/);
  assert.match(first!, /<c:idx val="1"\/><c:delete val="1"\/>/);
  assert.doesNotMatch(first!, /<c:idx val="2"\/><c:delete val="1"\/>/);
  assert.doesNotMatch(second!, /<c:delete val="1"\/>/);
});

test("combo types, secondary bars, partial fills and radar labels retain their own settings", async () => {
  const mixed = trend("bar");
  delete mixed.data.categoryLevels;
  mixed.series.push({ type: "area", name: "Rate", encode: { x: "Quarter", y: "Rate" } });
  const dual = structuredClone(mixed);
  dual.grouping = "percentStacked";
  dual.series[1] = { type: "bar", name: "Rate", axis: "secondary", encode: { x: "Quarter", y: "Rate" } };
  const points = trend("bar");
  delete points.data.categoryLevels;
  points.colors = ["#112233", "#445566", "#778899", "#C0FFEE"];
  points.series[0]!.pointColors = ["#AAAAAA"];
  const radar = trend("radar");
  delete radar.data.categoryLevels;
  radar.series[0]!.formatCode = "0.00%";
  radar.series[0]!.labelColor = "#FF00CC";
  const fraction = trend("line");
  delete fraction.data.categoryLevels;
  fraction.data.rows[0]![1] = 1e-10;
  fraction.series[0]!.formatCode = "0.##########";
  const parts = await exportChartParts([mixed, dual, points, radar, fraction]);
  assert.ok(parts[0]!.includes("<c:areaChart>") && parts[0]!.includes("<c:barChart>"));
  assert.equal(parts[1]!.match(/<c:grouping val="percentStacked"/g)?.length, 1);
  assert.ok(parts[2]!.includes("AAAAAA") && parts[2]!.includes("445566"));
  assert.ok(parts[3]!.includes('formatCode="0.00%"') && parts[3]!.includes("FF00CC"));
  assert.ok(parts[4]!.includes('formatCode="0.##########"'));
});

test("bar, line and area use two editable category columns, one-level charts retain the original range", async () => {
  const flat = trend("bar");
  delete flat.data.categoryLevels;
  const parts = await exportChartParts([trend("bar"), trend("line"), trend("area"), flat]);
  for (const xml of parts.slice(0, 3)) checkAxis(xml, 1, 1);
  assert.match(parts[2]!, /<c:areaChart>\s*<c:grouping val="standard"\/>/);
  assert.match(parts[3]!, /<c:noMultiLvlLbl val="1"\/>/);
  assert.ok(parts[3]!.includes("Sheet1!$A$2:$A$5"));
  assert.ok(parts[3]!.includes("Sheet1!$B$2:$B$5"));
});

test("interleaved dual-axis series keep workbook headers, parent runs and numeric ranges in sync", async (ctx) => {
  const chart = trend("bar");
  chart.series.push(
    {
      type: "line",
      name: "Rate",
      axis: "secondary",
      formatCode: "0.0%",
      encode: { x: "Quarter", y: "Rate" },
    },
    { type: "bar", name: "Forecast", encode: { x: "Quarter", y: "Forecast" } },
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "category-workbook-"));
  ctx.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = createEmptyProject(dir);
  listComposedPage(project, "pages/1.page", { elements: [chart] });
  saveProject(project);
  const { data, report } = await exportProjectToPptx(dir);
  assert.equal(report.ok, true);
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file(/^ppt\/charts\/chart\d+\.xml$/)[0]!.async("string");
  checkAxis(xml, 2, 3);
  assert.deepEqual(
    [...xml.matchAll(/<c:ser>\s*<c:idx val="(\d+)"/g)].map((match) => match[1]),
    ["0", "2", "1"],
  );
  const embedded = zip.file(/^ppt\/embeddings\/.*\.xlsx$/)[0]!;
  const workbook = await JSZip.loadAsync(await embedded.async("uint8array"));
  const shared = await workbook.file("xl/sharedStrings.xml")!.async("string");
  const strings = [...shared.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => match[1]);
  const sheet = await workbook.file("xl/worksheets/sheet1.xml")!.async("string");
  assert.match(sheet, /<dimension ref="A1:E5"\/>/);
  const cells = [...sheet.matchAll(/<c r="(\w+)"( t="s")?><v>([^<]*)<\/v><\/c>/g)];
  assert.deepEqual(
    cells.map(([, cell, sharedString, value]) => [cell, sharedString ? strings[Number(value)] : Number(value)]),
    [
      ["C1", "Units"],
      ["D1", "Forecast"],
      ["E1", "Rate"],
      ["A2", "A&amp;B"],
      ["B2", "Q1"],
      ["C2", 3],
      ["D2", 4],
      ["E2", 0.1],
      ["B3", "Q2"],
      ["C3", 5],
      ["D3", 8],
      ["E3", 0.2],
      ["A4", "&lt;East&gt;"],
      ["B4", "Q1"],
      ["C4", 6],
      ["D4", 9],
      ["E4", 0.3],
      ["A5", "A&amp;B"],
      ["B5", "Q2"],
      ["C5", 8],
      ["D5", 11],
      ["E5", 0.4],
    ],
  );
  assert.match(await workbook.file("xl/tables/table1.xml")!.async("string"), /ref="A1:E5"/);
});

test("multi-level chart workbook and numCache omit null cells while keeping explicit zeros", async (ctx) => {
  const chart = trend("bar");
  chart.data.rows = [
    ["Q1", null, 0.1, 4],
    ["Q2", 0, 0.2, 8],
    ["Q1", 6, 0.3, 9],
    ["Q2", null, 0.4, 11],
  ];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "category-nulls-"));
  ctx.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = createEmptyProject(dir);
  listComposedPage(project, "pages/1.page", { elements: [chart] });
  saveProject(project);
  const { data, report } = await exportProjectToPptx(dir);
  assert.equal(report.ok, true);
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file(/^ppt\/charts\/chart\d+\.xml$/)[0]!.async("string");
  const numCache = xml.match(/<c:numCache>[\s\S]*?<\/c:numCache>/)?.[0] ?? "";
  assert.match(xml, /<c:dispBlanksAs val="gap"\/>/);
  assert.match(numCache, /<c:ptCount val="4"\/>/);
  assert.match(numCache, /<c:pt idx="0"><c:v\/><\/c:pt>/);
  assert.match(numCache, /<c:pt idx="1"><c:v>0<\/c:v><\/c:pt>/);
  assert.match(numCache, /<c:pt idx="2"><c:v>6<\/c:v><\/c:pt>/);
  assert.match(numCache, /<c:pt idx="3"><c:v\/><\/c:pt>/);
  const embedded = zip.file(/^ppt\/embeddings\/.*\.xlsx$/)[0]!;
  const workbook = await JSZip.loadAsync(await embedded.async("uint8array"));
  const sheet = await workbook.file("xl/worksheets/sheet1.xml")!.async("string");
  assert.doesNotMatch(sheet, /<c r="C2"/);
  assert.match(sheet, /<c r="C3"><v>0<\/v><\/c>/);
  assert.match(sheet, /<c r="C4"><v>6<\/v><\/c>/);
  assert.doesNotMatch(sheet, /<c r="C5"/);
});

test("single-level bar and combo charts preserve explicit zeros and omit null cells in workbook and numCache", async (ctx) => {
  const singleBar: ChartElement = {
    elementId: "single-null-zero",
    elementType: "chart",
    bounds: [40, 40, 420, 220],
    data: {
      cols: ["Cat", "Val"],
      rows: [
        ["A", null],
        ["B", 0],
        ["C", 6],
      ],
    },
    series: [{ type: "bar", name: "Val", encode: { x: "Cat", y: "Val" } }],
  };
  const singleCombo: ChartElement = {
    elementId: "combo-null-zero",
    elementType: "chart",
    bounds: [480, 40, 420, 220],
    data: {
      cols: ["Cat", "Amt", "Rate"],
      rows: [
        ["A", 0, null],
        ["B", null, 0],
        ["C", 12, 0.5],
      ],
    },
    series: [
      { type: "bar", name: "Amt", encode: { x: "Cat", y: "Amt" } },
      { type: "line", name: "Rate", axis: "secondary", encode: { x: "Cat", y: "Rate" } },
    ],
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "single-null-zero-"));
  ctx.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = createEmptyProject(dir);
  listComposedPage(project, "pages/1.page", { elements: [singleBar, singleCombo] });
  saveProject(project);
  const { data, report } = await exportProjectToPptx(dir);
  assert.equal(report.ok, true);
  const zip = await JSZip.loadAsync(data);
  const chartParts = zip
    .file(/^ppt\/charts\/chart\d+\.xml$/)
    .sort((a, b) => Number(a.name.match(/(\d+)/)![1]) - Number(b.name.match(/(\d+)/)![1]));
  assert.equal(chartParts.length, 2);

  // Chart 1: single-level bar [null, 0, 6]
  const barXml = await chartParts[0]!.async("string");
  const barCache = barXml.match(/<c:numCache>[\s\S]*?<\/c:numCache>/)?.[0] ?? "";
  assert.deepEqual(readSeries(barXml), [[null, 0, 6]]);
  assert.match(barXml, /<c:dispBlanksAs val="gap"\/>/);
  assert.match(barCache, /<c:ptCount val="3"\/>/);
  assert.match(barCache, /<c:pt idx="0"><c:v\/><\/c:pt>/);
  assert.match(barCache, /<c:pt idx="1"><c:v>0<\/c:v><\/c:pt>/);
  assert.match(barCache, /<c:pt idx="2"><c:v>6<\/c:v><\/c:pt>/);

  const embedParts = zip
    .file(/^ppt\/embeddings\/.*\.xlsx$/)
    .sort((a, b) => Number(a.name.match(/(\d+)/)![1]) - Number(b.name.match(/(\d+)/)![1]));
  const wb1 = await JSZip.loadAsync(await embedParts[0]!.async("uint8array"));
  const sheet1 = await wb1.file("xl/worksheets/sheet1.xml")!.async("string");
  assert.doesNotMatch(sheet1, /<c r="B2"/);
  assert.match(sheet1, /<c r="B3"><v>0<\/v><\/c>/);
  assert.match(sheet1, /<c r="B4"><v>6<\/v><\/c>/);

  // Chart 2: single-level combo bar [0, null, 12] + line [null, 0, 0.5]
  const comboXml = await chartParts[1]!.async("string");
  const comboCaches = [...comboXml.matchAll(/<c:numCache>[\s\S]*?<\/c:numCache>/g)].map((m) => m[0]);
  assert.equal(comboCaches.length, 2);
  assert.match(comboXml, /<c:dispBlanksAs val="gap"\/>/);
  assert.match(comboCaches[0]!, /<c:pt idx="0"><c:v>0<\/c:v><\/c:pt>/);
  assert.match(comboCaches[0]!, /<c:pt idx="1"><c:v\/><\/c:pt>/);
  assert.match(comboCaches[1]!, /<c:pt idx="0"><c:v\/><\/c:pt>/);
  assert.match(comboCaches[1]!, /<c:pt idx="1"><c:v>0<\/c:v><\/c:pt>/);
  const wb2 = await JSZip.loadAsync(await embedParts[1]!.async("uint8array"));
  const sheet2 = await wb2.file("xl/worksheets/sheet1.xml")!.async("string");
  assert.match(sheet2, /<c r="B2"><v>0<\/v><\/c>/);
  assert.doesNotMatch(sheet2, /<c r="B3"/);
  assert.doesNotMatch(sheet2, /<c r="C2"/);
  assert.match(sheet2, /<c r="C3"><v>0<\/v><\/c>/);
});

function readSeries(xml: string) {
  return [...xml.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)].map(([ser]) => {
    const { values, missing } = readChartValues(makeEl("c:ser", ser));
    return values.map((v, idx) => (missing[idx] ? null : v));
  });
}

for (const mixed of [false, true]) {
  test(`all-null ${mixed ? "second" : "single"} series keeps explicit blank cache points`, async () => {
    const el = trend("bar");
    if (mixed) {
      el.series.push({ type: "bar", name: "Rate", encode: { x: "Quarter", y: "Rate" } });
    } else {
      delete el.data.categoryLevels;
    }
    for (const row of el.data.rows) row[mixed ? 2 : 1] = null;
    const [xml] = await exportChartParts([el]);
    const blank = [null, null, null, null];
    assert.deepEqual(readSeries(xml!), mixed ? [[3, 5, 6, 8], blank] : [blank]);
    const cache = [...xml!.matchAll(/<c:numCache>[\s\S]*?<\/c:numCache>/g)].at(-1)![0];
    assert.match(cache, /<c:ptCount val="4"\/>/);
    assert.doesNotMatch(cache, /<c:v>/);
    for (const idx of blank.keys()) assert.ok(cache.includes(`<c:pt idx="${idx}"><c:v/></c:pt>`));
  });
}
