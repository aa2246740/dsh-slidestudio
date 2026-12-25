import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import {
  buildCanvasTable,
  findTableCell,
  resolveTableCellCoord,
  stepTableCell,
  syncTableSelection,
  tableCoveredCells,
} from "../public/table-paint.js";

test("legacy spans are bounded by actual table dimensions", () => {
  assert.equal(tableCoveredCells([[{ text: "A", rowSpan: 100, colSpan: 100 }]]).size, 0);
});

test("table paint skips rowSpan/colSpan covered cells and keeps logical cell lookup", () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    /** @type {import("../types/app/table-paint.js").TableRows} */
    const rows = [
      [
        { text: "分类", bold: true },
        { text: "机构", bold: true },
        { text: "数值", bold: true },
      ],
      [{ text: "一类", rowSpan: 2, align: ["center", "middle"] }, { text: "华东" }, { text: "10" }],
      [{ text: "" }, { text: "华南" }, { text: "20" }],
    ];
    assert.deepEqual([...tableCoveredCells(rows)], ["2:0"]);

    const table = buildCanvasTable(
      /** @type {any} */ ({
        id: "tbl-1",
        type: "table",
        bounds: [40, 80, 300, 120],
        columnWidths: [1, 2, 1],
        rowHeights: [2, 1, 1],
        tableRows: rows,
      }),
      {
        interactive: true,
        selected: true,
        anchor: { row: 2, col: 1 },
        active: { row: 2, col: 2 },
        onSelectCell() {},
        onEditCell() {},
      },
    );
    dom.window.document.body.append(table);

    assert.equal(table.style.tableLayout, "fixed");
    const cols = [...table.querySelectorAll("colgroup col")].map((c) => /** @type {HTMLElement} */ (c).style.width);
    assert.deepEqual(cols, ["25%", "50%", "25%"]);
    // Row 0 lives in <thead> with <th scope="col"> when headerRow !== false; body rows live in <tbody>.
    const firstHeader = table.querySelector("thead > tr:nth-child(1) > th:nth-child(1)");
    assert.equal(firstHeader?.textContent, "分类");
    assert.equal(firstHeader?.getAttribute("scope"), "col");
    assert.equal(table.querySelector("tbody > tr:nth-child(1) > td:nth-child(1)")?.textContent, "一类");
    assert.equal(table.rows[0].cells.length, 3);
    assert.equal(table.rows[1].cells.length, 3);
    assert.equal(table.rows[1].cells[0].rowSpan, 2);
    // Covered placeholder at (2, 0) must not emit an extra <td>.
    assert.equal(table.rows[2].cells.length, 2);
    assert.equal(table.rows[2].cells[0].textContent, "华南");
    assert.equal(findTableCell(table, 2, 1)?.textContent, "华南");
    assert.equal(findTableCell(table, 2, 2)?.textContent, "20");
    assert.ok(findTableCell(table, 2, 2)?.classList.contains("is-cell"));
    assert.ok(findTableCell(table, 2, 1)?.classList.contains("is-cell-range"));

    syncTableSelection(table, { row: 1, col: 0 }, { row: 1, col: 0 });
    assert.ok(findTableCell(table, 1, 0)?.classList.contains("is-cell"));
    assert.ok(!findTableCell(table, 2, 2)?.classList.contains("is-cell"));

    // Covered coordinate (2, 0) under rowSpan=2 origin (1, 0) resolves back to (1, 0),
    // never to visual cell index (2, 0) which holds "华南".
    assert.deepEqual(resolveTableCellCoord(rows, 2, 0), { row: 1, col: 0 });
    assert.equal(findTableCell(table, 2, 0)?.textContent, "一类");
    assert.equal(findTableCell(table, 99, 99), null);
    syncTableSelection(table, { row: 2, col: 0 }, { row: 2, col: 0 });
    assert.ok(findTableCell(table, 1, 0)?.classList.contains("is-cell"));
    assert.ok(!findTableCell(table, 2, 1)?.classList.contains("is-cell"));
    assert.deepEqual(stepTableCell(rows, 1, 0, 0, 1), { row: 1, col: 1 });
    assert.deepEqual(stepTableCell(rows, 2, 1, 0, -1), { row: 1, col: 0 });
  } finally {
    globalThis.document = previous;
    dom.window.close();
  }
});

test("dense multi-row tables shrink font size and row heights to stay within bounds", () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const rows = Array.from({ length: 21 }, (_, r) => [{ text: r === 0 ? "表头" : `行${r}` }, { text: String(r) }]);
    const table = buildCanvasTable(
      /** @type {any} */ ({
        id: "tbl-dense",
        type: "table",
        bounds: [60, 100, 340, 380],
        rowHeights: rows.map((_, i) => (i === 0 ? 2 : 1)),
        tableRows: rows,
      }),
      {
        interactive: false,
        selected: false,
        anchor: { row: 0, col: 0 },
        active: { row: 0, col: 0 },
        onSelectCell() {},
        onEditCell() {},
      },
    );
    assert.ok(table.classList.contains("is-dense"));
    assert.equal(table.style.fontSize, "9.5px");
    assert.equal(table.rows[0].style.height, `${(2 / 22) * 100}%`);
  } finally {
    globalThis.document = previous;
    dom.window.close();
  }
});
