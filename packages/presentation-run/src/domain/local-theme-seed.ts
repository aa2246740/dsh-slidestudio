import fs from "node:fs";
import { canonicalFontName, isSlideFont } from "@open-slidestudio/pptd-v2";
import { PALETTE_THEME_SLOTS } from "./palette-source.js";
import { listDesignSystems, resolveSkillRoot } from "./playbook.js";
import { extractColorPaletteHexes, parseThemePackId } from "./theme-pack.js";

const BODY_LATIN_FONTS = new Set(["Inter", "IBM Plex Sans", "Arial", "Verdana", "Tahoma"]);
const DISPLAY_CONDENSED_LATIN_FONTS = new Set(["Barlow Condensed"]);

export type LocalThemeAbsorption = {
  major?: { latin: string; ea: string };
  minor?: { latin: string; ea: string };
  text?: string;
  background?: string;
  addedColors: boolean;
};

export function adoptedLocalPackIds(sourceIds: readonly string[]): string[] {
  const ids: string[] = [];
  for (const raw of sourceIds) {
    const packId = parseThemePackId(raw);
    if (!packId || packId.startsWith("material:") || ids.includes(packId)) continue;
    ids.push(packId);
  }
  return ids;
}

function markdownSection(markdown: string, heading: string): string {
  const token = `【${heading}】`;
  const start = markdown.indexOf(token);
  if (start < 0) return "";
  const rest = markdown.slice(start + token.length);
  const next = rest.search(/\n【/);
  return next >= 0 ? rest.slice(0, next) : rest.slice(0, 4000);
}

function rgbMetrics(hex: string): { hex: string; lum: number; chroma: number; hslSat: number } {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const lightness = (max + min) / 2;
  const hslSat = chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * lightness - 1));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { hex, lum, chroma, hslSat };
}

function declaredTypographyPairs(markdown: string): Array<{ latin: string; ea: string }> {
  const section = markdownSection(markdown, "Typography");
  if (!section) return [];
  const pairs: Array<{ latin: string; ea: string }> = [];
  const seen = new Set<string>();
  // Match PPTD FontPair literals declared in 【Typography】, filtered strictly against SLIDE_FONTS.
  for (const match of section.matchAll(
    /\{\s*latin\s*:\s*["'“]?([^,"'”}]+?)["'”]?\s*,\s*ea\s*:\s*["'“]?([^,"'”}]+?)["'”]?\s*\}/g,
  )) {
    const latin = match[1]?.trim() ?? "";
    const ea = match[2]?.trim() ?? "";
    if (!isSlideFont(latin) || !isSlideFont(ea)) continue;
    const pair = { latin: canonicalFontName(latin), ea: canonicalFontName(ea) };
    const key = `${pair.latin}|${pair.ea}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push(pair);
  }
  return pairs;
}

function resolveLocalThemeFile(packId: string): string | undefined {
  try {
    const skillRoot = resolveSkillRoot();
    return listDesignSystems(skillRoot).find((system) => system.id === packId)?.file;
  } catch {
    return undefined;
  }
}

function selectLocalThemeFonts(markdown: string): {
  major?: { latin: string; ea: string };
  minor?: { latin: string; ea: string };
} {
  const nonMono = declaredTypographyPairs(markdown).filter((pair) => !/mono|courier/i.test(pair.latin));
  const major = nonMono.find((pair) => !DISPLAY_CONDENSED_LATIN_FONTS.has(pair.latin)) ?? nonMono[0];
  const minor =
    nonMono.find((pair) => BODY_LATIN_FONTS.has(pair.latin)) ??
    nonMono.find((pair) => pair !== major && !DISPLAY_CONDENSED_LATIN_FONTS.has(pair.latin)) ??
    major;
  return { major, minor };
}

function absorbLocalPaletteColors(
  declared: readonly string[],
  colors: Record<string, string>,
): { text?: string; background?: string; addedColors: boolean } {
  const metrics = declared.map(rgbMetrics);
  const darks = metrics.filter((c) => c.lum < 0.45).sort((a, b) => a.lum - b.lum);
  const lights = metrics.filter((c) => c.lum > 0.7).sort((a, b) => b.lum - a.lum);
  const dk1 = darks.find((c) => c.chroma < 0.15)?.hex ?? darks[0]?.hex;
  const lt1 = lights[0]?.hex;
  const dk2 = darks.find((c) => c.hex !== dk1 && c.chroma < 0.2)?.hex ?? darks.find((c) => c.hex !== dk1)?.hex;
  const lt2 = lights.find((c) => c.hex !== lt1 && c.hslSat < 0.45)?.hex ?? lights.find((c) => c.hex !== lt1)?.hex;

  const chromatics = metrics.filter((c) => c.chroma >= 0.18 && c.lum >= 0.12 && c.lum <= 0.88);
  const accents = (chromatics.length ? chromatics : metrics.filter((c) => c.chroma >= 0.12)).map((c) => c.hex);

  let addedColors = false;
  const assign = (key: string, hex: string | undefined) => {
    if (!hex || colors[key]) return;
    colors[key] = hex;
    addedColors = true;
  };
  assign("dk1", dk1 ?? declared[0]);
  assign("lt1", lt1 ?? declared[0]);
  assign("dk2", dk2 ?? dk1 ?? declared[0]);
  assign("lt2", lt2 ?? lt1 ?? declared[0]);
  PALETTE_THEME_SLOTS.forEach((slot, index) => {
    const accent = accents.length ? accents[index % accents.length] : undefined;
    assign(slot, accent ?? dk1 ?? declared[0]);
  });
  assign("hlink", colors.accent1);
  assign("folHlink", colors.accent2 ?? colors.accent1);
  return { text: dk1, background: lt1, addedColors };
}

/**
 * Extract theme tokens from a trusted local theme `design.md` using only its
 * declared PART B 【Color Palette】 hexes and whitelisted 【Typography】 pairs.
 * Never invents fallback colors outside the theme's declared palette.
 */
export function absorbLocalThemePack(
  packId: string,
  colors: Record<string, string>,
  current: LocalThemeAbsorption,
): LocalThemeAbsorption {
  const file = resolveLocalThemeFile(packId);
  if (!file || !fs.existsSync(file)) return current;
  const markdown = fs.readFileSync(file, "utf8");
  const paletteSection = markdownSection(markdown, "Color Palette");
  const declared = paletteSection ? extractColorPaletteHexes(`【Color Palette】\n${paletteSection}`) : [];
  const palette = declared.length ? absorbLocalPaletteColors(declared, colors) : { addedColors: false };
  const fonts = selectLocalThemeFonts(markdown);
  return {
    major: current.major ?? fonts.major,
    minor: current.minor ?? fonts.minor,
    text: current.text ?? palette.text,
    background: current.background ?? palette.background,
    addedColors: current.addedColors || palette.addedColors,
  };
}
