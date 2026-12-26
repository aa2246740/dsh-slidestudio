import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createEmptyProject,
  saveProject,
  type ChartElement,
  type IconElement,
  type ImageElement,
  type PptdProject,
  type TableElement,
} from "@open-slidestudio/pptd-v2";
import {
  openSession,
  redo,
  renderModel,
  selectElement,
  setChartDescription,
  setElementAlt,
  setElementDecorative,
  setTableCaption,
  setTableHeaderRow,
  undo,
} from "./index.js";

const A11Y_CONTROLS = [
  "selection.element",
  "chrome.history.undo",
  "chrome.history.redo",
  "element.image.a11y.set",
  "element.icon.a11y.set",
  "element.chart.a11y.set",
  "element.table.a11y.set",
];

function makeProject(rootDir: string): PptdProject {
  const project = createEmptyProject(rootDir, { title: "A11y Test Deck" });
  const image: ImageElement = {
    elementId: "img-1",
    elementType: "image",
    bounds: [40, 40, 240, 160],
    src: "media/sample.png",
  };
  const icon: IconElement = {
    elementId: "ico-1",
    elementType: "icon",
    bounds: [300, 40, 48, 48],
    iconName: "fas:star",
  };
  const chart: ChartElement = {
    elementId: "cht-1",
    elementType: "chart",
    bounds: [40, 220, 320, 200],
    title: "Quarterly ARR",
    data: {
      cols: ["Quarter", "ARR"],
      rows: [
        ["Q1", 10],
        ["Q2", 14],
      ],
    },
    series: [{ type: "bar", name: "ARR" }],
  };
  const table: TableElement = {
    elementId: "tbl-1",
    elementType: "table",
    bounds: [400, 220, 360, 180],
    columnWidths: [1, 1],
    rows: [
      [{ text: "Metric" }, { text: "Value" }],
      [{ text: "Retention" }, { text: "94.8%" }],
    ],
  };
  project.presentation.pages = ["pages/page-1.yaml"];
  project.pages = [{ path: "pages/page-1.yaml", page: { elements: [image, icon, chart, table] } }];
  saveProject(project);
  return project;
}

test("accessibility fields round-trip through pptd-v2 save/load and renderModel", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-a11y-roundtrip-"));
  try {
    makeProject(dir);
    const session = openSession(dir, { allowedControlIds: A11Y_CONTROLS });

    // Baseline: existing decks without accessibility metadata render cleanly.
    const pageFile = path.join(dir, "pages/page-1.yaml");
    assert.doesNotMatch(
      fs.readFileSync(pageFile, "utf8"),
      /\b(alt|decorative|description|headerRow|caption):|undefined/,
    );
    const initial = renderModel(session);
    const img0 = initial.elements.find((e) => e.id === "img-1");
    const ico0 = initial.elements.find((e) => e.id === "ico-1");
    const cht0 = initial.elements.find((e) => e.id === "cht-1");
    const tbl0 = initial.elements.find((e) => e.id === "tbl-1");
    assert.equal(img0?.alt, undefined);
    assert.equal(img0?.decorative, undefined);
    assert.equal(ico0?.alt, undefined);
    assert.equal(cht0?.description, undefined);
    assert.equal(tbl0?.caption, undefined);
    assert.equal(tbl0?.headerRow, undefined);

    selectElement(session, "img-1");
    setElementAlt(session, "element.image.a11y.set", "  Team workshop photo  ");
    setElementDecorative(session, "element.image.a11y.set", true);

    selectElement(session, "ico-1");
    setElementDecorative(session, "element.icon.a11y.set", false);
    setElementAlt(session, "element.icon.a11y.set", "Featured metric");

    selectElement(session, "cht-1");
    setChartDescription(session, "element.chart.a11y.set", "ARR rose from 10M in Q1 to 14M in Q2.");

    selectElement(session, "tbl-1");
    setTableCaption(session, "element.table.a11y.set", "Q3 retention metrics");
    setTableHeaderRow(session, "element.table.a11y.set", false);

    saveProject(session.project);
    const yaml = fs.readFileSync(pageFile, "utf8");
    assert.match(yaml, /headerRow: false/);
    assert.match(yaml, /decorative: false/);
    assert.doesNotMatch(yaml, /undefined/);
    const reloaded = openSession(dir, { allowedControlIds: A11Y_CONTROLS });
    const model = renderModel(reloaded);

    const img = model.elements.find((e) => e.id === "img-1");
    const ico = model.elements.find((e) => e.id === "ico-1");
    const cht = model.elements.find((e) => e.id === "cht-1");
    const tbl = model.elements.find((e) => e.id === "tbl-1");

    assert.equal(img?.alt, "Team workshop photo");
    assert.equal(img?.decorative, true);
    assert.equal(ico?.alt, "Featured metric");
    assert.equal(ico?.decorative, false);
    assert.equal(cht?.description, "ARR rose from 10M in Q1 to 14M in Q2.");
    assert.equal(tbl?.caption, "Q3 retention metrics");
    assert.equal(tbl?.headerRow, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("unchanged metadata does not consume undo or discard redo, including implicit defaults", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-a11y-noop-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  makeProject(dir);
  const session = openSession(dir, { allowedControlIds: A11Y_CONTROLS });
  selectElement(session, "img-1");
  setElementAlt(session, "element.image.a11y.set", "Team");
  setElementAlt(session, "element.image.a11y.set", "  Team ");
  setElementDecorative(session, "element.image.a11y.set", false);
  assert.equal(session.undoStack.length, 1);
  undo(session);
  setElementAlt(session, "element.image.a11y.set", null);
  selectElement(session, "cht-1");
  setChartDescription(session, "element.chart.a11y.set", "  ");
  selectElement(session, "tbl-1");
  setTableCaption(session, "element.table.a11y.set", null);
  setTableHeaderRow(session, "element.table.a11y.set", true);
  assert.equal(session.undoStack.length, 0);
  assert.equal(session.redoStack.length, 1);
  redo(session);
  assert.equal(renderModel(session).elements.find((el) => el.id === "img-1")?.alt, "Team");
});

test("accessibility session commands support undo/redo and reject mismatched element types", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-a11y-undo-"));
  try {
    makeProject(dir);
    const session = openSession(dir, { allowedControlIds: A11Y_CONTROLS });

    selectElement(session, "img-1");
    assert.throws(() => setChartDescription(session, "element.chart.a11y.set", "nope"), /not chart/);
    assert.throws(() => setTableCaption(session, "element.table.a11y.set", "nope"), /not table/);

    setElementAlt(session, "element.image.a11y.set", "Product hero");
    assert.equal(renderModel(session).elements.find((e) => e.id === "img-1")?.alt, "Product hero");
    undo(session);
    assert.equal(renderModel(session).elements.find((e) => e.id === "img-1")?.alt, undefined);
    redo(session);
    assert.equal(renderModel(session).elements.find((e) => e.id === "img-1")?.alt, "Product hero");

    setElementAlt(session, "element.image.a11y.set", "   ");
    assert.equal(renderModel(session).elements.find((e) => e.id === "img-1")?.alt, undefined);

    selectElement(session, "tbl-1");
    assert.throws(() => setElementAlt(session, "element.image.a11y.set", "nope"), /does not support alt/);
    setTableHeaderRow(session, "element.table.a11y.set", false);
    assert.equal(renderModel(session).elements.find((e) => e.id === "tbl-1")?.headerRow, false);
    undo(session);
    assert.equal(renderModel(session).elements.find((e) => e.id === "tbl-1")?.headerRow, undefined);
    redo(session);
    assert.equal(renderModel(session).elements.find((e) => e.id === "tbl-1")?.headerRow, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
