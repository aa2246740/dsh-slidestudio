/**
 * Load native DSH SlideStudio playbook + clean-room themes + slides_categories.
 * Content only — never executes external desktop export scripts or iframes.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contrastRatio } from "@open-slidestudio/pptd-v2";
import { resolveRepoRoot } from "../catalog.js";
import { officialRecipesMarkdown } from "./playbook-recipes.js";

export const DEFAULT_DESIGN_SYSTEM = "consulting/atelier-mineral-daylight";
export const DEFAULT_CATEGORY = "analysis-decision";

export type DesignSystemRef = {
  id: string;
  file: string;
};

export type Palette = {
  background: string;
  text: string;
  muted: string;
  primary: string;
  accent: string;
  danger: string;
};

export type PlaybookBundle = {
  skillRoot: string;
  designSystemId: string;
  categoryId: string;
  designMarkdown: string;
  categoryMarkdown: string;
  categoryGuideExcerpt: string;
  skillExcerpt: string;
  pptdExcerpt: string;
  recipesMarkdown: string;
  palette: Palette;
};

const SKILL_REL = "playbook";

export function resolveSkillRoot(start = fileURLToPath(new URL("../../../../", import.meta.url))): string {
  const env = process.env.SLIDESTUDIO_SKILL_ROOT;
  if (env && fs.existsSync(path.join(env, "SKILL.md"))) return path.resolve(env);

  let dir = path.resolve(start);
  for (let i = 0; i < 10; i++) {
    const candidate = path.join(dir, SKILL_REL);
    if (fs.existsSync(path.join(candidate, "SKILL.md"))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("SlideStudio playbook not found (expected playbook/SKILL.md). Set SLIDESTUDIO_SKILL_ROOT.");
}

export function listDesignSystems(skillRoot: string): DesignSystemRef[] {
  const root = path.join(skillRoot, "reference", "design_system");
  const found: DesignSystemRef[] = [];
  if (fs.existsSync(root)) {
    for (const group of fs.readdirSync(root, { withFileTypes: true })) {
      if (!group.isDirectory()) continue;
      const groupDir = path.join(root, group.name);
      for (const child of fs.readdirSync(groupDir, { withFileTypes: true })) {
        if (!child.isDirectory()) continue;
        const childDir = path.join(groupDir, child.name);
        // named folders: consulting/atelier-mineral-daylight/design.md
        const design = path.join(childDir, "design.md");
        if (fs.existsSync(design)) {
          found.push({ id: `${group.name}/${child.name}`, file: design });
          continue;
        }
        // Optional numbered guides inside isolated test fixtures.
        if (!/^\d{2}_/.test(group.name) || !/^\d{2}$/.test(child.name)) continue;
        const enDir = path.join(childDir, "en");
        if (!fs.existsSync(enDir)) continue;
        for (const guide of fs.readdirSync(enDir, { withFileTypes: true })) {
          if (!guide.isFile() || !guide.name.endsWith(".md")) continue;
          const slug = guide.name.slice(0, -3);
          found.push({ id: `extra/${slug}`, file: path.join(enDir, guide.name) });
        }
      }
    }
  }
  appendCleanRoomThemes(skillRoot, found);

  found.sort((a, b) => a.id.localeCompare(b.id));
  return found;
}

function resolveCleanRoomThemesRoot(skillRoot: string): string | undefined {
  if (process.env.SLIDESTUDIO_SKILL_ROOT?.trim()) {
    return path.join(skillRoot, "themes");
  }
  const sibling = path.resolve(skillRoot, "..", "themes");
  if (fs.existsSync(sibling)) return sibling;
  try {
    return path.join(resolveRepoRoot(), "themes");
  } catch {
    return undefined;
  }
}

function appendCleanRoomThemes(skillRoot: string, found: { id: string; file: string }[]): void {
  const themesRoot = resolveCleanRoomThemesRoot(skillRoot);
  if (!themesRoot || !fs.existsSync(themesRoot)) return;
  for (const group of fs.readdirSync(themesRoot, { withFileTypes: true })) {
    if (!group.isDirectory()) continue;
    const groupDir = path.join(themesRoot, group.name);
    for (const child of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      const design = path.join(groupDir, child.name, "design.md");
      const id = `${group.name}/${child.name}`;
      if (fs.existsSync(design) && !found.some((item) => item.id === id)) {
        found.push({ id, file: design });
      }
    }
  }
}

/** Short slugs that map onto canonical clean-room theme ids. */
const DESIGN_ALIASES: Record<string, string> = {
  "consulting/atelier": "consulting/atelier-mineral-daylight",
  atelier: "consulting/atelier-mineral-daylight",
  "consulting/forest": "consulting/forest-transformation",
  forest: "consulting/forest-transformation",
  "enterprise/indigo": "enterprise/indigo-pulse-board",
  indigo: "enterprise/indigo-pulse-board",
  "work/verdigris": "work/verdigris-ledger-monthly",
  verdigris: "work/verdigris-ledger-monthly",
  "work/terracotta": "work/terracotta-warm-annual",
  terracotta: "work/terracotta-warm-annual",
  "promotion/basalt": "promotion/basalt-optics-keynote",
  basalt: "promotion/basalt-optics-keynote",
  "promotion/cobalt": "promotion/cobalt-product-launch",
  cobalt: "promotion/cobalt-product-launch",
  "academic/meridian": "academic/oxford-meridian-defense",
  meridian: "academic/oxford-meridian-defense",
  "academic/mochi": "academic/mochi-bento-workshop",
  mochi: "academic/mochi-bento-workshop",
};

export function resolveDesignSystemFile(skillRoot: string, id: string): string {
  const systems = listDesignSystems(skillRoot);
  const raw = String(id || "").trim();
  // An exact catalog id wins before any short-slug alias, so extra/<slug> is
  // never hijacked by an unrelated legacy alias of the same tail.
  const exactRaw = systems.find((s) => s.id === raw);
  if (exactRaw) return exactRaw.file;
  const aliased = DESIGN_ALIASES[raw] || DESIGN_ALIASES[raw.split("/").pop() || ""];
  const wanted = aliased || raw;
  const exact = systems.find((s) => s.id === wanted);
  if (exact) return exact.file;
  const slug = wanted.split("/").pop() || wanted;
  const tail = systems.find((s) => s.id.endsWith("/" + slug) || s.id.split("/")[1] === slug);
  if (tail) return tail.file;
  const fuzzy = systems.find((s) => {
    const name = s.id.split("/")[1] || s.id;
    return name.startsWith(slug + "-") || name.includes(slug);
  });
  if (fuzzy) return fuzzy.file;
  throw new Error(
    `design system not found: ${id}. Known: ${systems
      .slice(0, 12)
      .map((s) => s.id)
      .join(", ")}…`,
  );
}

const ACCENT_LABEL_PATTERNS = [
  /`?#([0-9A-Fa-f]{6})`?[^\n]*`accent1`/i,
  /Primary gold\s+#?([0-9A-Fa-f]{6})/i,
  /Copper brown\s+#?([0-9A-Fa-f]{6})/i,
  /Primary accent\s+#?([0-9A-Fa-f]{6})/i,
  /secondary accent\s+#?([0-9A-Fa-f]{6})/i,
];
const TITLE_LABEL_PATTERNS = [
  /`?#([0-9A-Fa-f]{6})`?[^\n]*`dk1`/i,
  /Title color\s+#?([0-9A-Fa-f]{6})/i,
  /\btitles?\s+#?([0-9A-Fa-f]{6})/i,
];

function firstLabeledHex(markdown: string, patterns: readonly RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = markdown.match(re);
    if (m) return `#${m[1]!.toUpperCase()}`;
  }
  return undefined;
}

function accessibleInk(candidates: readonly (string | undefined)[], background: string): string {
  const hit = candidates.find((c): c is string => Boolean(c && contrastRatio(c, background) >= 4.5));
  if (hit) return hit;
  return contrastRatio("#111111", background) >= contrastRatio("#FFFFFF", background) ? "#111111" : "#FFFFFF";
}

function classifyHex(hex: string) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const span = Math.max(r, g, b) - Math.min(r, g, b);
  const sat = span / 255;
  let hue: "red" | "green" | "blue" | "neutral" | "other" = "other";
  if (span < 24) hue = "neutral";
  else if (g >= r && g >= b) hue = "green";
  else if (b >= r && b >= g) hue = "blue";
  else if (r >= g && r >= b) hue = "red";
  return { hex, lum, sat, hue };
}

/** Pull a usable 6-color palette from a design.md hex soup. */
export function extractPalette(markdown: string): Palette {
  const unique = [...new Set([...markdown.matchAll(/#([0-9A-Fa-f]{6})\b/g)].map((m) => `#${m[1]!.toUpperCase()}`))];
  const scored = unique.map(classifyHex);

  const lights = scored.filter((c) => c.lum > 0.85).sort((a, b) => b.lum - a.lum);
  const structural = scored
    .filter((c) => c.lum < 0.38 && c.sat > 0.15 && (c.hue === "green" || c.hue === "blue"))
    .sort((a, b) => a.lum - b.lum);
  const darks = scored.filter((c) => c.lum < 0.35 && c.sat > 0.15 && c.hue !== "red").sort((a, b) => a.lum - b.lum);
  const anyDarks = scored.filter((c) => c.lum < 0.28).sort((a, b) => a.lum - b.lum);
  const accents = scored
    .filter((c) => c.lum >= 0.35 && c.lum <= 0.75 && c.sat > 0.25 && c.hue !== "red")
    .sort((a, b) => b.sat - a.sat);
  const warmAccents = scored
    .filter((c) => c.lum >= 0.22 && c.lum <= 0.78 && c.sat > 0.22)
    .sort((a, b) => b.sat - a.sat);
  const midGray = scored.filter((c) => c.sat < 0.12 && c.lum > 0.25 && c.lum < 0.55).sort((a, b) => a.lum - b.lum);
  const reds = scored.filter((c) => c.hue === "red" && c.sat > 0.3).sort((a, b) => b.sat - a.sat);

  const labeledAccent = firstLabeledHex(markdown, ACCENT_LABEL_PATTERNS);
  const labeledDark = firstLabeledHex(markdown, [/Dark background\s+#?([0-9A-Fa-f]{6})/i]);
  const labeledTitle = firstLabeledHex(markdown, TITLE_LABEL_PATTERNS);

  const background = lights[0]?.hex ?? "#FFFFFF";
  const isCream = background !== "#FFFFFF";
  const text = midGray[0]?.hex ?? "#333333";
  const primary = accessibleInk(
    [
      labeledTitle,
      structural[0]?.hex,
      darks[0]?.hex,
      labeledDark,
      isCream ? labeledAccent : undefined,
      anyDarks[0]?.hex,
      "#1B1A17",
      text,
    ],
    background,
  );
  const accent =
    (labeledAccent && labeledAccent !== primary ? labeledAccent : undefined) ??
    accents[0]?.hex ??
    warmAccents.find((c) => c.hex !== primary)?.hex ??
    "#C45C26";
  const muted = accessibleInk([midGray[1]?.hex ?? "#7E7E7E", text], background);
  return { background, text, muted, primary, accent, danger: reds[0]?.hex ?? "#E71C56" };
}

function skillExcerpt(skillRoot: string): string {
  return fs.readFileSync(path.join(skillRoot, "SKILL.md"), "utf8");
}

function pptdExcerpt(skillRoot: string): string {
  return fs.readFileSync(path.join(skillRoot, "reference", "pptd.md"), "utf8");
}

const NEUTRAL_PALETTE: Palette = {
  background: "#FFFFFF",
  text: "#1B1A17",
  muted: "#6B6560",
  primary: "#1B1A17",
  accent: "#C45C26",
  danger: "#B42318",
};

/** Catalog-only playbook. Host did not pick a named system or category. */
export function catalogOnlyPlaybook(skillRoot = resolveSkillRoot()): PlaybookBundle {
  const systems = listDesignSystems(skillRoot);
  const catalog = systems.map((row) => `- ${row.id}`).join("\n");
  const guideFile = path.join(skillRoot, "reference", "slides_categories.md");
  const guide = fs.existsSync(guideFile) ? fs.readFileSync(guideFile, "utf8") : "";
  return {
    skillRoot,
    designSystemId: "",
    categoryId: "",
    designMarkdown: `# OpenKimi design catalog\n\nHost did not select a design system.\n\n${catalog}\n`,
    categoryMarkdown: guide,
    categoryGuideExcerpt: guide,
    skillExcerpt: skillExcerpt(skillRoot),
    pptdExcerpt: pptdExcerpt(skillRoot),
    recipesMarkdown: officialRecipesMarkdown(),
    palette: NEUTRAL_PALETTE,
  };
}

export function loadPlaybook(
  opts: {
    skillRoot?: string;
    designSystemId?: string;
    categoryId?: string;
    /** When false, missing ids do not fall back to pine-green / analysis-decision. */
    hostDefaults?: boolean;
  } = {},
): PlaybookBundle {
  const skillRoot = opts.skillRoot ?? resolveSkillRoot();
  const explicitDesign = opts.designSystemId?.trim() ?? "";
  const explicitCategory = opts.categoryId?.trim() ?? "";
  if (!explicitDesign && !explicitCategory && opts.hostDefaults === false) {
    return catalogOnlyPlaybook(skillRoot);
  }
  const designSystemId = explicitDesign || (opts.hostDefaults === false ? "" : DEFAULT_DESIGN_SYSTEM);
  const categoryId = explicitCategory || (opts.hostDefaults === false ? "" : DEFAULT_CATEGORY);
  if (!designSystemId) {
    const catalog = catalogOnlyPlaybook(skillRoot);
    if (!categoryId) return catalog;
    const categoryFile = path.join(skillRoot, "reference", "slides_categories", `${categoryId}.md`);
    return {
      ...catalog,
      categoryId,
      categoryMarkdown: fs.existsSync(categoryFile) ? fs.readFileSync(categoryFile, "utf8") : catalog.categoryMarkdown,
    };
  }
  const designFile = resolveDesignSystemFile(skillRoot, designSystemId);
  const designMarkdown = fs.readFileSync(designFile, "utf8");
  if (!categoryId) {
    const catalog = catalogOnlyPlaybook(skillRoot);
    return {
      ...catalog,
      designSystemId,
      designMarkdown,
      palette: extractPalette(designMarkdown),
    };
  }
  const categoryFile = path.join(skillRoot, "reference", "slides_categories", `${categoryId}.md`);
  if (!fs.existsSync(categoryFile)) {
    throw new Error(`slides category not found: ${categoryId} (${categoryFile})`);
  }
  const guideFile = path.join(skillRoot, "reference", "slides_categories.md");
  return {
    skillRoot,
    designSystemId,
    categoryId,
    designMarkdown,
    categoryMarkdown: fs.readFileSync(categoryFile, "utf8"),
    categoryGuideExcerpt: fs.readFileSync(guideFile, "utf8"),
    skillExcerpt: skillExcerpt(skillRoot),
    pptdExcerpt: pptdExcerpt(skillRoot),
    recipesMarkdown: officialRecipesMarkdown(),
    palette: extractPalette(designMarkdown),
  };
}
