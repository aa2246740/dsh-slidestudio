import path from "node:path";
import type JSZip from "jszip";

export type Relationship = {
  id: string;
  type: string;
  target: string;
  mode?: string;
};

export type TopLevelElement = {
  name: string;
  localName: string;
  xml: string;
};

export function parseRelationships(xml: string): Relationship[] {
  const openMatch = /<Relationships\b/.exec(xml);
  if (!openMatch) return [];
  const openEnd = findTagEnd(xml, openMatch.index);
  const closeIdx = xml.lastIndexOf("</Relationships>");
  if (openEnd.selfClosing || closeIdx < openEnd.end) return [];
  const out: Relationship[] = [];
  for (const el of parseTopLevelElements(xml.slice(openEnd.end, closeIdx))) {
    if (el.localName !== "Relationship") continue;
    const id = getAttr(el.xml, "Id") ?? "";
    const type = getAttr(el.xml, "Type") ?? "";
    const target = getAttr(el.xml, "Target") ?? "";
    const mode = getAttr(el.xml, "TargetMode");
    if (id && type) out.push({ id, type, target, ...(mode ? { mode } : {}) });
  }
  return out;
}

export function parseTopLevelElements(fragment: string): TopLevelElement[] {
  const out: TopLevelElement[] = [];
  let i = 0;
  while (i < fragment.length) {
    const lt = fragment.indexOf("<", i);
    if (lt < 0) break;
    const skipped = skipSpecialMarkup(fragment, lt, false);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    if (fragment.startsWith("</", lt)) {
      i = findTagEnd(fragment, lt).end;
      continue;
    }
    const nameMatch = /^<([A-Za-z_][\w.:-]*)/.exec(fragment.slice(lt, lt + 128));
    if (!nameMatch) break;
    const name = nameMatch[1]!;
    const colon = name.indexOf(":");
    const localName = colon >= 0 ? name.slice(colon + 1) : name;
    const openEnd = findTagEnd(fragment, lt);
    if (openEnd.selfClosing) {
      out.push({ name, localName, xml: fragment.slice(lt, openEnd.end) });
      i = openEnd.end;
      continue;
    }
    const end = findClosingEnd(fragment, openEnd.end, name);
    out.push({ name, localName, xml: fragment.slice(lt, end) });
    i = end;
  }
  return out;
}

function findClosingEnd(fragment: string, start: number, name: string): number {
  let depth = 1;
  let cursor = start;
  while (depth > 0 && cursor < fragment.length) {
    const nextLt = fragment.indexOf("<", cursor);
    if (nextLt < 0) throw new Error(`native exporter: unclosed element <${name}>`);
    const nextSkipped = skipSpecialMarkup(fragment, nextLt, true);
    if (nextSkipped !== undefined) {
      cursor = nextSkipped;
    } else if (fragment.startsWith("</", nextLt)) {
      depth--;
      cursor = findTagEnd(fragment, nextLt).end;
    } else {
      const tagEnd = findTagEnd(fragment, nextLt);
      if (!tagEnd.selfClosing) depth++;
      cursor = tagEnd.end;
    }
  }
  return cursor;
}

function skipSpecialMarkup(xml: string, pos: number, strict: boolean): number | undefined {
  const markers: ReadonlyArray<[string, string, string]> = [
    ["<!--", "-->", "comment"],
    ["<![CDATA[", "]]>", "CDATA"],
    ["<?", "?>", "PI"],
  ];
  for (const [open, close, label] of markers) {
    if (!xml.startsWith(open, pos)) continue;
    const end = xml.indexOf(close, pos + open.length);
    if (end < 0) {
      if (strict) throw new Error(`native exporter: unterminated XML ${label}`);
      return xml.length;
    }
    return end + close.length;
  }
  return undefined;
}

export function findTagEnd(xml: string, start: number): { end: number; selfClosing: boolean } {
  let quote: string | undefined;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i]!;
    if (quote) {
      if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      let prev = i - 1;
      while (prev > start && /\s/.test(xml[prev]!)) prev--;
      return { end: i + 1, selfClosing: xml[prev] === "/" };
    }
  }
  throw new Error(`native exporter: unterminated XML tag at offset ${start}`);
}

export function getAttr(tag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const openTag = tag.slice(0, findTagEnd(tag, 0).end);
  const m = new RegExp(`\\s${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(openTag);
  return m ? unescapeXml(m[1] ?? m[2] ?? "") : undefined;
}

export function resolveTargetPart(sourcePart: string, rawTarget: string): string {
  const clean = rawTarget.split("#")[0] ?? "";
  const joined = clean.startsWith("/") ? clean.slice(1) : path.posix.join(path.posix.dirname(sourcePart), clean);
  const normalized = path.posix.normalize(joined).replace(/^\/+/, "");
  if (normalized === ".." || normalized.startsWith("../")) {
    throw new Error(`native exporter: target escapes package root: ${rawTarget}`);
  }
  return normalized;
}

function findZipEntryName(zip: JSZip, part: string): string | undefined {
  const direct = zip.file(part);
  if (direct && !direct.dir) return direct.name;
  let decoded = part;
  try {
    decoded = decodeURIComponent(part);
  } catch {
    decoded = part;
  }
  if (decoded !== part) {
    const byDecoded = zip.file(decoded);
    if (byDecoded && !byDecoded.dir) return byDecoded.name;
  }
  const lower = decoded.toLowerCase();
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir && name.toLowerCase() === lower) return name;
  }
  return undefined;
}

export function relsPartOf(part: string): string {
  return path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`);
}

export async function readRequiredXml(zip: JSZip, part: string, label: string): Promise<string> {
  const name = findZipEntryName(zip, part);
  if (!name) throw new Error(`native exporter: missing required ${label} part: ${part}`);
  const raw = await zip.file(name)!.async("string");
  return raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unescapeXml(value: string): string {
  return value.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[0-9a-fA-F]+);/g, (match, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    const code = entity.startsWith("#x") ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
  });
}
