/**
 * Shared chart number formatting and Excel format-code parsing.
 * Served to the browser as `/runtime/chart-format.js` (zero Node-only APIs).
 */
import type { ChartScale } from "./chart-scale.js";

const MAX_DECIMALS = 3;

/** Clamp to a finite double: a nice tick rounded past Number.MAX_VALUE would read as Infinity. */
export const clampDouble = (value: number): number => Math.min(Number.MAX_VALUE, Math.max(-Number.MAX_VALUE, value));

/** Decimals needed to render `values` exactly, capped at MAX_DECIMALS. */
export function seriesDecimals(values: readonly number[]): number {
  let decimals = 0;
  for (const raw of values) {
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    const text = String(v);
    if (/e/i.test(text)) return MAX_DECIMALS;
    const dot = text.indexOf(".");
    if (dot < 0) continue;
    decimals = Math.min(MAX_DECIMALS, Math.max(decimals, text.length - dot - 1));
    if (decimals >= MAX_DECIMALS) break;
  }
  return decimals;
}

export function decimalsForStep(step: number): number {
  const [mantissa, exponent = "0"] = step.toExponential(1).split("e");
  const fraction = mantissa?.split(".")[1]?.replace(/0+$/, "") ?? "";
  return Math.max(0, fraction.length - Number(exponent));
}

function formatUnsignedMagnitude(absolute: number, decimals?: number): string {
  const compact = absolute >= 1e15 || (absolute > 0 && (absolute < 1e-6 || (decimals ?? 0) > 6));
  if (decimals !== undefined && decimals > 100) return absolute.toExponential();
  if (compact) return absolute.toExponential(2).replace(/\.?0+e/, "e");
  if (decimals === undefined || (decimals > 6 && absolute === 0)) {
    return absolute.toLocaleString("en-US", {
      maximumFractionDigits: Number.isInteger(absolute) ? 0 : MAX_DECIMALS,
    });
  }
  return absolute.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Shared chart number format: thousands separators, `decimals` fraction digits
 * (explicit) or minimal needed (omitted). Negatives keep U+2212; `signed` adds
 * `+` for positive values. Extreme magnitudes fall back to compact exponent form.
 */
export function formatChartValue(
  value: number | null | undefined,
  decimals?: number,
  opts?: { signed?: boolean },
): string {
  if (value == null || !Number.isFinite(value)) return "";
  const body = formatUnsignedMagnitude(Math.abs(value), decimals);
  if (value < 0) return `−${body}`;
  return opts?.signed && value > 0 ? `+${body}` : body;
}

/** Excel number-format code matching formatChartValue (without sign flag). */
export function chartNumberFormatCode(decimals: number): string {
  if (decimals <= 0) return "#,##0";
  return decimals > 100 ? "0.0E+00" : `#,##0.${"0".repeat(decimals)}`;
}

/** `#,##0.00;-#,##0.00;;` hides zeros on both halves; used for combo labels. */
export function chartZeroHiddenFormatCode(formatCode: string): string {
  return formatCode.includes(";") ? formatCode : `${formatCode};-${formatCode};;`;
}

function splitFormatSections(code: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let inQuote = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!;
    if (ch === "\\" && !inQuote && i + 1 < code.length) {
      cur += ch + code[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      cur += ch;
      continue;
    }
    if (ch === ";" && !inQuote) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

type FormatScanState = {
  prefix: string;
  pattern: string;
  suffix: string;
  seenDigit: boolean;
  hasPercent: boolean;
  inQuote: boolean;
  pendingLiteral: string;
};

function appendLiteral(state: FormatScanState, lit: string): void {
  if (!state.seenDigit) state.prefix += lit;
  else state.pendingLiteral += lit;
}

const DIGIT_CHARS = new Set(["0", "#", "?", ".", ","]);

function stepFormatChar(raw: string, i: number, state: FormatScanState): number {
  const ch = raw[i]!;
  if (state.inQuote) {
    if (ch === '"') state.inQuote = false;
    else appendLiteral(state, ch);
    return i;
  }
  if (ch === '"') {
    state.inQuote = true;
    return i;
  }
  if (ch === "\\" && i + 1 < raw.length) {
    appendLiteral(state, raw[i + 1]!);
    return i + 1;
  }
  if (ch === "_" || ch === "*") return i + 1;
  if (ch === "[") {
    const close = raw.indexOf("]", i + 1);
    if (close > i) return close;
  }
  if (DIGIT_CHARS.has(ch)) {
    if (state.seenDigit && state.pendingLiteral) {
      state.suffix += state.pendingLiteral;
      state.pendingLiteral = "";
    }
    state.seenDigit = true;
    state.pattern += ch;
    return i;
  }
  if (ch === "%") state.hasPercent = true;
  appendLiteral(state, ch);
  return i;
}

function parseFormatSection(raw: string): {
  prefix: string;
  pattern: string;
  suffix: string;
  hasPercent: boolean;
  hasDigit: boolean;
} {
  const state: FormatScanState = {
    prefix: "",
    pattern: "",
    suffix: "",
    seenDigit: false,
    hasPercent: false,
    inQuote: false,
    pendingLiteral: "",
  };
  for (let i = 0; i < raw.length; i += 1) {
    i = stepFormatChar(raw, i, state);
  }
  state.suffix += state.pendingLiteral;
  return {
    prefix: state.prefix,
    pattern: state.pattern,
    suffix: state.suffix,
    hasPercent: state.hasPercent,
    hasDigit: /[0#?]/.test(state.pattern),
  };
}

/** Whether the primary section of an Excel number format code represents a percentage. */
export function isPercentFormatCode(formatCode: string | undefined): boolean {
  if (!formatCode) return false;
  const trimmed = String(formatCode).trim();
  if (!trimmed || /^general$/i.test(trimmed)) return false;
  return parseFormatSection(splitFormatSections(trimmed)[0] ?? "").hasPercent;
}

function formatClockSection(v: number, section: string, fallbackDecimals?: number): string | null {
  const clock = /^(hh?):mm(:ss)?$/i.exec(section.trim());
  if (!clock) return null;
  if (v < 0 || v >= 1) return formatChartValue(v, fallbackDecimals);
  const units = Math.round(v * 86400) % 86400;
  const minutes = Math.floor(units / 60);
  const hour = String(Math.floor(minutes / 60) % 24).padStart(clock[1]!.length, "0");
  const minute = String(minutes % 60).padStart(2, "0");
  return hour + ":" + minute + (clock[2] ? ":" + String(units % 60).padStart(2, "0") : "");
}

function pickSectionForValue(v: number, sections: string[]): { section: string; explicitNeg: boolean } {
  if (v > 0) return { section: sections[0]!, explicitNeg: false };
  if (v < 0) {
    const explicitNeg = sections.length >= 2 && sections[1] !== undefined;
    return { section: sections[1] ?? sections[0]!, explicitNeg };
  }
  return { section: sections[2] ?? sections[0]!, explicitNeg: false };
}

function applyNegativePrefix(prefix: string, explicitNeg: boolean): string {
  if (!explicitNeg) return `−${prefix}`;
  return prefix.startsWith("-") ? `−${prefix.slice(1)}` : prefix;
}

function scientificText(value: number, exponent: RegExpExecArray): string {
  const [mantissa, power] = Math.abs(value)
    .toExponential(Math.min(20, exponent[1]?.length ?? 0))
    .split("e");
  const sign = Number(power) < 0 ? "-" : exponent[2] === "+" ? "+" : "";
  return `${value < 0 ? "−" : ""}${mantissa}E${sign}${String(Math.abs(Number(power))).padStart(exponent[3]!.length, "0")}`;
}

/**
 * Format chart values according to an Excel number format code (`"0.00%"`, `"#,##0"`,
 * `"0.0\"万\""`, `"hh:mm"`) so canvas SVG and native PPTX stay aligned.
 */
export function formatChartValueWithCode(
  value: number | null | undefined,
  formatCode?: string,
  fallbackDecimals?: number,
): string {
  const trimmed = String(formatCode ?? "").trim();
  if (!trimmed || /^general$/i.test(trimmed)) return formatChartValue(value, fallbackDecimals);
  if (value == null || !Number.isFinite(value)) return "";
  const sections = splitFormatSections(trimmed);
  const { section, explicitNeg } = pickSectionForValue(value, sections);
  if (value === 0 && sections.length >= 3 && section.trim() === "") return "";
  const exponent = /^0(?:\.(0+))?E([+-])(0+)$/i.exec(section);
  if (exponent) return scientificText(value, exponent);
  const clockText = formatClockSection(value, section, fallbackDecimals);
  if (clockText !== null) return clockText;
  const parsed = parseFormatSection(section);
  if (!parsed.hasDigit) return `${parsed.prefix}${parsed.suffix}`;
  const scaled = clampDouble(Math.abs(value) * (parsed.hasPercent ? 100 : 1));
  const [intPart = "", fracPart = ""] = parsed.pattern.split(".");
  const useGrouping = /[0#?],[0#?]/.test(intPart);
  const minDecimals = Math.min(20, (fracPart.match(/0/g) ?? []).length);
  const maxDecimals = Math.min(20, (fracPart.match(/[0#?]/g) ?? []).length);
  const body =
    scaled >= 1e15
      ? scaled.toExponential(2).replace(/\.?0+e/, "e")
      : scaled.toLocaleString("en-US", {
          useGrouping,
          minimumFractionDigits: minDecimals,
          maximumFractionDigits: Math.max(minDecimals, maxDecimals),
        });
  const prefix = value < 0 ? applyNegativePrefix(parsed.prefix, explicitNeg) : parsed.prefix;
  return prefix + body.replace(/\.$/, "") + parsed.suffix;
}

/** Derive an axis tick format code from the explicit format codes of series bound to that axis. */
export function resolveAxisFormatCode(seriesCodes: readonly (string | undefined)[], scale: ChartScale): string {
  const explicit = seriesCodes
    .map((code) => String(code ?? "").trim())
    .filter((code) => code.length > 0 && !/^general$/i.test(code));
  if (!explicit.length) return chartNumberFormatCode(scale.tickDecimals);
  if (explicit.every((code) => isPercentFormatCode(code))) {
    const pctDecimals = Math.min(MAX_DECIMALS, decimalsForStep(scale.step * 100));
    return pctDecimals <= 0 ? "0%" : `0.${"0".repeat(pctDecimals)}%`;
  }
  const primarySections = explicit.map((code) => splitFormatSections(code)[0] ?? code);
  if (primarySections.every((code) => code === primarySections[0])) return primarySections[0]!;
  return chartNumberFormatCode(scale.tickDecimals);
}

/** Whole-percent text of a percent-stacked share or tick. */
export function percentText(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** Longest value-axis tick label a chart paints. */
export function widestTickText(scale: ChartScale, percentOrFormat: boolean | string): string {
  return scale.ticks
    .map((tick) =>
      typeof percentOrFormat === "string"
        ? formatChartValueWithCode(tick, percentOrFormat, scale.tickDecimals)
        : percentOrFormat
          ? percentText(tick)
          : formatChartValue(tick, scale.tickDecimals),
    )
    .reduce((best, label) => (label.length > best.length ? label : best), "0");
}
