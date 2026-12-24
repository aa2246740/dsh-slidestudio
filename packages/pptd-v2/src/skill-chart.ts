/** Shared normalization for permissive deck composition readers. */
import type { ChartData, ChartElement, ChartSeries, TextContent } from "./types.js";
import { record } from "./write-page-diagnostics.js";

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseCategoryLevels(levels: unknown, rowCount: number): string[][] | null | undefined {
  if (levels === undefined) return undefined;
  if (!Array.isArray(levels) || levels.length < 2 || levels.length > 3) return null;
  const parsed: string[][] = [];
  for (const level of levels) {
    if (!Array.isArray(level) || level.length !== rowCount || !level.every((label) => typeof label === "string")) {
      return null;
    }
    parsed.push(level.slice(0, 12));
  }
  return parsed;
}

export function skillChartData(input: unknown): ChartData | null {
  const data = record(input);
  if (!Array.isArray(data?.cols) || !Array.isArray(data.rows)) return null;
  const cols = data.cols.filter((name): name is string => typeof name === "string").slice(0, 8);
  if (cols.length < 2) return null;
  const categoryLevels = parseCategoryLevels(data.categoryLevels, data.rows.length);
  if (categoryLevels === null) return null;
  const rows: ChartData["rows"] = [];
  for (const row of data.rows.slice(0, 12)) {
    if (!Array.isArray(row)) {
      if (categoryLevels?.length) return null;
      continue;
    }
    rows.push(
      row.slice(0, cols.length).map((cell: unknown) => (finite(cell) || typeof cell === "string" ? cell : null)),
    );
  }
  return rows.length ? { cols, rows, ...(categoryLevels?.length ? { categoryLevels } : {}) } : null;
}

const VALID_LINE_STYLES = new Set(["solid", "dotted", "dashed", "none"]);

function parseSingleSeries(item: unknown, index: number, cols: string[]): ChartSeries {
  const series = record(item) ?? {};
  const { lineStyle, pointColors, axis } = series;
  const formatCode = text(series.formatCode);
  const labelColor = text(series.labelColor);
  const encode = record(series.encode);
  const cleanLineStyle =
    typeof lineStyle === "string" && VALID_LINE_STYLES.has(lineStyle)
      ? (lineStyle as ChartSeries["lineStyle"])
      : undefined;
  const cleanPointColors =
    Array.isArray(pointColors) && pointColors.every((color) => typeof color === "string") ? pointColors : undefined;
  return {
    type: text(series.type) ?? "bar",
    name: text(series.name) ?? cols[index + 1] ?? `S${index + 1}`,
    encode:
      encode &&
      Object.fromEntries(
        Object.entries(encode).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
      ),
    fill: typeof series.fill === "string" ? series.fill : undefined,
    axis: axis === "primary" || axis === "secondary" ? axis : undefined,
    ...(formatCode ? { formatCode } : {}),
    ...(cleanLineStyle ? { lineStyle: cleanLineStyle } : {}),
    ...(cleanPointColors ? { pointColors: cleanPointColors } : {}),
    ...(labelColor ? { labelColor } : {}),
  };
}

export function skillChartSeries(raw: unknown, data: ChartData): ChartSeries[] {
  if (!Array.isArray(raw) || !raw.length) {
    const [x = "项", y = "值"] = data.cols;
    return [{ type: "bar", name: y, encode: { x, y } }];
  }
  return raw.slice(0, 6).map((item, index) => parseSingleSeries(item, index, data.cols));
}

export function skillChartAxis(raw: unknown): ChartElement["axis"] {
  const axis = record(raw);
  if (!axis) return undefined;
  const parsed: NonNullable<ChartElement["axis"]> = {};
  for (const key of ["x", "y", "secondaryY"] as const) {
    const label = text(axis[key]);
    if (label) parsed[key] = label;
  }
  for (const key of ["yMin", "yMax", "secondaryYMin", "secondaryYMax"] as const) {
    if (finite(axis[key])) parsed[key] = axis[key];
  }
  return Object.keys(parsed).length ? parsed : undefined;
}

export function skillChartPresentation(input: Record<string, unknown>): Pick<ChartElement, "title" | "gapWidth"> {
  const style: Pick<ChartElement, "title" | "gapWidth"> = {};
  const { title, gapWidth } = input;
  const object = record(title);
  const label = text(object?.text);
  const color = text(object?.color);
  if (label) style.title = { text: label, ...(color ? { color } : {}) };
  else if (text(title)) style.title = text(title);
  if (finite(gapWidth) && gapWidth >= 0 && gapWidth <= 500) style.gapWidth = gapWidth;
  return style;
}

export function skillTypography(input: Record<string, unknown>): Partial<TextContent> {
  const style: Partial<TextContent> = {};
  const { padding, paragraphSpacing, hangingIndent, lang } = input;
  if (
    Array.isArray(padding) &&
    padding.length === 4 &&
    padding.every((value) => finite(value) && value >= 0 && value <= 48)
  ) {
    style.padding = [padding[0], padding[1], padding[2], padding[3]];
  }
  if (finite(paragraphSpacing) && paragraphSpacing >= 0 && paragraphSpacing <= 72) {
    style.paragraphSpacing = paragraphSpacing;
  }
  if (finite(hangingIndent) && hangingIndent >= 0 && hangingIndent <= 72) {
    style.hangingIndent = hangingIndent;
  }
  if (typeof lang === "string" && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(lang)) {
    style.lang = lang;
  }
  return style;
}
