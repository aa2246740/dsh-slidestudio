import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { exportProjectToPptx } from "./export-pptd.js";
import { createEmptyProject, listComposedPage, saveProject } from "@open-slidestudio/pptd-v2";
import { assertWellFormedXml } from "./xml-lint.js";

function buildFixtureProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pptd-export-xml-"));
  const project = createEmptyProject(dir, { title: 'XML <check> & "quotes"' });
  listComposedPage(project, "pages/p1.page", {
    background: { type: "solid", color: "#FFFFFF" },
    elements: [
      {
        elementId: "t1",
        elementType: "text",
        bounds: [40, 40, 600, 80],
        content: {
          text: 'Fish & Chips <fast> "quoted"',
          fontSize: 28,
          color: "#111111",
          fontFamily: { latin: 'A & B "Odd"', ea: "宋体" },
        },
      },
      {
        elementId: "s1",
        elementType: "shape",
        shapeName: "roundRect",
        bounds: [40, 160, 300, 120],
        fill: { type: "solid", color: "#0057FF" },
        border: { color: "#111111", width: 2, style: "dash" },
      },
      {
        elementId: "tb1",
        elementType: "table",
        bounds: [40, 320, 600, 240],
        columnWidths: [2, 1, 1],
        rowHeights: [1, 1],
        rows: [
          [{ text: "a", colSpan: 2, bold: true }, { text: "" }, { text: "b" }],
          [{ text: "c & <d>" }, { text: "e", fill: { type: "solid", color: "#EEEEEE" } }, { text: "f", rowSpan: 1 }],
        ],
      },
    ],
  });
  saveProject(project);
  return dir;
}

/** Resolve once the wall clock has entered a different two-second slot (DOS time resolution). */
async function nextTwoSecondSlot(): Promise<void> {
  const slot = Math.floor(Date.now() / 2000);
  while (Math.floor(Date.now() / 2000) === slot) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("exported pptx xml well-formedness", () => {
  it("every xml/rels part in the package is well-formed", async () => {
    const dir = buildFixtureProject();
    const { data, report } = await exportProjectToPptx(dir);
    assert.equal(report.ok, true, JSON.stringify(report.degradations));
    const zip = await JSZip.loadAsync(data);
    const xmlParts = Object.keys(zip.files).filter((n) => n.endsWith(".xml") || n.endsWith(".rels"));
    assert.ok(xmlParts.length > 5, "expected several xml parts");
    for (const part of xmlParts) {
      const xml = await zip.files[part]!.async("string");
      assertWellFormedXml(xml, part);
    }
  });

  it("docProps timestamps are pinned for reproducible output", async () => {
    const dir = buildFixtureProject();
    const a = await exportProjectToPptx(dir);
    // Zip entries carry DOS times with two-second resolution: the second export
    // must land in a later slot, or the test passes by accident.
    await nextTwoSecondSlot();
    const b = await exportProjectToPptx(dir);
    const zip = await JSZip.loadAsync(a.data);
    const core = await zip.files["docProps/core.xml"]!.async("string");
    assert.match(core, /<dcterms:created[^>]*>2000-01-01T00:00:00Z</);
    assert.deepEqual(a.data, b.data);
  });

  it("enforces ECMA-376 child element order in presentation, paragraphs, and bar/line charts", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pptd-export-schema-"));
    try {
      const project = createEmptyProject(dir, { title: "Schema order" });
      listComposedPage(project, "pages/p1.page", {
        background: { type: "solid", color: "#FFFFFF" },
        elements: [
          {
            elementId: "multi",
            elementType: "text",
            bounds: [40, 20, 400, 90],
            content: { text: "第一行\n第二行\n第三行", fontSize: 16, lineHeight: 1.4, color: "#111111" },
          },
          {
            elementId: "line",
            elementType: "chart",
            bounds: [40, 120, 400, 240],
            data: {
              cols: ["X", "Y"],
              rows: [
                ["A", 1],
                ["B", 2],
              ],
            },
            series: [{ type: "line", name: "Y", encode: { x: "X", y: "Y" } }],
            labels: true,
          },
          {
            elementId: "bar",
            elementType: "chart",
            bounds: [480, 120, 400, 240],
            data: {
              cols: ["X", "Y"],
              rows: [
                ["A", 3],
                ["B", 5],
              ],
            },
            series: [{ type: "bar", name: "Y", encode: { x: "X", y: "Y" } }],
            colors: ["#111111", "#BF3911"],
            labels: true,
          },
        ],
      });
      saveProject(project);
      const { data } = await exportProjectToPptx(dir);
      const zip = await JSZip.loadAsync(data);
      const pres = await zip.file("ppt/presentation.xml")!.async("string");
      const notesIdx = pres.indexOf("<p:notesMasterIdLst>");
      const sldIdx = pres.indexOf("<p:sldIdLst>");
      assert.ok(notesIdx > 0 && sldIdx > notesIdx, "notesMasterIdLst precedes sldIdLst");

      const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
      for (const [, pBody] of slide.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
        const pPrCount = [...(pBody ?? "").matchAll(/<a:pPr\b/g)].length;
        assert.ok(pPrCount <= 1, `expected at most one a:pPr per paragraph, got ${pPrCount}`);
      }

      const charts = await Promise.all(
        Object.keys(zip.files)
          .filter((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name))
          .map((name) => zip.file(name)!.async("string")),
      );
      const lineXml = charts.find((c) => c.includes("<c:lineChart>"))!;
      assert.match(lineXml, /<c:lineChart><c:grouping val="standard"\/>/);
      assert.doesNotMatch(lineXml, /<c:invertIfNegative\b/);
      assert.ok(lineXml.indexOf("<c:marker>") < lineXml.indexOf("<c:dLbls>"), "line marker precedes dLbls");

      const barXml = charts.find((c) => c.includes("<c:barChart>"))!;
      const barSer = barXml.match(/<c:ser>[\s\S]*?<\/c:ser>/)![0];
      assert.ok(barSer.indexOf("<c:dPt>") < barSer.indexOf("<c:dLbls>"), "bar dPt precedes dLbls");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
