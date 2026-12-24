import { chartGridData, chartNumberCell, matchChartParents } from "./chart-columns.js";
import type { ChartData, ChartElement, PptdElement } from "./types.js";
import {
  cartesianColumns,
  categoricalChartModel,
  chartCategoryIndex,
  chartKind,
  type SupportedChartKind,
} from "./chart-semantics.js";

function normalizeEditCell(cell: unknown, isCategory: boolean): string | number | null {
  if (cell === null || Number.isFinite(cell)) return cell as number | null;
  if (typeof cell === "string") {
    if (isCategory) return cell;
    if (!cell.trim()) return null;
    const number = chartNumberCell(cell);
    if (Number.isFinite(number)) return number;
  }
  throw new Error("invalid chart data cell");
}

function validateCategoryLevels(levels: unknown, rowCount: number): string[][] {
  if (
    !Array.isArray(levels) ||
    levels.length < 2 ||
    levels.length > 3 ||
    Array.from(levels).some(
      (level) =>
        !Array.isArray(level) ||
        level.length !== rowCount ||
        Array.from(level).some((label) => typeof label !== "string"),
    )
  ) {
    throw new Error("categoryLevels requires two or three string arrays matching rows");
  }
  return levels.map((level) => [...(level as string[])]);
}

function resolveEditCategoryIndex(chart: ChartElement | undefined, cols: string[]): number {
  if (!chart) return 0;
  const previous = chartCategoryIndex(chart);
  const named = cols.indexOf(chart.data.cols[previous] ?? "");
  return named >= 0 ? named : Math.min(previous, cols.length - 1);
}

/** Validate editor payloads without coercing blanks to zero. Old clients also sent numeric strings. */
export function chartEditData(value: unknown, target?: PptdElement | null): ChartData {
  if (!value || typeof value !== "object") throw new Error("invalid chart data");
  const { cols, rows, categoryLevels } = value as Partial<ChartData>;
  if (
    !Array.isArray(cols) ||
    cols.length < 2 ||
    !Array.isArray(rows) ||
    !rows.length ||
    Array.from(cols).some((name) => typeof name !== "string")
  ) {
    throw new Error("chart data requires columns and non-empty rows");
  }
  const chart = target?.elementType === "chart" ? (target as ChartElement) : undefined;
  const categoryIndex = resolveEditCategoryIndex(chart, cols);
  const normalized = Array.from(rows, (row) => {
    if (!Array.isArray(row) || row.length !== cols.length) {
      throw new Error("chart row width must match cols");
    }
    return Array.from(row, (cell, index) => normalizeEditCell(cell, index === categoryIndex));
  });
  const data: ChartData = { cols: [...cols], rows: normalized };
  if (categoryLevels !== undefined) {
    data.categoryLevels = validateCategoryLevels(categoryLevels, rows.length);
  }
  if (chart?.data.categoryLevels && !data.categoryLevels) {
    const parents = chart.data.categoryLevels.slice(0, -1);
    if (parents.some((level) => level.length !== rows.length)) {
      throw new Error("changing grouped chart row count requires categoryLevels");
    }
    const leaves = normalized.map((row) => String(row[categoryIndex] ?? ""));
    data.categoryLevels = [
      ...parents.map((level) =>
        matchChartParents(
          chartGridData(data, categoryIndex).rows,
          chartGridData(chart.data, chartCategoryIndex(chart)).rows,
          level,
        ),
      ),
      leaves,
    ];
  }
  return data;
}

const KIND_LABELS: Record<SupportedChartKind, string> = {
  bar: "柱形图",
  line: "折线图",
  area: "面积图",
  pie: "饼图",
  radar: "雷达图",
  doughnut: "环形图",
  waterfall: "瀑布图",
  scatter: "散点图",
};

const RADAR_MIN_CATEGORIES = 3;

export function chartKindIssues(chart: ChartElement, path: string): string[] {
  const issues = chartLayoutIssues(chart, path);
  for (const [index, series] of chart.series.entries()) {
    const type = String(series.type ?? "")
      .trim()
      .toLowerCase();
    if (type === "stacked" || type === "percentstacked") {
      const grouping = type === "stacked" ? "stacked" : "percentStacked";
      issues.push(
        `${path}.series[${index}].type 不能是 "${series.type}"：堆叠请保持 type 为 bar，并设置 grouping 为 "${grouping}"`,
      );
    }
  }
  const kind = chartKind(chart);
  const grouping = chart.grouping ?? "clustered";
  if (grouping !== "clustered" && kind !== "bar") {
    issues.push(`${path}: ${KIND_LABELS[kind]}不支持 ${grouping} 分组，堆叠和百分比堆叠只适用于柱形图`);
  }
  if (kind === "radar" && chart.data.rows.length < RADAR_MIN_CATEGORIES) {
    issues.push(`${path}: 雷达图至少需要 ${RADAR_MIN_CATEGORIES} 个类别，当前 ${chart.data.rows.length} 个`);
  }
  if (kind === "doughnut") {
    if (chart.series.length !== 1) issues.push(`${path}: 环形图只能有一个数据系列`);
    const values = categoricalChartModel(chart).series[0]?.values ?? [];
    if (values.some((value) => value < 0)) issues.push(`${path}: 环形图的数值不能为负数`);
  }
  return issues;
}

function hasChartTableStructure(chart: ChartElement): boolean {
  const { cols, rows } = chart.data ?? {};
  return (
    Array.isArray(rows) &&
    rows.length > 0 &&
    rows.every(Array.isArray) &&
    Array.isArray(cols) &&
    cols.length > 0 &&
    cols.every((name) => typeof name === "string") &&
    Array.isArray(chart.series) &&
    chart.series.length > 0
  );
}

function categoryLevelValueIssues(
  levels: unknown[],
  rows: ChartData["rows"],
  categoryIndex: number,
  field: string,
): string[] {
  for (const [index, level] of levels.entries()) {
    if (!Array.isArray(level) || level.length !== rows.length) {
      return [`${field}[${index}] must match data.rows length`];
    }
    const isLeaf = index === levels.length - 1;
    for (const [rowIndex, label] of level.entries()) {
      const location = `${field}[${index}][${rowIndex}]`;
      if (typeof label !== "string") return [`${location} must be a string`];
      if (isLeaf && label !== String(rows[rowIndex]![categoryIndex] ?? "")) {
        return [`${location} must match the category in data.rows[${rowIndex}][${categoryIndex}]`];
      }
    }
  }
  return [];
}

/** Shared by the YAML reader/writer and by the closed write_page and edit_elements schemas. */
export function chartLayoutIssues(chart: ChartElement, path: string): string[] {
  const gap = chart.gapWidth;
  if (gap !== undefined && (!Number.isFinite(gap) || gap < 0 || gap > 500)) {
    return [path + ".gapWidth must be a finite number from 0 to 500"];
  }
  const levels: unknown = chart.data?.categoryLevels;
  if (levels === undefined) return [];
  const field = `${path}.data.categoryLevels`;
  if (!Array.isArray(levels) || levels.length < 2 || levels.length > 3) {
    return [`${field} must contain two or three arrays ending in leaf labels`];
  }
  if (!hasChartTableStructure(chart)) {
    return [`${field} requires chart columns, data rows and a series`];
  }
  if (!["bar", "line", "area"].includes(chartKind(chart))) {
    return [`${field} requires a bar, line or area category axis`];
  }
  const { categoryIndex } = cartesianColumns(chart);
  return categoryLevelValueIssues(levels, chart.data.rows, categoryIndex, field);
}
