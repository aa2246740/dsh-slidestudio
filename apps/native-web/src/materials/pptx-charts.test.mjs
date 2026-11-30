import assert from "node:assert/strict";
import { test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parseXml } from "./parsers/ooxml.mjs";
import { createChartCellBudget, MAX_CACHE_POINTS, MAX_CHART_TEXT_BYTES, readChart } from "./parsers/pptx-charts.mjs";
import { MaterialRejection } from "./zip-guard.mjs";
import { runParseJob } from "./parse-worker.mjs";
import { buildPptx } from "../testlib/pptx-fixture.mjs";
import {
  matchTemplateChartFigures,
  pageChartsForFigures,
} from "../../../../packages/presentation-run/dist/domain/template-chart-provenance.js";

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";

/** @param {string} plotArea @param {string} [chartHeader] */
function chartRoot(plotArea, chartHeader = "") {
  return parseXml(chartXml(plotArea, chartHeader), "ppt/charts/chart1.xml");
}

/** @param {any} plotArea @param {string} [chartHeader] */
function chartXml(plotArea, chartHeader = "") {
  return `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}"><c:chart>${chartHeader}<c:plotArea>${plotArea}</c:plotArea></c:chart></c:chartSpace>`;
}

/** @param {string} plotArea */
async function parsedChart(plotArea) {
  const files = unzipSync(buildPptx());
  const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const frame =
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="Synthetic chart"/>` +
    `<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="1219200" y="1371600"/><a:ext cx="3657600" cy="2743200"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${r}" r:id="rIdChart"/>` +
    `</a:graphicData></a:graphic></p:graphicFrame>`;
  files["ppt/slides/slide1.xml"] = strToU8(
    strFromU8(files["ppt/slides/slide1.xml"]).replace("</p:spTree>", `${frame}</p:spTree>`),
  );
  const rels = "ppt/slides/_rels/slide1.xml.rels";
  files[rels] = strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rIdLayout" Type="${r}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="rIdChart" Type="${r}/chart" Target="../charts/chart1.xml"/></Relationships>`,
  );
  files["[Content_Types].xml"] = strToU8(
    strFromU8(files["[Content_Types].xml"]).replace(
      "</Types>",
      `<Override PartName="/ppt/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`,
    ),
  );
  files["ppt/charts/chart1.xml"] = strToU8(chartXml(plotArea));
  // The "deck-template" section is open JSON that the assertions walk dynamically.
  const derivative = /** @type {import("./derivative.mjs").Derivative & {[section: string]: any}} */ (
    await runParseJob({ materialId: "synthetic-chart", name: "synthetic-chart.pptx", bytes: zipSync(files) })
  );
  assert.equal(derivative.parser.id, "pptx-ooxml-v2");
  assert.equal(derivative.status, "ok");
  const [result] = derivative["deck-template"].templateDetail.charts;
  assert.equal(result.chartId, "chart1");
  assert.deepEqual(result.box, [0.1, 0.2, 0.3, 0.4]);
  return result;
}

/** @param {number} index @param {number} order @param {string} name @param {any[]} values */
function literalSeries(index, order, name, values, paint = "") {
  return (
    `<c:ser><c:idx val="${index}"/><c:order val="${order}"/><c:tx><c:v>${name}</c:v></c:tx>` +
    paint +
    `<c:cat><c:strLit><c:ptCount val="2"/><c:pt idx="0"><c:v>A</c:v></c:pt>` +
    `<c:pt idx="1"><c:v>B</c:v></c:pt></c:strLit></c:cat>` +
    `<c:val><c:numLit><c:formatCode>0.00</c:formatCode><c:ptCount val="2"/>` +
    values
      .map((/** @type {any} */ value, /** @type {any} */ idx) => `<c:pt idx="${idx}"><c:v>${value}</c:v></c:pt>`)
      .join("") +
    `</c:numLit></c:val></c:ser>`
  );
}

/** @param {string} type */
function chartGroup(type, contents = "") {
  return `<c:${type}>${contents}</c:${type}>`;
}

/** @param {import("./parsers/ooxml.mjs").DomNode} root */
function chart(root, overrides = {}) {
  return readChart(root, {
    chartId: "chart1",
    slide: 1,
    box: [0.1, 0.2, 0.3, 0.4],
    external: false,
    theme: { colors: { accent1: "#C00000" } },
    map: {},
    ...overrides,
  });
}

test("recognizes chart families, bar direction, grouping and combinations", () => {
  const families = [
    ["barChart", "bar"],
    ["lineChart", "line"],
    ["pieChart", "pie"],
    ["areaChart", "area"],
    ["radarChart", "radar"],
    ["doughnutChart", "doughnut"],
    ["scatterChart", "scatter"],
  ];
  for (const [element, expected] of families) {
    assert.equal(chart(chartRoot(chartGroup(element))).type, expected);
  }

  const bar = chart(chartRoot(chartGroup("barChart", '<c:barDir val="col"/><c:grouping val="clustered"/>')));
  assert.equal(bar.direction, "column");
  assert.equal(bar.grouping, "clustered");

  const combination = chart(
    chartRoot(
      chartGroup("barChart", '<c:barDir val="col"/><c:grouping val="stacked"/>') +
        chartGroup("lineChart", '<c:grouping val="standard"/>'),
    ),
  );
  assert.equal(combination.type, "combination");
  assert.equal(combination.grouping, "stacked");
  assert.deepEqual(combination.combo, [
    { type: "bar", grouping: "stacked", direction: "column" },
    { type: "line", grouping: "standard" },
  ]);
});

test("reads series names, categories, numeric caches, number formats and colours", () => {
  const series =
    `<c:ser><c:tx><c:strRef><c:strCache><c:ptCount val="1"/>` +
    `<c:pt idx="0"><c:v>Revenue</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
    `<c:cat><c:strRef><c:strCache><c:ptCount val="3"/>` +
    `<c:pt idx="0"><c:v>Jan</c:v></c:pt><c:pt idx="1"><c:v>Feb</c:v></c:pt>` +
    `<c:pt idx="2"><c:v>Mar</c:v></c:pt></c:strCache></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>Sheet1!$B$2:$B$4</c:f><c:numCache>` +
    `<c:formatCode>0.0</c:formatCode><c:ptCount val="3"/>` +
    `<c:pt idx="0"><c:v>12.5</c:v></c:pt><c:pt idx="1"><c:v>0</c:v></c:pt>` +
    `<c:pt idx="2"><c:v>-4</c:v></c:pt></c:numCache></c:numRef></c:val>` +
    `<c:spPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></c:spPr></c:ser>`;
  const result = chart(chartRoot(chartGroup("barChart", `<c:grouping val="clustered"/>${series}`)));
  assert.equal(result.series.length, 1);
  assert.equal(result.series[0].name, "Revenue");
  assert.deepEqual(result.series[0].categories, ["Jan", "Feb", "Mar"]);
  assert.deepEqual(result.series[0].values, [12.5, 0, -4]);
  assert.equal(result.series[0].numFmt, "0.0");
  assert.equal(result.series[0].color, "#C00000");
});

test("retains sparse cache indexes and gradient series colours", () => {
  const series =
    `<c:ser><c:tx><c:v>Traffic</c:v></c:tx>` +
    `<c:cat><c:numRef><c:numCache><c:ptCount val="3"/>` +
    `<c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="2"><c:v>3</c:v></c:pt>` +
    `</c:numCache></c:numRef></c:cat>` +
    `<c:val><c:numRef><c:numCache><c:ptCount val="3"/>` +
    `<c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="2"><c:v>30</c:v></c:pt>` +
    `</c:numCache></c:numRef></c:val>` +
    `<c:spPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="C00000"/></a:gs>` +
    `<a:gs pos="100000"><a:srgbClr val="FFFFFF"/></a:gs></a:gsLst></a:gradFill></c:spPr></c:ser>`;
  const result = chart(chartRoot(chartGroup("areaChart", series)));
  assert.deepEqual(result.series[0].categories, [1, null, 3]);
  assert.deepEqual(result.series[0].values, [10, null, 30]);
  assert.deepEqual(result.series[0].gradient, {
    stops: [
      { position: 0, hex: "#C00000", alpha: 1, mods: [] },
      { position: 1, hex: "#FFFFFF", alpha: 1, mods: [] },
    ],
    angle: 0,
  });
});

test("cache point counts cannot force unbounded allocation", () => {
  const series =
    `<c:ser><c:val><c:numRef><c:numCache><c:ptCount val="1000000000"/>` +
    `<c:pt idx="0"><c:v>1</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("lineChart", series))), /图表缓存数据超出安全限制/);
});

test("uses cached literal categories and values without a workbook reference", () => {
  const series =
    `<c:ser><c:tx><c:v>Score</c:v></c:tx>` +
    `<c:cat><c:strLit><c:ptCount val="2"/><c:pt idx="0"><c:v>Low</c:v></c:pt>` +
    `<c:pt idx="1"><c:v>High</c:v></c:pt></c:strLit></c:cat>` +
    `<c:val><c:numLit><c:ptCount val="2"/><c:pt><c:v>2</c:v></c:pt>` +
    `<c:pt><c:v>5</c:v></c:pt></c:numLit></c:val></c:ser>`;
  const result = chart(chartRoot(chartGroup("radarChart", series)));
  assert.deepEqual(result.series[0].categories, ["Low", "High"]);
  assert.deepEqual(result.series[0].values, [2, 5]);
});

test("M3-SCR-004: production scatter parsing retains x/y caches and independent formats", async () => {
  const series =
    `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>Coordinates</c:v></c:tx>` +
    `<c:xVal><c:numRef><c:f>Sheet1!$A$2:$A$5</c:f><c:numCache>` +
    `<c:formatCode>0.000</c:formatCode><c:ptCount val="4"/>` +
    `<c:pt idx="3"><c:v>2.125</c:v></c:pt><c:pt idx="0"><c:v>-1.25</c:v></c:pt>` +
    `<c:pt idx="1"><c:v>0</c:v></c:pt></c:numCache></c:numRef></c:xVal>` +
    `<c:yVal><c:numLit><c:formatCode>0.0%</c:formatCode><c:ptCount val="4"/>` +
    `<c:pt idx="0"><c:v>0.125</c:v></c:pt><c:pt idx="1"><c:v>-0.25</c:v></c:pt>` +
    `<c:pt idx="3"><c:v>0.5</c:v></c:pt></c:numLit></c:yVal></c:ser>`;
  const result = await parsedChart(chartGroup("scatterChart", '<c:scatterStyle val="lineMarker"/>' + series));
  assert.equal(result.type, "scatter");
  assert.deepEqual(result.series[0].categories, [-1.25, 0, null, 2.125]);
  assert.deepEqual(result.series[0].values, [0.125, -0.25, null, 0.5]);
  assert.equal(result.series[0].xNumFmt, "0.000");
  assert.equal(result.series[0].numFmt, "0.0%");
});

test("M3-SCR-005: declared series order spans combo groups and keeps provenance vectors aligned", async () => {
  const result = await parsedChart(
    chartGroup(
      "barChart",
      '<c:barDir val="col"/><c:grouping val="clustered"/>' +
        literalSeries(0, 2, "Third", [31, 32]) +
        literalSeries(2, 0, "First", [11, 12]),
    ) + chartGroup("lineChart", '<c:grouping val="standard"/>' + literalSeries(1, 1, "Second", [21, 22])),
  );
  assert.equal(result.type, "combination");
  assert.deepEqual(
    result.series.map((/** @type {{name: string, order: number, values: unknown[]}} */ { name, order, values }) => ({
      name,
      order,
      values,
    })),
    [
      { name: "First", order: 0, values: [11, 12] },
      { name: "Second", order: 1, values: [21, 22] },
      { name: "Third", order: 2, values: [31, 32] },
    ],
  );
  // The downstream matcher uses complete vectors, not their position in either chart.
  const output = pageChartsForFigures({
    elements: [
      {
        elementType: "chart",
        data: {
          cols: ["Category", "Third", "First", "Second"],
          rows: [
            ["A", 31, 11, 21],
            ["B", 32, 12, 22],
          ],
        },
        series: ["Third", "First", "Second"].map((name) => ({
          type: "bar",
          encode: { x: "Category", y: name },
        })),
      },
    ],
  });
  const [match] = matchTemplateChartFigures(output, [
    {
      ...result,
      sourcePage: 1,
      categories: result.series[0].categories,
      sourcePeriods: [],
    },
  ]);
  assert.equal(match.valueMatch, "exact");
  assert.equal(match.categoriesMatch, undefined);
  assert.deepEqual(match.values, ["31", "32", "11", "12", "21", "22"]);
});

const solidPaint = '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill>';
const gradientPaint =
  '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="C00000"/></a:gs>' +
  '<a:gs pos="100000"><a:srgbClr val="FFFFFF"><a:alpha val="50000"/></a:srgbClr></a:gs>' +
  '</a:gsLst><a:lin ang="5400000" scaled="1"/></a:gradFill>';

for (const [family, style] of [
  ["lineChart", '<c:grouping val="standard"/>'],
  ["radarChart", '<c:radarStyle val="standard"/>'],
  ["radarChart", '<c:radarStyle val="marker"/>'],
]) {
  for (const [kind, paint] of [
    ["solid", solidPaint],
    ["gradient", gradientPaint],
  ]) {
    test(`M3-SCR-006: production ${family} ${style} reads visible ${kind} line paint`, async () => {
      const spPr = `<c:spPr><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill><a:ln w="28575">${paint}</a:ln></c:spPr>`;
      const result = await parsedChart(chartGroup(family, style + literalSeries(0, 0, "Paint", [2, 5], spPr)));
      if (kind === "solid") {
        assert.equal(result.series[0].color, "#640817");
        assert.equal(result.series[0].gradient, undefined);
      } else {
        assert.equal(result.series[0].color, undefined);
        assert.deepEqual(result.series[0].gradient, {
          stops: [
            { position: 0, hex: "#C00000", alpha: 1, mods: [] },
            { position: 1, hex: "#FFFFFF", alpha: 0.5, mods: [{ name: "alpha", value: 50000 }] },
          ],
          angle: 90,
        });
      }
    });
  }
}

test("filled radar keeps its area paint instead of its outline", async () => {
  const spPr = `<c:spPr><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:ln>${gradientPaint}</a:ln></c:spPr>`;
  const result = await parsedChart(
    chartGroup("radarChart", '<c:radarStyle val="filled"/>' + literalSeries(0, 0, "Area", [2, 5], spPr)),
  );
  assert.equal(result.series[0].color, "#00FF00");
  assert.equal(result.series[0].gradient, undefined);
});

test("absent, invalid and tied series orders retain stable traversal order", () => {
  const absent = literalSeries(0, 0, "Absent", [1, 2]).replace('<c:order val="0"/>', "");
  const invalid = literalSeries(1, -1, "Invalid", [3, 4]);
  const firstTie = literalSeries(2, 2, "First tie", [5, 6]);
  const secondTie = literalSeries(3, 2, "Second tie", [7, 8]);
  const result = chart(chartRoot(chartGroup("barChart", absent + invalid + firstTie + secondTie)));
  assert.deepEqual(
    result.series.map(({ name }) => name),
    ["Absent", "Invalid", "First tie", "Second tie"],
  );
  assert.deepEqual(
    result.series.map(({ order }) => order),
    [undefined, undefined, 2, 2],
  );
});

test("an explicit unpainted line does not borrow the series area colour", () => {
  const series = literalSeries(
    0,
    0,
    "Invisible line",
    [2, 5],
    '<c:spPr><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>',
  );
  const result = chart(chartRoot(chartGroup("lineChart", series)));
  assert.equal(result.series[0].color, undefined);
  assert.equal(result.series[0].gradient, undefined);
});

test("reads single-level and multi-level OOXML multiLvlStrRef category caches", async () => {
  const singleLvl =
    `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>Revenue</c:v></c:tx>` +
    `<c:cat><c:multiLvlStrRef><c:f>Sheet1!$A$2:$A$5</c:f><c:multiLvlStrCache><c:ptCount val="4"/>` +
    `<c:lvl><c:pt idx="0"><c:v>2025Q4</c:v></c:pt><c:pt idx="1"><c:v>2026Q1</c:v></c:pt>` +
    `<c:pt idx="2"><c:v>2026Q2</c:v></c:pt><c:pt idx="3"><c:v>2026Q3</c:v></c:pt></c:lvl>` +
    `</c:multiLvlStrCache></c:multiLvlStrRef></c:cat>` +
    `<c:val><c:numLit><c:ptCount val="4"/>` +
    `<c:pt idx="0"><c:v>18.42</c:v></c:pt><c:pt idx="1"><c:v>16.85</c:v></c:pt>` +
    `<c:pt idx="2"><c:v>21.64</c:v></c:pt><c:pt idx="3"><c:v>24.93</c:v></c:pt>` +
    `</c:numLit></c:val></c:ser>`;
  const parsed = await parsedChart(
    chartGroup("barChart", '<c:barDir val="col"/><c:grouping val="clustered"/>' + singleLvl),
  );
  assert.deepEqual(parsed.series[0].categories, ["2025Q4", "2026Q1", "2026Q2", "2026Q3"]);
  assert.deepEqual(parsed.series[0].values, [18.42, 16.85, 21.64, 24.93]);

  const multiLvl =
    `<c:ser><c:tx><c:v>LCOS</c:v></c:tx>` +
    `<c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="5"/>` +
    `<c:lvl><c:pt idx="0"><c:v>Q3</c:v></c:pt><c:pt idx="1"><c:v>Q4</c:v></c:pt>` +
    `<c:pt idx="2"><c:v>Q1</c:v></c:pt><c:pt idx="4"><c:v>Q3</c:v></c:pt></c:lvl>` +
    `<c:lvl><c:pt idx="0"><c:v>2025</c:v></c:pt><c:pt idx="2"><c:v>2026</c:v></c:pt></c:lvl>` +
    `</c:multiLvlStrCache></c:multiLvlStrRef></c:cat>` +
    `<c:val><c:numLit><c:ptCount val="5"/><c:pt idx="0"><c:v>0.35</c:v></c:pt></c:numLit></c:val></c:ser>`;
  const multi = chart(chartRoot(chartGroup("lineChart", multiLvl)));
  assert.deepEqual(multi.series[0].categories, ["2025 / Q3", "2025 / Q4", "2026 / Q1", null, "2026 / Q3"]);

  const oversize =
    `<c:ser><c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="1000000000"/>` +
    `<c:lvl><c:pt idx="0"><c:v>A</c:v></c:pt></c:lvl></c:multiLvlStrCache></c:multiLvlStrRef></c:cat></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("lineChart", oversize))), /图表缓存数据超出安全限制/);
});

test("enforces total multi-level cell cap and per-file cumulative cell budget before allocation", () => {
  // 20 levels × 6,000 points = 120,000 cells (> 100,000), even though ptCount alone is 6,000.
  const manyLevels = Array.from({ length: 20 }, () => `<c:lvl><c:pt idx="0"><c:v>X</c:v></c:pt></c:lvl>`).join("");
  const multiBomb =
    `<c:ser><c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="6000"/>` +
    `${manyLevels}</c:multiLvlStrCache></c:multiLvlStrRef></c:cat></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("barChart", multiBomb))), /图表缓存数据超出安全限制/);

  const smallBudget = createChartCellBudget(10);
  const sixPointSeries =
    `<c:ser><c:cat><c:strLit><c:ptCount val="6"/><c:pt idx="0"><c:v>A</c:v></c:pt></c:strLit></c:cat>` +
    `<c:val><c:numLit><c:ptCount val="6"/><c:pt idx="0"><c:v>1</c:v></c:pt></c:numLit></c:val></c:ser>`;
  assert.throws(
    () => chart(chartRoot(chartGroup("barChart", sixPointSeries)), { cellBudget: smallBudget }),
    /图表缓存数据超出安全限制/,
  );
});

test("resets inner multi-level groups on outer switch, clears explicit empty tags, and keeps under-declared ptCount points", () => {
  const threeLevels =
    `<c:ser><c:tx><c:v>Sales</c:v></c:tx>` +
    `<c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="5"/>` +
    // Leaf (innermost): Q1..Q3 across groups, idx 5 exceeds declared ptCount=5 (must not truncate).
    `<c:lvl><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt>` +
    `<c:pt idx="2"><c:v>Q1</c:v></c:pt><c:pt idx="3"><c:v>Q2</c:v></c:pt>` +
    `<c:pt idx="4"><c:v>Q3</c:v></c:pt><c:pt idx="5"><c:v>Q4</c:v></c:pt></c:lvl>` +
    // Middle group: Team 1 under North, absent on South/idx=2 (must NOT bleed Team 1!), Team 2 on idx=3, explicit empty on idx=4.
    `<c:lvl><c:pt idx="0"><c:v>Team 1</c:v></c:pt><c:pt idx="3"><c:v>Team 2</c:v></c:pt>` +
    `<c:pt idx="4"><c:v/></c:pt></c:lvl>` +
    // Outer group: North at idx=0, South at idx=2.
    `<c:lvl><c:pt idx="0"><c:v>North</c:v></c:pt><c:pt idx="2"><c:v>South</c:v></c:pt></c:lvl>` +
    `</c:multiLvlStrCache></c:multiLvlStrRef></c:cat></c:ser>`;
  const parsed = chart(chartRoot(chartGroup("barChart", threeLevels)));
  assert.deepEqual(parsed.series[0].categories, [
    "North / Team 1 / Q1",
    "North / Team 1 / Q2",
    "South / Q1",
    "South / Team 2 / Q2",
    "South / Q3",
    "South / Q4",
  ]);
});

test("tags combo-chart series with plot-group type and primary/secondary axis and skips orphan PPTX chart rels", async () => {
  const comboPlotArea =
    chartGroup(
      "barChart",
      '<c:barDir val="col"/><c:grouping val="clustered"/>' +
        literalSeries(0, 0, "营收", [10, 20]) +
        '<c:axId val="100"/><c:axId val="200"/>',
    ) +
    chartGroup(
      "lineChart",
      '<c:grouping val="standard"/>' +
        literalSeries(1, 1, "毛利率", [30, 35]) +
        '<c:axId val="100"/><c:axId val="300"/>',
    ) +
    '<c:catAx><c:axId val="100"/><c:axPos val="b"/></c:catAx>' +
    '<c:valAx><c:axId val="200"/><c:axPos val="l"/></c:valAx>' +
    '<c:valAx><c:axId val="300"/><c:axPos val="r"/></c:valAx>';
  const files = unzipSync(buildPptx());
  const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const frame =
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="Combo chart"/>` +
    `<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="1219200" y="1371600"/><a:ext cx="3657600" cy="2743200"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${r}" r:id="rIdChart"/>` +
    `</a:graphicData></a:graphic></p:graphicFrame>`;
  files["ppt/slides/slide1.xml"] = strToU8(
    strFromU8(files["ppt/slides/slide1.xml"]).replace("</p:spTree>", `${frame}</p:spTree>`),
  );
  files["ppt/slides/_rels/slide1.xml.rels"] = strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rIdLayout" Type="${r}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="rIdChart" Type="${r}/chart" Target="../charts/chart1.xml"/>` +
      `<Relationship Id="rIdOrphan" Type="${r}/chart" Target="../charts/chart-orphan.xml"/></Relationships>`,
  );
  files["ppt/charts/chart1.xml"] = strToU8(chartXml(comboPlotArea));
  files["ppt/charts/chart-orphan.xml"] = strToU8(
    chartXml(chartGroup("pieChart", literalSeries(0, 0, "残留", [99, 1]))),
  );

  const derivative = /** @type {import("./derivative.mjs").Derivative & {[section: string]: any}} */ (
    await runParseJob({ materialId: "combo-orphan", name: "combo.pptx", bytes: zipSync(files) })
  );
  const charts = derivative["deck-template"].templateDetail.charts;
  assert.equal(charts.length, 1, "unreferenced orphan chart relationship must be ignored");
  assert.equal(charts[0].series[0].chartType, "bar");
  assert.equal(charts[0].series[0].axis, "primary");
  assert.equal(charts[0].series[1].chartType, "line");
  assert.equal(charts[0].series[1].axis, "secondary");
});

test("rejects duplicate-index raw pt bombs and multi-level string expansion bombs with archive-limit", () => {
  const isArchiveLimit = (/** @type {unknown} */ err) =>
    err instanceof MaterialRejection && err.code === "archive-limit";
  const duplicatePts = '<c:pt idx="0"><c:v>1</c:v></c:pt>'.repeat(MAX_CACHE_POINTS + 1);
  const dupBomb = `<c:ser><c:val><c:numLit><c:ptCount val="1"/>${duplicatePts}</c:numLit></c:val></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("lineChart", dupBomb))), isArchiveLimit);

  const budget = createChartCellBudget(10);
  const smallDup = `<c:ser><c:val><c:numLit><c:ptCount val="1"/>${'<c:pt idx="0"><c:v>1</c:v></c:pt>'.repeat(11)}</c:numLit></c:val></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("lineChart", smallDup)), { cellBudget: budget }), isArchiveLimit);

  const longPrefix = "P".repeat(2048);
  const leafPts = Array.from({ length: 300 }, (_, i) => `<c:pt idx="${i}"><c:v>L${i}</c:v></c:pt>`).join("");
  const expandBomb =
    `<c:ser><c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="300"/>` +
    `<c:lvl>${leafPts}</c:lvl><c:lvl><c:pt idx="0"><c:v>${longPrefix}</c:v></c:pt></c:lvl>` +
    `</c:multiLvlStrCache></c:multiLvlStrRef></c:cat></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("barChart", expandBomb))), isArchiveLimit);

  const fileTextBudget = createChartCellBudget(500_000, 1024);
  const smallMulti =
    `<c:ser><c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="20"/>` +
    `<c:lvl>${Array.from({ length: 20 }, (_, i) => `<c:pt idx="${i}"><c:v>Q${i}</c:v></c:pt>`).join("")}</c:lvl>` +
    `<c:lvl><c:pt idx="0"><c:v>${"G".repeat(80)}</c:v></c:pt></c:lvl>` +
    `</c:multiLvlStrCache></c:multiLvlStrRef></c:cat></c:ser>`;
  assert.throws(
    () => chart(chartRoot(chartGroup("barChart", smallMulti)), { cellBudget: fileTextBudget }),
    isArchiveLimit,
  );
});

test("charges chart title, series names, and formatCode strings to the chart text byte budget", () => {
  const isArchiveLimit = (/** @type {unknown} */ err) =>
    err instanceof MaterialRejection && err.code === "archive-limit";
  const over = "T".repeat(MAX_CHART_TEXT_BYTES + 1);
  const titleTag = (/** @type {string} */ t) =>
    `<c:title><c:tx><c:rich><a:p><a:r><a:t>${t}</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
  assert.throws(() => chart(chartRoot(chartGroup("barChart"), titleTag(over))), isArchiveLimit);
  assert.throws(
    () => chart(chartRoot(chartGroup("barChart", `<c:ser><c:tx><c:v>${over}</c:v></c:tx></c:ser>`))),
    isArchiveLimit,
  );
  const hugeFmt = `<c:ser><c:val><c:numLit><c:formatCode>${over}</c:formatCode><c:ptCount val="1"/><c:pt idx="0"><c:v>1</c:v></c:pt></c:numLit></c:val></c:ser>`;
  assert.throws(() => chart(chartRoot(chartGroup("lineChart", hugeFmt))), isArchiveLimit);
  const hugeAttr =
    `<c:ser><c:xVal><c:numFmt formatCode="${"X".repeat(256)}"/><c:numLit><c:ptCount val="1"/><c:pt idx="0"><c:v>1</c:v></c:pt></c:numLit></c:xVal>` +
    `<c:yVal><c:numLit><c:ptCount val="1"/><c:pt idx="0"><c:v>2</c:v></c:pt></c:numLit></c:yVal></c:ser>`;
  assert.throws(
    () => chart(chartRoot(chartGroup("scatterChart", hugeAttr)), { cellBudget: createChartCellBudget(100, 128) }),
    isArchiveLimit,
  );
  const tracked = createChartCellBudget(100, 100);
  const parsed = chart(
    chartRoot(chartGroup("barChart", literalSeries(0, 0, "SeriesA", [1, 2])), titleTag("RevTitle")),
    { cellBudget: tracked },
  );
  assert.equal(parsed.title, "RevTitle");
  assert.equal(parsed.series[0].name, "SeriesA");
  assert.equal(parsed.series[0].numFmt, "0.00");
  // "RevTitle"(8) + "SeriesA"(7) + "A"(1) + "B"(1) + "0.00"(4) = 21 bytes charged.
  assert.equal(tracked.remainingTextBytes, 79);
});
