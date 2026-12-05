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

/** One vendored face of a family: a font file plus its css font-weight. */
export type FontFaceSource = {
  weight: number;
  file: string;
};

export type EmbeddedFontFace = {
  typeface: string;
  /** OOXML slot weight: ≤500 → p:regular child, >500 → p:bold child. */
  weight: number;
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
  subFamily: "Regular" | "Bold" = "Regular",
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
  name.fontFamily = family;
  name.preferredFamily = family;
  name.preferredSubFamily = subFamily;
  name.fontSubFamily = subFamily;
  name.fullName = subFamily === "Regular" ? family : `${family} ${subFamily}`;
  name.postScriptName = `${ascii}-${subFamily}`;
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

/**
 * Subset every used family that ships in fonts.css into real TTF payloads.
 * A family yields up to two faces: the regular slot (weight closest to 400
 * among ≤500, else the first entry) and the bold slot (closest to 700 among
 * >500, when a distinct face exists). Per-font failures never abort the
 * export — the family lands in `skipped`.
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
    const regularEntry = closestWeight(entries, 400, (w) => w <= 500) ?? entries[0]!;
    const boldEntry = closestWeight(entries, 700, (w) => w > 500);
    const picks: {
      entry: FontFaceSource;
      subFamily: "Regular" | "Bold";
      weight: number;
    }[] = [{ entry: regularEntry, subFamily: "Regular", weight: 400 }];
    if (boldEntry && boldEntry !== regularEntry) {
      picks.push({ entry: boldEntry, subFamily: "Bold", weight: 700 });
    }
    for (const pick of picks) {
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

/** 读取 sfnt 目录中指定表在缓冲区中的偏移与长度。 */
function sfntTableRange(sfnt: Buffer, tag: string): { offset: number; length: number } | undefined {
  if (sfnt.byteLength < 12) return undefined;
  const numTables = sfnt.readUInt16BE(4);
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    if (off + 16 > sfnt.byteLength) return undefined;
    if (sfnt.toString("ascii", off, off + 4) === tag) {
      const offset = sfnt.readUInt32BE(off + 8);
      const length = sfnt.readUInt32BE(off + 12);
      if (offset + length <= sfnt.byteLength) return { offset, length };
      return undefined;
    }
  }
  return undefined;
}

/** 构造带字节长度前缀与 2 字节 NUL 终止符的 UTF-16LE EOT 字符串字段。 */
function eotUtf16Field(text: string): Buffer {
  const utf16 = Buffer.from(text, "utf16le");
  const out = Buffer.alloc(2 + utf16.byteLength + 2);
  out.writeUInt16LE(utf16.byteLength, 0);
  utf16.copy(out, 2);
  return out;
}

/**
 * 将 TrueType 子集封装为 OOXML `application/x-fontdata`（W3C EOT 0x00020001）容器。
 * PowerPoint 与 LibreOffice Impress 均按 EOT 头（魔数 0x504C）识别 `.fntdata`，
 * 直接写入裸 TTF 会导致无宿主字体的 Office/LibreOffice 静默回退系统字体。
 */
export function wrapTtfAsEot(ttf: Buffer, family: string, weight: number): Buffer {
  const subFamily = weight > 500 ? "Bold" : "Regular";
  const fullName = subFamily === "Regular" ? family : `${family} ${subFamily}`;
  const strings = Buffer.concat([
    eotUtf16Field(family),
    eotUtf16Field(subFamily),
    eotUtf16Field("1.0"),
    eotUtf16Field(fullName),
    Buffer.alloc(2), // Padding5 / RootStringSize = 0
  ]);
  const headerLen = 82 + strings.byteLength;
  const hdr = Buffer.alloc(82);
  hdr.writeUInt32LE(headerLen + ttf.byteLength, 0); // EOTSize
  hdr.writeUInt32LE(ttf.byteLength, 4); // FontDataSize
  hdr.writeUInt32LE(0x00020001, 8); // Version
  hdr.writeUInt32LE(0, 12); // Flags: 无压缩、无 XOR 加密
  hdr.writeUInt8(1, 26); // Charset: DEFAULT_CHARSET
  hdr.writeUInt8(0, 27); // Italic
  hdr.writeUInt32LE(weight > 500 ? 700 : 400, 28); // Weight
  hdr.writeUInt16LE(0, 32); // fsType: 默认可安装，若有 OS/2 则下面覆写
  hdr.writeUInt16LE(0x504c, 34); // MagicNumber "LP"

  const os2 = sfntTableRange(ttf, "OS/2");
  if (os2) {
    if (os2.length >= 10) {
      hdr.writeUInt16LE(ttf.readUInt16BE(os2.offset + 8), 32); // fsType
    }
    if (os2.length >= 42) {
      ttf.copy(hdr, 16, os2.offset + 32, os2.offset + 42); // FontPANOSE (10B)
    }
    if (os2.length >= 58) {
      for (let i = 0; i < 4; i += 1) {
        hdr.writeUInt32LE(ttf.readUInt32BE(os2.offset + 42 + i * 4), 36 + i * 4); // UnicodeRange1..4
      }
    }
    if (os2.length >= 86) {
      hdr.writeUInt32LE(ttf.readUInt32BE(os2.offset + 78), 52); // CodePageRange1
      hdr.writeUInt32LE(ttf.readUInt32BE(os2.offset + 82), 56); // CodePageRange2
    }
  }
  const head = sfntTableRange(ttf, "head");
  if (head && head.length >= 12) {
    hdr.writeUInt32LE(ttf.readUInt32BE(head.offset + 8), 60); // CheckSumAdjustment
  }
  return Buffer.concat([hdr, strings, ttf]);
}

/** 从 EOT 封装的 `.fntdata` 中解出内部原始 TrueType 载荷；若本身已是裸 sfnt 则原样返回。 */
export function unwrapEotToTtf(fntdata: Uint8Array): Buffer {
  const buf = Buffer.from(fntdata);
  if (buf.byteLength >= 84 && buf.readUInt16LE(34) === 0x504c) {
    const eotSize = buf.readUInt32LE(0);
    const fontDataSize = buf.readUInt32LE(4);
    const offset = eotSize - fontDataSize;
    if (offset >= 82 && offset + fontDataSize <= buf.byteLength) {
      return buf.subarray(offset, offset + fontDataSize);
    }
  }
  return buf;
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

  const wrappedEots = plan.fonts.map((font) => wrapTtfAsEot(font.ttf, font.typeface, font.weight));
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
    const slotsByFamily = new Map<string, { regular?: number; bold?: number }>();
    plan.fonts.forEach((font, index) => {
      const rid = maxRid + index + 1;
      let slots = slotsByFamily.get(font.typeface);
      if (!slots) {
        slots = {};
        slotsByFamily.set(font.typeface, slots);
      }
      if (font.weight > 500) {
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
