// Real font embedding for exported PPTX: subset vendored woff2 faces to the
// deck's charset, then wire OOXML embeddedFontLst parts into the zip.

import fs from "node:fs";
import path from "node:path";
import { Font, woff2 } from "fonteditor-core";
import {
  resolveTextStyle,
  type PptdElement,
  type PptdProject,
  type TextElement,
} from "@open-slidestudio/pptd-v2";
import { pinZipEntryDates } from "./export-timestamps.js";
import { unwrapEotToTtf, wrapTtfAsEot } from "./font-eot.js";
export { unwrapEotToTtf, wrapTtfAsEot };

/** One vendored face of a family: a font file plus its css font-weight and optional style. */
export type FontFaceSource = {
  weight: number;
  file: string;
  style?: "normal" | "italic";
};

export type EmbeddedFontFace = {
  typeface: string;
  /** OOXML slot weight: ≤500 → regular/italic child, >500 → bold/boldItalic child. */
  weight: number;
  /** OOXML 仅支持 regular/bold/italic/boldItalic 四个槽位；中间字重需注册独立字族名。 */
  italic?: boolean;
  ttf: Buffer;
  glyphs: number;
};

export type EmbeddedFontInfo = {
  typeface: string;
  weight: number;
  bytes: number;
  glyphs: number;
};

export type SkippedFont = {
  typeface: string;
  reason: string;
};

export type FontEmbedPlan = {
  fonts: EmbeddedFontFace[];
  skipped: SkippedFont[];
};

export type FontEmbedOptions = {
  fontsDir: string;
  families: Map<string, FontFaceSource[]>;
};

let woff2Ready: Promise<unknown> | undefined;
function ensureWoff2(): Promise<unknown> {
  if (!woff2Ready) woff2Ready = woff2.init();
  return woff2Ready;
}

function walkStrings(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") {
    if (value) visit(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkStrings(item, visit);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) walkStrings(item, visit);
  }
}

function addFamilyParts(
  families: Set<string>,
  value: string | { latin: string; ea: string } | undefined,
): void {
  if (typeof value === "string") {
    if (value.trim()) families.add(value.trim());
    return;
  }
  if (value && typeof value === "object") {
    if (value.ea?.trim()) families.add(value.ea.trim());
    if (value.latin?.trim()) families.add(value.latin.trim());
  }
}

/**
 * Collect the deck's font families and a charset covering every renderable
 * string. The charset is a union over all text, so each embedded face gets a
 * conservative superset of the glyphs it can be asked to draw.
 */
export function collectUsedText(project: PptdProject): {
  families: Set<string>;
  charset: Set<number>;
} {
  const families = new Set<string>();
  const charset = new Set<number>();
  for (let cp = 0x20; cp <= 0x7e; cp += 1) charset.add(cp);
  // Chart value formatting emits U+2212 (Unicode minus) for negative numbers.
  charset.add(0x2212);

  const theme = project.presentation.theme;
  for (const style of Object.values(theme?.textStyles ?? {})) {
    addFamilyParts(
      families,
      style?.fontFamily as string | { latin: string; ea: string } | undefined,
    );
  }
  for (const custom of project.presentation.customFonts ?? []) {
    addFamilyParts(families, custom?.family);
  }

  const remember = (text: string) => {
    for (const ch of text) charset.add(ch.codePointAt(0)!);
  };
  if (project.presentation.title) remember(project.presentation.title);

  for (const loaded of project.pages) {
    const page = loaded.page;
    if (page.notes) remember(page.notes);
    for (const el of page.elements as PptdElement[]) {
      if (el.elementType === "text") {
        const content = (el as TextElement).content;
        addFamilyParts(families, content?.fontFamily);
        const resolved = resolveTextStyle(content ?? { text: "" }, theme);
        addFamilyParts(families, resolved.fontFamily);
      }
      walkStrings(el, remember);
    }
  }
  return { families, charset };
}

/** OS/2 fsType bit 0x0002 = Restricted License: embedding is not permitted. */
export function fsTypeRestricted(fsType: number | undefined): boolean {
  return ((fsType ?? 0) & 0x0002) !== 0;
}

/** Read fsType straight from the sfnt directory, before any subset work. */
export function sfntFsType(sfnt: Uint8Array): number | undefined {
  const buf = Buffer.isBuffer(sfnt) ? sfnt : Buffer.from(sfnt);
  if (buf.byteLength < 12) return undefined;
  const numTables = buf.readUInt16BE(4);
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    if (off + 16 > buf.byteLength) return undefined;
    if (buf.toString("ascii", off, off + 4) === "OS/2") {
      const tableOff = buf.readUInt32BE(off + 8);
      return tableOff + 10 <= buf.byteLength ? buf.readUInt16BE(tableOff + 8) : undefined;
    }
  }
  return undefined;
}

function decodeToSfnt(bytes: Buffer): Buffer {
  // woff2 signature 'wOF2'; plain woff ('wOFF') is left for Font to reject.
  if (bytes.byteLength >= 4 && bytes.toString("ascii", 0, 4) === "wOF2") {
    return Buffer.from(woff2.decode(bytes));
  }
  return bytes;
}

/** fonteditor only converts CFF1 outlines; CFF2 (variable OTTO) cannot embed. */
function sfntHasCff2(sfnt: Buffer): boolean {
  if (sfnt.byteLength < 12) return false;
  const numTables = sfnt.readUInt16BE(4);
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    if (off + 16 > sfnt.byteLength) return false;
    if (sfnt.toString("ascii", off, off + 4) === "CFF2") return true;
  }
  return false;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * PowerPoint binds embedded fonts by name-table identity. When the internal
 * family differs from the CSS family we rename IDs 1/3/4/6/16 so the typeface
 * attribute resolves. postScriptName stays ASCII per the PostScript spec.
 * `subFamily` is "Regular" or "Bold": IDs 2/17 carry it, ID 4 becomes
 * `${family} Bold`, and ID 6 gets the matching -Regular/-Bold suffix.
 */
function rewriteNameTable(
  name: Record<string, string | undefined>,
  family: string,
  index: number,
  subFamily: "Regular" | "Bold" | "Italic" | "Bold Italic" = "Regular",
): void {
  if (
    name.fontFamily === family &&
    name.preferredFamily === family &&
    name.fontSubFamily === subFamily
  ) {
    return;
  }
  const ascii =
    family.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `EmbeddedFont${index}`;
  const psSuffix = subFamily.replace(/\s+/g, "");
  name.fontFamily = family;
  name.preferredFamily = family;
  name.preferredSubFamily = subFamily;
  name.fontSubFamily = subFamily;
  name.fullName = subFamily === "Regular" ? family : `${family} ${subFamily}`;
  name.postScriptName = `${ascii}-${psSuffix}`;
  const version = (name.version ?? "1.0").replace(/^version\s*/i, "");
  name.uniqueSubFamily = `${version};${family};${subFamily}`;
}

/**
 * Pick the entry whose weight is closest to `target` among those accepted by
 * `accept`. Ties keep css order (first match wins).
 */
function closestWeight(
  entries: FontFaceSource[],
  target: number,
  accept: (weight: number) => boolean,
): FontFaceSource | undefined {
  let best: FontFaceSource | undefined;
  for (const entry of entries) {
    if (!accept(entry.weight)) continue;
    if (!best || Math.abs(entry.weight - target) < Math.abs(best.weight - target)) {
      best = entry;
    }
  }
  return best;
}

type FontSlotPick = {
  entry: FontFaceSource;
  subFamily: "Regular" | "Bold" | "Italic" | "Bold Italic";
  weight: number;
  italic: boolean;
};

function selectFontPicks(entries: FontFaceSource[]): FontSlotPick[] {
  const normal = entries.filter((e) => e.style !== "italic");
  const italic = entries.filter((e) => e.style === "italic");
  const base = normal.length ? normal : entries;
  const reg = closestWeight(base, 400, (w) => w <= 500) ?? base[0]!;
  const bold = closestWeight(base, 700, (w) => w > 500);
  const picks: FontSlotPick[] = [{ entry: reg, subFamily: "Regular", weight: 400, italic: false }];
  if (bold && bold !== reg) picks.push({ entry: bold, subFamily: "Bold", weight: 700, italic: false });
  if (!italic.length) return picks;
  const ital = closestWeight(italic, 400, (w) => w <= 500) ?? italic[0];
  const boldItal = closestWeight(italic, 700, (w) => w > 500);
  if (ital && ital !== reg) picks.push({ entry: ital, subFamily: "Italic", weight: 400, italic: true });
  if (boldItal && boldItal !== ital && boldItal !== bold) {
    picks.push({ entry: boldItal, subFamily: "Bold Italic", weight: 700, italic: true });
  }
  return picks;
}

/**
 * Subset every used family that ships in fonts.css into real TTF payloads.
 * OOXML supports up to four slots per embedded family: regular, bold, italic,
 * and boldItalic. Per-font failures never abort the export — the family lands
 * in `skipped`.
 */
export async function buildEmbeddedFonts(
  project: PptdProject,
  families: Map<string, FontFaceSource[]>,
  fontsDir: string,
): Promise<FontEmbedPlan> {
  await ensureWoff2();
  const used = collectUsedText(project);
  const codepoints = [...used.charset].sort((a, b) => a - b);
  const plan: FontEmbedPlan = { fonts: [], skipped: [] };
  const sorted = [...used.families].sort((a, b) => a.localeCompare(b));

  for (const [index, family] of sorted.entries()) {
    const entries = families.get(family);
    if (!entries?.length) {
      plan.skipped.push({ typeface: family, reason: "not in fonts.css" });
      continue;
    }
    for (const pick of selectFontPicks(entries)) {
      try {
        const file = path.isAbsolute(pick.entry.file)
          ? pick.entry.file
          : path.join(fontsDir, pick.entry.file);
        const sfnt = decodeToSfnt(fs.readFileSync(file));
        const fsType = sfntFsType(sfnt);
        if (fsTypeRestricted(fsType)) {
          plan.skipped.push({ typeface: family, reason: "license (fsType Restricted)" });
          continue;
        }
        if (sfntHasCff2(sfnt)) {
          plan.skipped.push({ typeface: family, reason: "unsupported CFF2 outlines" });
          continue;
        }
        const magic = sfnt.toString("ascii", 0, 4);
        const font = Font.create(sfnt, {
          type: magic === "OTTO" ? "otf" : "ttf",
          subset: codepoints,
        });
        const data = font.get();
        rewriteNameTable(
          data.name as Record<string, string | undefined>,
          family,
          index,
          pick.subFamily,
        );
        const ttf = Buffer.from(font.write({ type: "ttf", toBuffer: true }) as Buffer);
        plan.fonts.push({
          typeface: family,
          weight: pick.weight,
          ...(pick.italic ? { italic: true } : {}),
          ttf,
          glyphs: Array.isArray(data.glyf) ? data.glyf.length : 0,
        });
      } catch (error) {
        plan.skipped.push({
          typeface: family,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return plan;
}

/**
 * Inject fntdata parts, rels, and p:embeddedFontLst into a pptx zip.
 * embeddedFontLst must sit before p:defaultTextStyle in p:presentation.
 */
export async function embedFontsIntoPptx(
  buffer: Buffer,
  plan: FontEmbedPlan,
): Promise<{ data: Buffer; embedded: EmbeddedFontInfo[] }> {
  if (!plan.fonts.length) return { data: buffer, embedded: [] };
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buffer);

  const wrappedEots = plan.fonts.map((font) => wrapTtfAsEot(font.ttf, font.typeface, font.weight, font.italic === true));
  wrappedEots.forEach((eot, index) => {
    zip.file(`ppt/fonts/font${index + 1}.fntdata`, eot);
  });

  const ctFile = zip.file("[Content_Types].xml");
  if (!ctFile) throw new Error("native exporter: [Content_Types].xml missing");
  let contentTypes = await ctFile.async("string");
  if (!/Extension="fntdata"/.test(contentTypes)) {
    contentTypes = contentTypes.replace(
      "</Types>",
      '<Default Extension="fntdata" ContentType="application/x-fontdata"/></Types>',
    );
    zip.file("[Content_Types].xml", contentTypes);
  }

  const relsPath = "ppt/_rels/presentation.xml.rels";
  const relsFile = zip.file(relsPath);
  if (!relsFile) throw new Error(`native exporter: ${relsPath} missing`);
  let rels = await relsFile.async("string");
  let maxRid = 0;
  for (const m of rels.matchAll(/Id="rId(\d+)"/g)) {
    maxRid = Math.max(maxRid, Number(m[1]));
  }
  const relEntries = plan.fonts
    .map(
      (font, index) =>
        `<Relationship Id="rId${maxRid + index + 1}" ` +
        `Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" ` +
        `Target="fonts/font${index + 1}.fntdata"/>`,
    )
    .join("");
  zip.file(relsPath, rels.replace("</Relationships>", `${relEntries}</Relationships>`));

  const presFile = zip.file("ppt/presentation.xml");
  if (!presFile) throw new Error("native exporter: ppt/presentation.xml missing");
  let pres = await presFile.async("string");
  if (!/embedTrueTypeFonts=/.test(pres)) {
    pres = pres.replace(/<p:presentation\b/, '<p:presentation embedTrueTypeFonts="1"');
  }
  if (!/saveSubsetFonts=/.test(pres)) {
    pres = pres.replace(/<p:presentation\b/, '<p:presentation saveSubsetFonts="1"');
  }
  if (!pres.includes("<p:embeddedFontLst")) {
    // One p:embeddedFont per family; each embedded face fills its weight slot
    // (≤500 regular, >500 bold) with its own rId/fntdata part.
    const slotsByFamily = new Map<
      string,
      { regular?: number; bold?: number; italic?: number; boldItalic?: number }
    >();
    plan.fonts.forEach((font, index) => {
      const rid = maxRid + index + 1;
      let slots = slotsByFamily.get(font.typeface);
      if (!slots) {
        slots = {};
        slotsByFamily.set(font.typeface, slots);
      }
      if (font.italic) {
        if (font.weight > 500) {
          if (slots.boldItalic === undefined) slots.boldItalic = rid;
        } else if (slots.italic === undefined) {
          slots.italic = rid;
        }
      } else if (font.weight > 500) {
        if (slots.bold === undefined) slots.bold = rid;
      } else if (slots.regular === undefined) {
        slots.regular = rid;
      }
    });
    const fontLst = `<p:embeddedFontLst>${[...slotsByFamily]
      .map(([typeface, slots]) => {
        const regular = slots.regular ?? slots.bold;
        return (
          `<p:embeddedFont><p:font typeface="${escapeXmlAttr(typeface)}"/>` +
          (regular !== undefined ? `<p:regular r:id="rId${regular}"/>` : "") +
          (slots.bold !== undefined ? `<p:bold r:id="rId${slots.bold}"/>` : "") +
          (slots.italic !== undefined ? `<p:italic r:id="rId${slots.italic}"/>` : "") +
          (slots.boldItalic !== undefined ? `<p:boldItalic r:id="rId${slots.boldItalic}"/>` : "") +
          `</p:embeddedFont>`
        );
      })
      .join("")}</p:embeddedFontLst>`;
    if (pres.includes("<p:defaultTextStyle")) {
      pres = pres.replace("<p:defaultTextStyle", `${fontLst}<p:defaultTextStyle`);
    } else {
      pres = pres.replace("</p:presentation>", `${fontLst}</p:presentation>`);
    }
  }
  zip.file("ppt/presentation.xml", pres);

  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) delete zip.files[name];
  }
  pinZipEntryDates(zip);
  const data = (await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  })) as Buffer;
  return {
    data,
    embedded: plan.fonts.map((font, index) => ({
      typeface: font.typeface,
      weight: font.weight,
      bytes: wrappedEots[index]!.byteLength,
      glyphs: font.glyphs,
    })),
  };
}
