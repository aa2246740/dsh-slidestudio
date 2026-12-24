import JSZip from "jszip";
import { categoryGroups } from "@open-slidestudio/pptd-v2";
import type { ChartExportSeries } from "./chart-map.js";
import { escapeXml, parseRelationships, readRequiredXml, relsPartOf, resolveTargetPart } from "./export-ooxml-xml.js";

export type WorksheetSeries = Pick<ChartExportSeries, "name" | "values" | "missing">;
export type CategoryWorksheet = {
  /** CT_MultiLvlStrData orders levels from the leaf outwards. */
  labels: [leaves: string[], ...parents: string[][]];
  series: WorksheetSeries[];
};

/** Only the first point of each parent run carries its name, in both Office caches. */
export function categoryWorksheet(
  levels: string[][] | undefined,
  series: WorksheetSeries[],
): CategoryWorksheet | undefined {
  if (!levels) return undefined;
  const leaves = levels.at(-1);
  if (!leaves || levels.length < 2 || levels.length > 3 || levels.some((level) => level.length !== leaves.length)) {
    throw new Error("Invalid chart categoryLevels");
  }
  const parents = levels.slice(0, -1).map((level, index) => {
    const starts = Array<string>(level.length).fill("");
    for (const group of categoryGroups(level, levels.slice(0, index))) {
      starts[group.start] = group.label;
    }
    return starts;
  });
  return { labels: [leaves, ...parents.reverse()], series };
}

function columnName(index: number): string {
  let name = "";
  for (let column = index; column > 0; column = Math.floor((column - 1) / 26)) {
    name = String.fromCharCode(65 + ((column - 1) % 26)) + name;
  }
  return name;
}

function columnNumber(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n;
}

/**
 * ptCount is the category span, including gaps. WPS drops charts with an empty
 * cache and paints synthetic "0" labels on omitted bar points, so write explicit
 * blank points (<c:v/>) for every missing cell and display blanks as gaps.
 */
function stripMissingNumCachePoints(xml: string, series: readonly WorksheetSeries[]): string {
  if (!series.some((s) => s.missing?.some(Boolean))) return xml;
  let seriesIndex = 0;
  const patched = xml.replace(/<c:ser>[\s\S]*?<\/c:ser>/g, (block) => {
    const missing = series[seriesIndex]?.missing;
    seriesIndex += 1;
    if (!missing?.some(Boolean)) return block;
    return block.replace(/<c:numCache>[\s\S]*?<\/c:numCache>/g, (cache) =>
      cache
        .replace(/<c:ptCount val="\d+"\/>/, `<c:ptCount val="${missing.length}"/>`)
        .replace(/<c:pt idx="(\d+)">[\s\S]*?<\/c:pt>/g, (pt, idx: string) =>
          missing[Number(idx)] ? `<c:pt idx="${idx}"><c:v/></c:pt>` : pt,
        ),
    );
  });
  return patched.replace(/<c:dispBlanksAs val="[^"]+"\/>/, '<c:dispBlanksAs val="gap"/>');
}

async function openChartWorkbook(
  zip: JSZip,
  part: string,
): Promise<{
  target: string;
  workbook: JSZip;
}> {
  const relationships = await readRequiredXml(zip, relsPartOf(part), "chart relationships");
  const link = parseRelationships(relationships).find((rel) => rel.type.endsWith("/package"));
  if (!link || link.mode === "External") throw new Error(`Missing chart workbook for ${part}`);
  const target = resolveTargetPart(part, link.target);
  const embedded = zip.file(target);
  if (!embedded) throw new Error(`Missing chart workbook ${target}`);
  return { target, workbook: await JSZip.loadAsync(await embedded.async("uint8array")) };
}

/**
 * pptxgenjs 3.12 shifts label cells to the right on every row and reuses the
 * first shared string for all categories. Rebuild the grid in written series
 * order, with outer groups first, then leaves and numeric series.
 */
async function writeWorksheet(zip: JSZip, part: string, data: CategoryWorksheet): Promise<void> {
  const { target, workbook } = await openChartWorkbook(zip, part);
  const sheetPath = "xl/worksheets/sheet1.xml";
  const sheet = await readRequiredXml(workbook, sheetPath, "chart worksheet");
  const [leaves] = data.labels;
  const levels = data.labels.slice().reverse();
  const columns = data.series.map((series, index) => ({
    ...series,
    column: columnName(index + levels.length + 1),
  }));
  const dimension = `A1:${columnName(columns.length + levels.length)}${leaves.length + 1}`;
  const strings = new Map<string, number>();
  let count = 0;
  function stringCell(address: string, text: string): string {
    if (!text) return "";
    const index = strings.get(text) ?? strings.size;
    strings.set(text, index);
    count += 1;
    return `<c r="${address}" t="s"><v>${index}</v></c>`;
  }
  const header = columns.map(({ name, column }) => stringCell(`${column}1`, name)).join("");
  const rows = leaves.map((_, index) => {
    const row = index + 2;
    const label = levels.map((level, i) => stringCell(columnName(i + 1) + row, level[index]!)).join("");
    const values = columns
      .map(({ column, values, missing }) =>
        missing?.[index] ? "" : `<c r="${column}${row}"><v>${values[index] ?? 0}</v></c>`,
      )
      .join("");
    return `<row r="${row}">${label}${values}</row>`;
  });
  workbook.file(
    sheetPath,
    sheet
      .replace(/<dimension\b[^>]*\/>/, `<dimension ref="${dimension}"/>`)
      .replace(/<sheetData>[\s\S]*?<\/sheetData>/, `<sheetData><row r="1">${header}</row>${rows.join("")}</sheetData>`),
  );
  const entries = Array.from(strings.keys(), (value) => `<si><t xml:space="preserve">${escapeXml(value)}</t></si>`);
  workbook.file(
    "xl/sharedStrings.xml",
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${count}" uniqueCount="${strings.size}">${entries.join("")}</sst>`,
  );
  const tablePath = "xl/tables/table1.xml";
  const table = await readRequiredXml(workbook, tablePath, "chart table");
  workbook.file(tablePath, table.replace(/\bref="[^"]*"/, `ref="${dimension}"`));
  zip.file(target, await workbook.generateAsync({ type: "uint8array" }));
}

function collectSeriesWorkbookEdits(
  patchedXml: string,
  series: readonly WorksheetSeries[],
): Map<number, Map<string, "blank" | "zero">> {
  const seriesRefs: Array<{ col: string; startRow: number } | null> = [];
  for (const match of patchedXml.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)) {
    const formula = match[0].match(/<c:val>[\s\S]*?<c:numRef>[\s\S]*?<c:f>([^<]+)<\/c:f>/)?.[1] ?? "";
    const cellMatch = formula.match(/!\$([A-Z]+)\$(\d+)(?::\$\1\$(\d+))?$/);
    seriesRefs.push(cellMatch ? { col: cellMatch[1]!, startRow: Number(cellMatch[2]) } : null);
  }
  const rowEdits = new Map<number, Map<string, "blank" | "zero">>();
  series.forEach((s, idx) => {
    const ref = seriesRefs[idx];
    if (!ref) return;
    s.values.forEach((val, rowIdx) => {
      const isMissing = Boolean(s.missing?.[rowIdx]);
      if (!isMissing && val !== 0) return;
      const excelRow = ref.startRow + rowIdx;
      const cols = rowEdits.get(excelRow) ?? new Map<string, "blank" | "zero">();
      cols.set(ref.col, isMissing ? "blank" : "zero");
      rowEdits.set(excelRow, cols);
    });
  });
  return rowEdits;
}

function patchWorksheetRowCells(
  rowNum: number,
  inner: string,
  edits: Map<string, "blank" | "zero">,
): { changed: boolean; xml: string } {
  const cellPattern = /<c\b[^>]*\br="([A-Z]+)\d+"[^>]*>(?:[\s\S]*?<\/c>)?|<c\b[^>]*\br="([A-Z]+)\d+"[^>]*\/>/g;
  const cells: Array<{ colNum: number; xml: string }> = [];
  const seenCols = new Set<string>();
  let changed = false;
  for (const m of inner.matchAll(cellPattern)) {
    const col = (m[1] || m[2] || "").toUpperCase();
    seenCols.add(col);
    const edit = edits.get(col);
    if (edit === "blank") {
      changed = true;
      continue;
    }
    if (edit === "zero" && !/<v>[^<]+<\/v>/.test(m[0])) {
      changed = true;
      cells.push({ colNum: columnNumber(col), xml: `<c r="${col}${rowNum}"><v>0</v></c>` });
      continue;
    }
    cells.push({ colNum: columnNumber(col), xml: m[0] });
  }
  for (const [col, edit] of edits) {
    if (edit === "zero" && !seenCols.has(col)) {
      changed = true;
      cells.push({ colNum: columnNumber(col), xml: `<c r="${col}${rowNum}"><v>0</v></c>` });
    }
  }
  cells.sort((a, b) => a.colNum - b.colNum);
  return { changed, xml: cells.map((c) => c.xml).join("") };
}

/**
 * Synchronize single-level chart embedded workbooks and `<c:numCache>` with
 * PPTD source truth:
 *  - Remove synthetic `0` cells and cache points when the source cell was null/blank.
 *  - Restore `<v>0</v>` in embedded workbook cells when pptxgenjs dropped explicit `0`.
 */
export async function patchChartSeriesValues(
  zip: JSZip,
  part: string,
  xml: string,
  series: readonly WorksheetSeries[],
): Promise<string> {
  const needsWorkbookSync = series.some(
    (s) => s.missing?.some(Boolean) || s.values.some((val, idx) => !s.missing?.[idx] && val === 0),
  );
  const patchedXml = stripMissingNumCachePoints(xml, series);
  if (!needsWorkbookSync) return patchedXml;
  const rowEdits = collectSeriesWorkbookEdits(patchedXml, series);
  if (!rowEdits.size) return patchedXml;

  const { target, workbook } = await openChartWorkbook(zip, part);
  const sheetPath = "xl/worksheets/sheet1.xml";
  const sheet = await readRequiredXml(workbook, sheetPath, "chart worksheet");
  let changed = false;

  const updatedSheet = sheet.replace(/<row\b([^>]*)>([\s\S]*?)<\/row>/g, (rowXml, attrs: string, inner: string) => {
    const rMatch = attrs.match(/\br="(\d+)"/);
    if (!rMatch) return rowXml;
    const rowNum = Number(rMatch[1]);
    const edits = rowEdits.get(rowNum);
    if (!edits?.size) return rowXml;
    const patchedRow = patchWorksheetRowCells(rowNum, inner, edits);
    if (!patchedRow.changed) return rowXml;
    changed = true;
    return `<row${attrs}>${patchedRow.xml}</row>`;
  });

  if (changed) {
    workbook.file(sheetPath, updatedSheet);
    zip.file(target, await workbook.generateAsync({ type: "uint8array" }));
  }
  return patchedXml;
}

export async function patchMultiLevelCategories(
  zip: JSZip,
  part: string,
  xml: string,
  data: CategoryWorksheet,
): Promise<string> {
  await writeWorksheet(zip, part, data);
  // The generator emits empty c:pt elements for continuation cells. Omit
  // those points so Office spans the parent label until the next run.
  let categories = xml.replace(/<c:multiLvlStrCache>[\s\S]*?<\/c:multiLvlStrCache>/g, (cache) =>
    cache.replace(/<c:pt idx="\d+"><c:v><\/c:v><\/c:pt>/g, ""),
  );
  categories = stripMissingNumCachePoints(categories, data.series);
  // Combo generation drops catAxisMultiLevelLabels. Restore it on both axes,
  // after the optional skip counts and before extLst (CT_CatAx).
  return categories.replace(/<c:catAx>[\s\S]*?<\/c:catAx>/g, (axis) =>
    axis
      .replace(/<c:noMultiLvlLbl\b[^>]*\/>/g, "")
      .replace(/(?=<c:extLst\b|<\/c:catAx>)/, '<c:noMultiLvlLbl val="0"/>'),
  );
}
