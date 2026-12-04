import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEmptyProject, listComposedPage, saveProject, titleOnlyCoverPage } from "@open-slidestudio/pptd-v2";
import { exportProjectToPptx } from "./export-pptd.js";

function projectWithCover(dir: string, title: string) {
  const project = createEmptyProject(dir, { title });
  listComposedPage(project, "pages/cover.page", titleOnlyCoverPage(title));
  saveProject(project);
  return project;
}

describe("export-native chart and typography polish", () => {
  it("applies explicit waterfall colors [increase, decrease, total] identically to exported OOXML", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-wf-colors-"));
    const project = projectWithCover(dir, "瀑布图配色");
    project.pages[0]!.page.elements = [
      {
        elementId: "wf-custom",
        elementType: "chart",
        bounds: [40, 40, 520, 260],
        colors: ["#1B7A56", "#B83232", "#8C6920"],
        data: {
          cols: ["项", "值", "合计"],
          rows: [
            ["票息", 2.9, false],
            ["费用", -0.8, false],
            ["净值", 2.1, true],
          ],
        },
        series: [{ type: "waterfall", encode: { x: "项", y: "值", isTotal: "合计" } }],
        legend: false,
      },
    ];
    saveProject(project);

    const result = await exportProjectToPptx(project);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(result.data);
    const chartName = Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
    assert.ok(chartName);
    const chartXml = await zip.file(chartName)!.async("string");
    assert.match(chartXml, /val="1B7A56"/);
    assert.match(chartXml, /val="B83232"/);
    assert.match(chartXml, /val="8C6920"/);
    assert.doesNotMatch(chartXml, /val="2563EB"/);
  });

  it("clamps tight lineHeight < 1.0 to 1.0× font size so Office does not clip glyph tops", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-tight-lh-"));
    const project = projectWithCover(dir, "行高保护");
    project.pages[0]!.page.elements = [
      {
        elementId: "tight-caption",
        elementType: "text",
        bounds: [40, 40, 240, 20],
        content: { text: "128K LONG-DOC QA", fontSize: 12, lineHeight: 0.8 },
      },
    ];
    saveProject(project);

    const result = await exportProjectToPptx(project);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(result.data);
    const xml = await zip.file("ppt/slides/slide1.xml")?.async("string");
    assert.ok(xml);
    // 12px = 9pt; 0.8 would have written val="720", clamped >= 1.0 writes val="900".
    assert.match(xml, /<a:spcPts val="900"\/>/);
  });

  it("maps horizontal bar axis.x to valAx title and keeps table font aligned with page body font", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-hbar-table-font-"));
    const project = projectWithCover(dir, "横条与表格字体");
    project.pages[0]!.page.elements = [
      {
        elementId: "body-note",
        elementType: "text",
        bounds: [40, 20, 400, 24],
        content: {
          text: "Executive summary",
          fontSize: 14,
          fontFamily: { latin: "IBM Plex Sans", ea: "Noto Sans SC" },
        },
      },
      {
        elementId: "hbar",
        elementType: "chart",
        bounds: [40, 60, 420, 260],
        data: {
          cols: ["Line", "Share"],
          rows: [
            ["Servos", 38.4],
            ["Arms", 26.2],
          ],
        },
        series: [{ type: "bar", name: "Share", encode: { x: "Share", y: "Line" } }],
        axis: { x: "Share of Revenue (%)" },
      },
      {
        elementId: "ledger",
        elementType: "table",
        bounds: [480, 60, 420, 160],
        columnWidths: [2, 1],
        rowHeights: [1, 1],
        rows: [
          [{ text: "PROGRAM" }, { text: "CAPEX" }],
          [
            { text: "Total", fill: { type: "solid", color: "#111111" }, color: "#FFFFFF", bold: true },
            { text: "$260M", fill: { type: "solid", color: "#111111" }, color: "#E0401A", bold: true },
          ],
        ],
      },
    ];
    saveProject(project);

    const result = await exportProjectToPptx(project);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(result.data);
    const slideXml = await zip.file("ppt/slides/slide1.xml")?.async("string");
    assert.ok(slideXml);
    const cells = slideXml.match(/<a:tc[\s\S]*?<\/a:tc>/g) ?? [];
    assert.equal(cells.length, 4);
    for (const cell of cells) {
      assert.match(cell, /<a:latin typeface="IBM Plex Sans"/);
      assert.match(cell, /<a:ea typeface="Noto Sans SC"/);
    }
    assert.match(cells[2]!, /27303A/, "dark total row cell uses dark hairline border instead of pale grey");

    const chartName = Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
    assert.ok(chartName);
    const chartXml = await zip.file(chartName)!.async("string");
    const valAxBlock = chartXml.match(/<c:valAx>[\s\S]*?<\/c:valAx>/)?.[0] ?? "";
    const catAxBlock = chartXml.match(/<c:catAx>[\s\S]*?<\/c:catAx>/)?.[0] ?? "";
    assert.match(valAxBlock, /Share of Revenue \(%\)/, "horizontal bar axis.x belongs on valAx");
    assert.doesNotMatch(
      catAxBlock,
      /Share of Revenue \(%\)/,
      "horizontal bar axis.x must not collide with catAx labels",
    );
    assert.match(catAxBlock, /<c:crosses val="autoZero"\/>/, "catAx stays on the left at zero");
    assert.match(valAxBlock, /<c:crosses val="max"\/>/, "valAx crosses reversed catAx at max (bottom)");
    assert.match(
      valAxBlock,
      /<c:tickLblPos val="nextTo"\/>/,
      "horizontal bar value tick labels stay beside bottom axis",
    );
    assert.match(chartXml, /<a:latin typeface="IBM Plex Sans"\/>/, "chart text inherits page body font");
  });

  it("exports circular data point markers on line charts matching canvas dots", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-line-marker-"));
    const project = projectWithCover(dir, "折线圆点");
    project.pages[0]!.page.elements = [
      {
        elementId: "margin-line",
        elementType: "chart",
        bounds: [40, 40, 400, 220],
        data: {
          cols: ["Year", "Bps"],
          rows: [
            ["FY23", 0],
            ["FY24", 120],
            ["FY25", 210],
            ["FY26", 340],
          ],
        },
        series: [{ type: "line", name: "Margin Bps", encode: { x: "Year", y: "Bps" }, fill: "#E54624" }],
      },
    ];
    saveProject(project);

    const result = await exportProjectToPptx(project);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(result.data);
    const chartName = Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
    assert.ok(chartName);
    const chartXml = await zip.file(chartName)!.async("string");
    assert.match(chartXml, /<c:symbol val="circle"\/>/, "line chart exports circular point markers");
    assert.match(chartXml, /<c:size val="5"\/>/, "line chart circular marker uses 5pt size");
  });

  it("disables normAutofit on display headlines > 36px so fallback fonts do not crush glyphs", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-display-autofit-"));
    const project = projectWithCover(dir, "展示标题");
    project.pages[0]!.page.elements = [
      {
        elementId: "hero-title",
        elementType: "text",
        bounds: [48, 120, 560, 140],
        content: { text: "Nordic Motion", fontSize: 68, bold: true, lineHeight: 1.08 },
      },
    ];
    saveProject(project);

    const result = await exportProjectToPptx(project);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(result.data);
    const slideXml = await zip.file("ppt/slides/slide1.xml")?.async("string");
    assert.ok(slideXml);
    assert.doesNotMatch(slideXml, /<a:normAutofit\/>/, "display titles > 36px omit normAutofit");
  });

  it("emits per-bar c:dPt fills on single-series horizontal bar charts with explicit colors", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-hbar-dpt-"));
    const project = projectWithCover(dir, "水平多色条形图");
    project.pages[0]!.page.elements = [
      {
        elementId: "corridor_chart",
        elementType: "chart",
        bounds: [48, 160, 480, 300],
        data: {
          cols: ["Corridor", "GW"],
          rows: [
            ["Jutland", 4.5],
            ["Skagerrak", 3.1],
            ["Bothnia", 1.6],
          ],
        },
        series: [{ type: "bar", name: "GW", encode: { x: "GW", y: "Corridor" } }],
        colors: ["#F26D4B", "#A8E64A", "#8AA39B"],
        labels: true,
        legend: false,
      },
    ];
    saveProject(project);

    const result = await exportProjectToPptx(project);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(result.data);
    const chartName = Object.keys(zip.files).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
    assert.ok(chartName);
    const chartXml = await zip.file(chartName)!.async("string");
    assert.match(chartXml, /<c:barDir val="bar"\/>/);
    assert.match(chartXml, /<c:dPt>[\s\S]*?<c:idx val="0"\/>[\s\S]*?F26D4B[\s\S]*?<\/c:dPt>/);
    assert.match(chartXml, /<c:dPt>[\s\S]*?<c:idx val="1"\/>[\s\S]*?A8E64A[\s\S]*?<\/c:dPt>/);
    assert.match(chartXml, /<c:dPt>[\s\S]*?<c:idx val="2"\/>[\s\S]*?8AA39B[\s\S]*?<\/c:dPt>/);
  });
});
