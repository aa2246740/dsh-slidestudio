import type { ChartData } from "./types.js";

export function columnIndex(
  input: { data: { cols: readonly string[] } },
  encodedName: string | undefined,
  fallback: number,
): number {
  const encoded = encodedName ? input.data.cols.indexOf(encodedName) : -1;
  if (encoded >= 0) return encoded;
  return Math.min(Math.max(0, fallback), Math.max(0, input.data.cols.length - 1));
}

export function finiteNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function missingObservation(cell: unknown): boolean {
  return cell == null || (typeof cell === "string" && !cell.trim()) || !Number.isFinite(Number(cell));
}

export function chartNumberCell(cell: string | number | null | undefined) {
  if (cell == null) return null;
  const text = String(cell).trim();
  if (!text) return null;
  const grouped = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text);
  return Number(grouped ? text.replaceAll(",", "") : text);
}

/** The grid always starts with the category, including reversed bar encodings. */
export function chartGridData(data: ChartData | undefined, categoryIndex: number) {
  const cols = data?.cols.length ? [...data.cols] : ["类目", "数值"];
  const rows: ChartData["rows"] = data?.rows.length
    ? data.rows.map((row) => cols.map((_, i) => row[i] ?? ""))
    : [
        ["2024", 1],
        ["2025", 2],
      ];
  if (categoryIndex > 0) {
    cols.unshift(...cols.splice(categoryIndex, 1));
    for (const row of rows) row.unshift(...row.splice(categoryIndex, 1));
  }
  const parents = data?.categoryLevels?.[1] && data.categoryLevels[0]?.slice();
  const middle = data?.categoryLevels?.[2] && data.categoryLevels[1]?.slice();
  return { cols, rows, parents, ...(middle ? { middle } : {}) };
}

class InvalidChartNumber extends Error {}

/** Save an independent snapshot in the original PPTD column order. */
export function chartDraftData(
  cols: string[],
  rows: ChartData["rows"],
  parents?: string[],
  categoryIndex = 0,
  originalRows?: ChartData["rows"],
  middle?: string[],
): ChartData {
  const next = rows.map((row) =>
    cols.map((_, i) => {
      if (!i) return String(row[0] ?? "");
      const value = chartNumberCell(row[i]);
      if (value !== null && !Number.isFinite(value)) throw new InvalidChartNumber("图表数值无效");
      return value;
    }),
  );
  const leaves = next.map((row) => String(row[0]));
  if (parents && originalRows) parents = matchChartParents(next, originalRows, parents);
  if (middle && originalRows) middle = matchChartParents(next, originalRows, middle);
  const names = [...cols];
  if (categoryIndex > 0) {
    names.splice(categoryIndex, 0, ...names.splice(0, 1));
    for (const row of next) row.splice(categoryIndex, 0, ...row.splice(0, 1));
  }
  return {
    cols: names,
    rows: next,
    ...(parents ? { categoryLevels: [[...parents], ...(middle ? [[...middle]] : []), leaves] } : {}),
  };
}

/** Quoted CSV or TSV with unquoted grouped numbers. */
export function parseDelimitedTable(text: string) {
  const delimiter = text.includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? "\n";
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
      continue;
    }
    if (ch === '"' && !field.trim()) {
      quoted = true;
      continue;
    }
    if (ch !== delimiter && ch !== "\n" && ch !== "\r") {
      field += ch;
      continue;
    }
    row.push(field.trim());
    field = "";
    if (ch !== delimiter) {
      if (row.length > 1 || row[0]) rows.push(row);
      row = [];
      if (ch === "\r" && text[i + 1] === "\n") i++;
    }
  }
  if (quoted) throw new Error("粘贴未应用：引号未闭合。");
  return rows;
}

function rowSignature(row: ChartData["rows"][number]): string {
  return JSON.stringify(row.slice(1).map(chartNumberCell));
}

function hasUniqueParent(indices: number[], parents: string[]): boolean {
  return indices.length > 0 && indices.every((j) => parents[j] === parents[indices[0]!]);
}

function buildLeafGroups(original: ChartData["rows"]): Map<string, Set<number>> {
  const groups = new Map<string, Set<number>>();
  original.forEach((row, i) => {
    const name = String(row[0] ?? "");
    const bucket = groups.get(name) ?? new Set<number>();
    bucket.add(i);
    groups.set(name, bucket);
  });
  return groups;
}

/** Match whole batches before considering position. The grid has the category first. */
export function matchChartParents(rows: ChartData["rows"], original: ChartData["rows"], parents: string[]) {
  const groups = buildLeafGroups(original);
  const keys = original.map(rowSignature);
  const result: (string | undefined)[] = rows.map(() => undefined);
  const take = (i: number, candidates: Set<number>, j: number) => {
    result[i] = parents[j];
    candidates.delete(j);
  };
  // Reserve stationary rows before an edit can consume an unchanged sibling's identical signature.
  rows.forEach((row, i) => {
    const candidates = groups.get(String(row[0] ?? ""));
    if (candidates?.has(i) && keys[i] === rowSignature(row)) take(i, candidates, i);
  });
  rows.forEach((row, i) => {
    const candidates = groups.get(String(row[0] ?? ""));
    if (!candidates || result[i] !== undefined) return;
    const key = rowSignature(row);
    const matches = [...candidates].filter((j) => keys[j] === key);
    if (hasUniqueParent(matches, parents)) take(i, candidates, matches[0]!);
  });
  rows.forEach((row, i) => {
    const candidates = groups.get(String(row[0] ?? ""));
    if (!candidates || result[i] !== undefined) return;
    const remaining = [...candidates];
    if (hasUniqueParent(remaining, parents)) take(i, candidates, remaining[0]!);
    else if (candidates.has(i)) take(i, candidates, i);
  });
  return rows.map((row, i) => {
    if (result[i] !== undefined) return result[i];
    const candidates = groups.get(String(row[0] ?? ""));
    if (!candidates) return parents[i] ?? parents.at(-1) ?? "";
    const remaining = [...candidates];
    if (hasUniqueParent(remaining, parents)) {
      candidates.delete(remaining[0]!);
      return parents[remaining[0]!]!;
    }
    throw new Error("多级分组图含同名类目，重排行请保留父级分组列");
  });
}

function detectPasteHeader(
  first: string[],
  names: string[],
  parents: string[] | undefined,
  middle: string[] | undefined,
) {
  const parentTitle = /^(父级分组|分组|parent|group)$/i.test(first[0] ?? "");
  const depth = middle ? 2 : 1;
  const grouped =
    Boolean(parents) &&
    (first.length === names.length + depth || (parentTitle && first.length > 2 && first[depth] === names[0]));
  const offset = grouped ? depth : 0;
  const category = first[offset] ?? "";
  const tail = first.slice(offset + 1);
  const numericTail = tail.every((cell) => !cell || Number.isFinite(chartNumberCell(cell)));
  const matchesHeaderNames = tail.every((cell, i) => cell === names[i + 1]);
  const headerCategory =
    /^(category|分类|类目|s1|s2|数值)$/i.test(category) || category === names[0] || (grouped && parentTitle);
  const header = (!numericTail || matchesHeaderNames) && headerCategory;
  return { grouped, offset, header };
}

export function pasteChartTable(
  text: string,
  names: string[],
  rows: ChartData["rows"],
  parents?: string[],
  middle?: string[],
) {
  const parsed = parseDelimitedTable(text);
  const first = parsed[0];
  if (!first || first.length < 2) return;
  const { grouped, offset, header } = detectPasteHeader(first, names, parents, middle);
  const body = header ? parsed.slice(1) : parsed;
  if (!body.length) return;
  const cols = header ? first.slice(offset).map((name, i) => name || (i ? "S" + i : "类目")) : names.slice();
  const invalidRow = body.some(
    (row) => row.length > cols.length + offset || (grouped && row.length !== cols.length + offset),
  );
  if (invalidRow) throw new Error("粘贴未应用：数据列数与表头不符。");
  const nextParents = parents && grouped ? body.map((row) => row[0]!) : parents;
  const nextMiddle = middle && grouped ? body.map((row) => row[1]!) : middle;
  try {
    return chartDraftData(
      cols,
      body.map((row) => row.slice(offset)),
      nextParents,
      0,
      grouped ? undefined : rows,
      nextMiddle,
    );
  } catch (error) {
    if (!(error instanceof InvalidChartNumber)) throw error;
    throw new Error("粘贴未应用：含有无效数值。", { cause: error });
  }
}
