import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createEmptyProject, listComposedPage, saveProject } from "@open-slidestudio/pptd-v2";
import { insertChart, openSession, renderModel, setChartData, undo } from "./index.js";

function listedCoverProject(dir: string) {
  const project = createEmptyProject(dir, { title: "Chart Edit" });
  listComposedPage(project, "pages/1_cover.page", {
    elements: [
      {
        elementId: "title",
        elementType: "text",
        bounds: [40, 40, 400, 60],
        content: { text: "Cover" },
      },
    ],
  });
  saveProject(project);
}

it("validates chart edits before undo and preserves grouped categories for legacy edits", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cs-chart-edit-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  listedCoverProject(root);
  const control = "element.chart.data.set";
  const session = openSession(root, {
    allowedControlIds: ["insert.chart", control, "chrome.history.undo"],
  });
  insertChart(session, "insert.chart");
  const cols = ["类目", "数值"];
  const original = {
    cols,
    rows: [
      ["A", null],
      ["B", 0],
    ],
    categoryLevels: [
      ["Q1", "Q2"],
      ["A", "B"],
    ],
  };
  setChartData(session, control, original);
  const depth = session.undoStack.length;
  const current = () => renderModel(session).elements.at(-1)!.chartData;
  for (const invalid of [
    { cols, rows: [["A", 1]] },
    {
      ...original,
      rows: [
        ["A", Infinity],
        ["B", 1],
      ],
    },
    {
      ...original,
      rows: [
        ["A", 1],
        ["C", 2],
      ],
    },
    { ...original, categoryLevels: [["Q1"], ["A", "B"]] },
    { ...original, rows: [["A"], ["B", 1]] },
  ]) {
    assert.throws(() => setChartData(session, control, invalid));
    assert.equal(session.undoStack.length, depth);
    assert.deepEqual(current(), original);
  }
  setChartData(session, control, {
    cols,
    rows: [
      ["A1", 0],
      ["B", null],
    ],
  });
  assert.deepEqual(current()?.categoryLevels, [
    ["Q1", "Q2"],
    ["A1", "B"],
  ]);
  assert.ok(undo(session));
  assert.deepEqual(current(), original);
  setChartData(session, control, {
    cols,
    rows: [
      ["B", "12,345.67"],
      ["A", null],
    ],
  });
  assert.deepEqual(current()?.categoryLevels, [
    ["Q2", "Q1"],
    ["B", "A"],
  ]);
  assert.equal(current()?.rows[0]?.[1], 12345.67);
  assert.ok(undo(session));
  assert.deepEqual(current(), original);
});

it("moves duplicate chart categories by value and rejects ambiguous edits without recording undo", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cs-chart-dup-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  listedCoverProject(root);
  const control = "element.chart.data.set";
  const session = openSession(root, {
    allowedControlIds: ["insert.chart", control, "chrome.history.undo"],
  });
  insertChart(session, "insert.chart");
  const cols = ["类目", "数值", "数量"];
  const rows = [
    ["A", 1, 2],
    ["区域组", 394, 396],
    ["B", 3, 4],
    ["区域组", 19, 23],
  ];
  const data = {
    cols,
    rows,
    categoryLevels: [["P", "Q", "Q", "R"], rows.map((r) => String(r[0]))],
  };
  setChartData(session, control, data);
  setChartData(session, control, { cols, rows: [rows[3]!, rows[0]!, rows[1]!, rows[2]!] });
  const current = () => renderModel(session).elements.at(-1)!.chartData;
  assert.deepEqual(current()?.categoryLevels?.[0], ["R", "P", "Q", "Q"]);
  assert.ok(undo(session));
  assert.deepEqual(current(), data);
  const depth = session.undoStack.length;
  assert.throws(
    () =>
      setChartData(session, control, {
        cols,
        rows: [["区域组", 9, 6], rows[0]!, ["区域组", 7, 5], rows[2]!],
      }),
    /重排行请保留父级分组列/,
  );
  assert.equal(session.undoStack.length, depth);
  assert.deepEqual(current(), data);
});
