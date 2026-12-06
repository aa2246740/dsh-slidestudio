/**
 * Chart ink and grid pairs. Kept beside chart-layout so the browser can load
 * this sibling from /runtime/chart-chrome.js when chart-layout.js re-exports it.
 */

export const CHART_INK = { light: "#626976", dark: "#CBD5E1" } as const;
export const CHART_GRID = { light: "#E5E7EB", dark: "#475569" } as const;
export const CHART_INK_NEUTRAL = { light: "#626976", dark: "#D4D4D4" } as const;
export const CHART_GRID_NEUTRAL = { light: "#E5E5E5", dark: "#525252" } as const;

export type ChartTickMarkMode = "none" | "out" | "in" | "cross";

export type ChartChromeOverrides = Readonly<{
  ink?: Readonly<{ light?: string; dark?: string }>;
  grid?: Readonly<{ light?: string; dark?: string }>;
  gridVisible?: boolean;
  axisLineVisible?: boolean;
  tickMarks?: ChartTickMarkMode;
}>;

export type ChartChrome = Readonly<{
  ink: Readonly<{ light: string; dark: string }>;
  grid: Readonly<{ light: string; dark: string }>;
  gridVisible?: boolean;
  axisLineVisible?: boolean;
  tickMarks?: ChartTickMarkMode;
}>;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const TICK_MARK_MODES = new Set<ChartTickMarkMode>(["none", "out", "in", "cross"]);

function pickHex(candidate: string | undefined, fallback: string): string {
  return typeof candidate === "string" && HEX_COLOR.test(candidate.trim()) ? candidate.trim().toUpperCase() : fallback;
}

/** Chart ink and grid for a deck. Preserves legacy defaults unless `neutralChrome` or `chartChrome` is set. */
export function chartChrome(
  theme?: { neutralChrome?: boolean; chartChrome?: ChartChromeOverrides } | null,
): ChartChrome {
  const base =
    theme?.neutralChrome === true
      ? { ink: CHART_INK_NEUTRAL, grid: CHART_GRID_NEUTRAL }
      : { ink: CHART_INK, grid: CHART_GRID };
  const overrides = theme?.chartChrome;
  if (!overrides || typeof overrides !== "object") return base;
  const result: {
    ink: { light: string; dark: string };
    grid: { light: string; dark: string };
    gridVisible?: boolean;
    axisLineVisible?: boolean;
    tickMarks?: ChartTickMarkMode;
  } = {
    ink: {
      light: pickHex(overrides.ink?.light, base.ink.light),
      dark: pickHex(overrides.ink?.dark, base.ink.dark),
    },
    grid: {
      light: pickHex(overrides.grid?.light, base.grid.light),
      dark: pickHex(overrides.grid?.dark, base.grid.dark),
    },
  };
  if (typeof overrides.gridVisible === "boolean") result.gridVisible = overrides.gridVisible;
  if (typeof overrides.axisLineVisible === "boolean") result.axisLineVisible = overrides.axisLineVisible;
  if (overrides.tickMarks && TICK_MARK_MODES.has(overrides.tickMarks)) result.tickMarks = overrides.tickMarks;
  return result;
}
