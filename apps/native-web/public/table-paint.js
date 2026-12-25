import { tableA11y } from "./canvas-a11y.js";
/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */
/** @import { CellCoord, CellRange, TableBuildOpts, TableCell, TableDensity, TableRows } from "../types/app/table-paint.js" */

/**
 * @param {TableRows} rows
 * @returns {Map<string, CellCoord>}
 */
function tableCoveredOrigins(rows) {
  /** @type {Map<string, CellCoord>} */
  const covered = new Map();
  rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (covered.has(`${r}:${c}`)) return;
      const rs = Math.min(rows.length - r, Math.max(1, Math.floor(Number(cell.rowSpan) || 1)));
      const cs = Math.min(row.length - c, Math.max(1, Math.floor(Number(cell.colSpan) || 1)));
      for (let dr = 0; dr < rs; dr += 1) {
        for (let dc = 0; dc < cs; dc += 1) {
          if (dr || dc) covered.set(`${r + dr}:${c + dc}`, { row: r, col: c });
        }
      }
    });
  });
  return covered;
}

/** @param {TableRows} rows @returns {Set<string>} */
export function tableCoveredCells(rows) {
  return new Set(tableCoveredOrigins(rows).keys());
}

/** @param {TableRows} rows @param {number} row @param {number} col @returns {CellCoord} */
export function resolveTableCellCoord(rows, row, col) {
  return tableCoveredOrigins(rows).get(`${row}:${col}`) ?? { row, col };
}

/** @param {TableRows} rows @param {number} row @param {number} col @param {number} dr @param {number} dc @returns {CellCoord} */
export function stepTableCell(rows, row, col, dr, dc) {
  const rowCount = rows.length;
  const colCount = rows[0]?.length || 0;
  if (!rowCount || !colCount) return { row: 0, col: 0 };
  const origin = resolveTableCellCoord(rows, row, col);
  const cell = rows[origin.row]?.[origin.col];
  const rs = Math.max(1, Math.floor(Number(cell?.rowSpan) || 1));
  const cs = Math.max(1, Math.floor(Number(cell?.colSpan) || 1));
  const rawRow = dr > 0 ? origin.row + rs + dr - 1 : origin.row + dr;
  const rawCol = dc > 0 ? origin.col + cs + dc - 1 : origin.col + dc;
  const clampedRow = Math.max(0, Math.min(rawRow, rowCount - 1));
  const clampedCol = Math.max(0, Math.min(rawCol, colCount - 1));
  return resolveTableCellCoord(rows, clampedRow, clampedCol);
}

/** @param {HTMLTableElement | null} table @param {number} row @param {number} col @returns {HTMLTableCellElement | null} */
export function findTableCell(table, row, col) {
  if (!table) return null;
  const direct = /** @type {HTMLTableCellElement | null} */ (
    table.querySelector(`th[data-row="${row}"][data-col="${col}"], td[data-row="${row}"][data-col="${col}"]`)
  );
  if (direct) return direct;
  for (const td of table.querySelectorAll("th, td")) {
    const cell = /** @type {HTMLTableCellElement} */ (td);
    const r = Number(cell.dataset.row);
    const c = Number(cell.dataset.col);
    if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
    const rs = Math.max(1, Number(cell.rowSpan) || 1);
    const cs = Math.max(1, Number(cell.colSpan) || 1);
    if (row >= r && row < r + rs && col >= c && col < c + cs) {
      return cell;
    }
  }
  return null;
}

/** @param {HTMLTableElement | null} table @param {CellCoord} anchor @param {CellCoord} cell */
export function syncTableSelection(table, anchor, cell) {
  if (!table) return;
  const r1 = Math.min(anchor.row, cell.row);
  const r2 = Math.max(anchor.row, cell.row);
  const c1 = Math.min(anchor.col, cell.col);
  const c2 = Math.max(anchor.col, cell.col);
  for (const node of table.querySelectorAll("th, td")) {
    const td = /** @type {HTMLTableCellElement} */ (node);
    td.classList.remove("is-cell", "is-cell-range");
    const r = Number(td.dataset.row);
    const c = Number(td.dataset.col);
    if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
    const rEnd = r + Math.max(1, Number(td.rowSpan) || 1) - 1;
    const cEnd = c + Math.max(1, Number(td.colSpan) || 1) - 1;
    if (cell.row >= r && cell.row <= rEnd && cell.col >= c && cell.col <= cEnd) {
      td.classList.add("is-cell");
    } else if (r <= r2 && rEnd >= r1 && c <= c2 && cEnd >= c1) {
      td.classList.add("is-cell-range");
    }
  }
}

/** @param {unknown} hex */
function hexLuminance(hex) {
  if (typeof hex !== "string") return null;
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  const [r = 0, g = 0, b = 0] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** @param {HTMLTableElement} table @param {RenderElement} el */
function appendTableColgroup(table, el) {
  const colWidths = Array.isArray(el.columnWidths) ? el.columnWidths : [];
  const colSum = colWidths.reduce((sum, width) => sum + (Number(width) > 0 ? Number(width) : 0), 0);
  if (!(colSum > 0)) return;
  table.style.tableLayout = "fixed";
  const colgroup = document.createElement("colgroup");
  for (const width of colWidths) {
    const col = document.createElement("col");
    const fraction = Number(width) > 0 ? (Number(width) / colSum) * 100 : 0;
    col.style.width = `${fraction}%`;
    colgroup.append(col);
  }
  table.append(colgroup);
}

/** @param {HTMLTableCellElement} td @param {number} rowH @param {TableDensity} density */
function applyCellDensity(td, rowH, density) {
  const { dense, border, rowCount, tableFontPx, style, unit } = density;
  if (style?.borderWidthPt !== undefined) td.style.borderWidth = style.borderWidthPt * unit + "px";
  if (dense) {
    // Collapsed borders share one edge. Reserve the outer half-edges and rounding too.
    const room = Math.max(1, rowH - border - border / rowCount - 0.25);
    const font = Math.min(tableFontPx, room / 1.12);
    const padding = style?.cellPaddingYPt === undefined ? 1 : style.cellPaddingYPt * unit;
    const line = Math.max(font, Math.min(font * 1.12, room - 2 * padding));
    td.style.fontSize = font + "px";
    td.style.lineHeight = line + "px";
    td.style.paddingBlock = Math.max(0, Math.min(padding, (room - line) / 2)) + "px";
  } else if (style?.cellPaddingYPt !== undefined) {
    td.style.paddingBlock = style.cellPaddingYPt * unit + "px";
  }
}

/** @param {HTMLTableCellElement} td @param {number} ri @param {number} ci @param {number} rs @param {number} cs @param {CellRange} range @param {TableBuildOpts} opts */
function attachCellInteraction(td, ri, ci, rs, cs, range, opts) {
  const rEnd = ri + rs - 1;
  const cEnd = ci + cs - 1;
  const inActive = opts.active.row >= ri && opts.active.row <= rEnd && opts.active.col >= ci && opts.active.col <= cEnd;
  const inRange = ri <= range.r2 && rEnd >= range.r1 && ci <= range.c2 && cEnd >= range.c1;
  if (opts.selected && inActive) td.classList.add("is-cell");
  else if (opts.selected && inRange) td.classList.add("is-cell-range");
  td.addEventListener("click", (ev) => opts.onSelectCell(ev, ri, ci));
  td.addEventListener("dblclick", (ev) => opts.onEditCell(ev, ri, ci));
}

/** @param {HTMLTableCellElement} td @param {TableCell} cell @param {string} tableBorderColor @param {boolean} isHeader */
function applyCellPresentation(td, cell, tableBorderColor, isHeader) {
  if (cell.bold) td.style.fontWeight = "700";
  if (cell.color) td.style.color = cell.color;
  if (cell.fill) td.style.background = cell.fill;
  const cellLum = hexLuminance(cell.fill);
  const borderColor = tableBorderColor || (cellLum !== null && cellLum < 0.25 ? "#27303A" : "");
  if (borderColor) td.style.borderColor = borderColor;
  if (cell.align?.[0]) td.style.textAlign = cell.align[0];
  if (cell.align?.[1]) td.style.verticalAlign = cell.align[1];
  if (isHeader) td.classList.add("is-header");
}

/** @param {TableCell} cell @param {number} ri @param {number} ci @param {string} tableBorderColor @param {number} rowH @param {TableDensity} density @param {CellRange} range @param {TableBuildOpts} opts @param {boolean} isHeader */
function buildTableCell(cell, ri, ci, tableBorderColor, rowH, density, range, opts, isHeader) {
  const td = document.createElement(isHeader ? "th" : "td");
  if (isHeader) td.scope = "col";
  applyCellDensity(td, rowH, density);
  td.dataset.row = String(ri);
  td.dataset.col = String(ci);
  td.textContent = cell.text || "";
  applyCellPresentation(td, cell, tableBorderColor, isHeader);
  const rs = cell.rowSpan && cell.rowSpan > 1 ? Math.floor(cell.rowSpan) : 1;
  const cs = cell.colSpan && cell.colSpan > 1 ? Math.floor(cell.colSpan) : 1;
  if (rs > 1) td.rowSpan = rs;
  if (cs > 1) td.colSpan = cs;
  if (opts.interactive) attachCellInteraction(td, ri, ci, rs, cs, range, opts);
  return td;
}

/** @param {HTMLTableElement} table @param {string} caption */
function appendTableCaption(table, caption) {
  if (!caption) return;
  const captionEl = document.createElement("caption");
  captionEl.className = "sr-only";
  captionEl.textContent = caption;
  table.append(captionEl);
}

/**
 * @param {HTMLTableElement} table
 * @param {TableRows} rows
 * @param {boolean} hasHeaderRow
 * @param {{ tableBorderColor: string; avgRowH: number; rowHeights: number[] | null; rowSum: number; tableH: number; density: TableDensity; range: CellRange; opts: TableBuildOpts; covered: Map<string, CellCoord> }} ctx
 */
function appendTableSections(table, rows, hasHeaderRow, ctx) {
  const { tableBorderColor, avgRowH, rowHeights, rowSum, tableH, density, range, opts, covered } = ctx;
  const rowCount = rows.length;
  const row0SpansDown = Boolean(rows[0]?.some((cell) => Number(cell.rowSpan) > 1));
  const thead = hasHeaderRow && rowCount > 0 && !row0SpansDown ? document.createElement("thead") : null;
  const tbody = document.createElement("tbody");

  rows.forEach((row, ri) => {
    const tr = document.createElement("tr");
    const isHeader = hasHeaderRow && ri === 0;
    let rowH = avgRowH;
    const rh = rowHeights && rowSum > 0 && tableH > 0 ? Number(rowHeights[ri]) : 0;
    if (rh > 0) {
      rowH = (rh / rowSum) * tableH;
      // Percentage heights let the browser deduct the collapsed outer borders once.
      tr.style.height = density.dense ? (rh / rowSum) * 100 + "%" : rowH + "px";
    }
    row.forEach((cell, ci) => {
      if (covered.has(`${ri}:${ci}`)) return;
      const bounded = {
        ...cell,
        rowSpan: Math.min(rowCount - ri, cell.rowSpan ?? 1),
        colSpan: Math.min(row.length - ci, cell.colSpan ?? 1),
      };
      tr.append(buildTableCell(bounded, ri, ci, tableBorderColor, rowH, density, range, opts, isHeader));
    });
    if (thead && ri === 0) thead.append(tr);
    else tbody.append(tr);
  });
  if (thead) table.append(thead);
  table.append(tbody);
}

/** @param {RenderElement} el @param {TableBuildOpts} opts @returns {HTMLTableElement} */
export function buildCanvasTable(el, opts) {
  const rows = el.tableRows || [];
  const { hasHeaderRow, caption } = tableA11y(el);
  const table = document.createElement("table");
  table.className = "el-table";
  appendTableCaption(table, caption);

  const cellLums = rows
    .flat()
    .map((c) => hexLuminance(c.fill))
    .filter((v) => v !== null);
  const isDarkTable = cellLums.length > 0 && cellLums.filter((v) => v < 0.25).length * 2 >= cellLums.length;
  const tableBorderColor = el.border?.color || (isDarkTable ? "#27303A" : "");
  if (isDarkTable) table.style.background = "transparent";
  if (el.fontFamily) table.style.fontFamily = el.fontFamily;
  appendTableColgroup(table, el);

  const tableH = Number(el.bounds?.[3]) || 0;
  const rowCount = rows.length;
  const avgRowH = tableH > 0 && rowCount > 0 ? tableH / rowCount : 0;
  const style = el.templateTableStyle;
  const unit = style?.scaleFont === false ? 1 : 4 / 3;
  if (style?.fontPt !== undefined) table.style.fontSize = style.fontPt * unit + "px";
  const dense = avgRowH > 0 && avgRowH < 24;
  const border = Math.ceil((style?.borderWidthPt ?? 0.75) * unit);
  if (dense) {
    const denseFont = Math.max(8, Math.min(11.5, Math.round(avgRowH * 0.52 * 2) / 2));
    table.classList.add("is-dense");
    const requested = style?.fontPt === undefined ? denseFont : style.fontPt * unit;
    table.style.fontSize = Math.min(requested, Math.max(1, (avgRowH - border - 1) / 1.12)) + "px";
  }
  const density = { dense, border, rowCount, tableFontPx: parseFloat(table.style.fontSize), style, unit };

  const rowHeights = Array.isArray(el.rowHeights) && el.rowHeights.length === rowCount ? el.rowHeights : null;
  const rowSum = rowHeights
    ? rowHeights.reduce((sum, height) => sum + (Number(height) > 0 ? Number(height) : 0), 0)
    : 0;
  const covered = tableCoveredOrigins(rows);
  const range = {
    r1: Math.min(opts.anchor.row, opts.active.row),
    r2: Math.max(opts.anchor.row, opts.active.row),
    c1: Math.min(opts.anchor.col, opts.active.col),
    c2: Math.max(opts.anchor.col, opts.active.col),
  };
  appendTableSections(table, rows, hasHeaderRow, {
    tableBorderColor,
    avgRowH,
    rowHeights,
    rowSum,
    tableH,
    density,
    range,
    opts,
    covered,
  });
  return table;
}
