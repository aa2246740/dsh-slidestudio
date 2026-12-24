/**
 * Chart OOXML element manipulation helpers and ECMA-376 child ordering tables.
 * Uses linear scanning and `parseTopLevelElements` rather than backtracking regexes.
 */
import { escapeXml, findTagEnd, getAttr, parseTopLevelElements, type TopLevelElement } from "./export-ooxml-xml.js";

export type RankFn = (localName: string) => number;
export type FontPair = Readonly<{ latin: string; ea: string }>;

const HEX6_RE = /^[0-9A-Fa-f]{6}$/;
const FILL_NAMES = new Set(["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"]);

function rankBySpec(spec: string): RankFn {
  const order = spec.split(" ");
  const extIdx = order.indexOf("extLst");
  const fallback = extIdx >= 0 ? extIdx - 0.5 : order.length;
  return (name) => {
    const idx = order.indexOf(name);
    return idx >= 0 ? idx : fallback;
  };
}

export const RANKS = {
  title: rankBySpec("tx layout overlay spPr txPr extLst"),
  barChart: rankBySpec("barDir grouping varyColors ser dLbls gapWidth overlap serLines axId extLst"),
  barSer: rankBySpec(
    "idx order tx spPr invertIfNegative pictureOptions dPt dLbls trendline errBars cat val shape extLst",
  ),
  lineSer: rankBySpec("idx order tx spPr marker dPt dLbls trendline errBars cat val smooth extLst"),
  radarSer: rankBySpec("idx order tx spPr marker dPt dLbls cat val extLst"),
  marker: rankBySpec("symbol size spPr extLst"),
  spPr: rankBySpec(
    "xfrm custGeom prstGeom noFill solidFill gradFill blipFill pattFill grpFill ln effectLst effectDag scene3d sp3d extLst",
  ),
  dLbl: rankBySpec(
    "idx delete layout tx numFmt spPr txPr dLblPos showLegendKey showVal showCatName showSerName showPercent showBubbleSize separator extLst",
  ),
  dLbls: rankBySpec(
    "dLbl delete numFmt spPr txPr dLblPos showLegendKey showVal showCatName showSerName showPercent showBubbleSize separator showLeaderLines leaderLines extLst",
  ),
  rPr: rankBySpec(
    "ln noFill solidFill gradFill blipFill pattFill grpFill effectLst effectDag highlight uLnTx uLn uFillTx uFill latin ea cs sym hlinkClick hlinkMouseOver rtl extLst",
  ),
};

const INVERT_ALLOWED_CHARTS = new Set(["barChart", "bar3DChart", "bubbleChart"]);

export function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  return rounded < min ? min : rounded > max ? max : rounded;
}

export function normalizeHex(color: string | undefined): string | undefined {
  if (!color) return undefined;
  const clean = color.trim().replace(/^#/, "");
  return HEX6_RE.test(clean) ? clean.toUpperCase() : undefined;
}

function isWs(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

export function makeEl(name: string, xml: string): TopLevelElement {
  const colon = name.indexOf(":");
  return { name, localName: colon >= 0 ? name.slice(colon + 1) : name, xml };
}

export function directChildren(elXml: string): TopLevelElement[] {
  const open = findTagEnd(elXml, 0);
  if (open.selfClosing) return [];
  const close = elXml.lastIndexOf("</");
  return close > open.end ? parseTopLevelElements(elXml.slice(open.end, close)) : [];
}

export function findChild(elXml: string, localName: string): TopLevelElement | undefined {
  return directChildren(elXml).find((c) => c.localName === localName);
}

export function childVal(kids: readonly TopLevelElement[], localName: string): string | undefined {
  const found = kids.find((c) => c.localName === localName);
  return found ? getAttr(found.xml, "val") : undefined;
}

export function isTrueVal(val: string | undefined): boolean {
  return val === "1" || val === "true";
}

export function readSolidHex(solidFillXml: string | undefined): string | undefined {
  if (!solidFillXml) return undefined;
  const clr = findChild(solidFillXml, "srgbClr");
  return clr ? normalizeHex(getAttr(clr.xml, "val")) : undefined;
}

function readTxPrHex(txPrXml: string | undefined): string | undefined {
  if (!txPrXml) return undefined;
  const p = findChild(txPrXml, "p")?.xml;
  if (!p) return undefined;
  const pPr = findChild(p, "pPr")?.xml;
  const defRPr = pPr ? findChild(pPr, "defRPr")?.xml : undefined;
  const defHex = readSolidHex(defRPr ? findChild(defRPr, "solidFill")?.xml : undefined);
  if (defHex) return defHex;
  const run = findChild(p, "r")?.xml;
  const rPr = run ? findChild(run, "rPr")?.xml : undefined;
  return readSolidHex(rPr ? findChild(rPr, "solidFill")?.xml : undefined);
}

/** Strip illegal `<c:invertIfNegative>` from non-bar/non-bubble `<c:ser>` children. */
export function stripIllegalInvertIfNegative(chartXml: string): string {
  if (!chartXml.includes("invertIfNegative")) return chartXml;
  const rootIdx = chartXml.indexOf("<c:chartSpace");
  const closeIdx = chartXml.lastIndexOf("</c:chartSpace>");
  if (rootIdx < 0 || closeIdx < rootIdx) return chartXml;
  const spaceEnd = closeIdx + "</c:chartSpace>".length;
  let changed = false;
  const cleanGroup = (groupXml: string) =>
    transformChildren(groupXml, (gk) =>
      gk.map((ser) => {
        if (ser.localName !== "ser") return ser;
        const cleaned = transformChildren(ser.xml, (s) => {
          const kept = s.filter((k) => k.localName !== "invertIfNegative");
          if (kept.length !== s.length) changed = true;
          return kept;
        });
        return makeEl(ser.name, cleaned);
      }),
    );
  const space = transformChildren(chartXml.slice(rootIdx, spaceEnd), (sk) =>
    sk.map((c) => {
      if (c.localName !== "chart") return c;
      const chart = transformChildren(c.xml, (ck) =>
        ck.map((node) => {
          if (node.localName !== "plotArea") return node;
          const pa = transformChildren(node.xml, (pk) =>
            pk.map((g) =>
              g.localName.endsWith("Chart") && !INVERT_ALLOWED_CHARTS.has(g.localName)
                ? makeEl(g.name, cleanGroup(g.xml))
                : g,
            ),
          );
          return makeEl(node.name, pa);
        }),
      );
      return makeEl(c.name, chart);
    }),
  );
  return changed ? `${chartXml.slice(0, rootIdx)}${space}${chartXml.slice(spaceEnd)}` : chartXml;
}

function skipWs(src: string, idx: number): number {
  let i = idx;
  while (i < src.length && isWs(src[i]!)) i++;
  return i;
}

function scanIdent(src: string, idx: number): number {
  let i = idx;
  while (i < src.length && !isWs(src[i]!) && src[i] !== "=" && src[i] !== "/" && src[i] !== ">") i++;
  return i;
}

/** Set or replace one attribute on a single XML start/self-closing tag. */
export function setTagAttr(openTag: string, attrName: string, rawValue: string): string {
  const encoded = escapeXml(rawValue);
  let i = scanIdent(openTag, 1);
  while (i < openTag.length) {
    i = skipWs(openTag, i);
    if (i >= openTag.length || openTag[i] === "/" || openTag[i] === ">") break;
    const start = i;
    i = scanIdent(openTag, i);
    const name = openTag.slice(start, i);
    i = skipWs(openTag, i);
    if (openTag[i] !== "=") continue;
    i = skipWs(openTag, i + 1);
    const quote = openTag[i];
    if (quote !== '"' && quote !== "'") break;
    const valEnd = openTag.indexOf(quote, i + 1);
    if (valEnd < 0) break;
    if (name === attrName) return `${openTag.slice(0, i + 1)}${encoded}${openTag.slice(valEnd)}`;
    i = valEnd + 1;
  }
  const closePos = openTag.endsWith("/>") ? openTag.length - 2 : openTag.length - 1;
  return `${openTag.slice(0, closePos)} ${attrName}="${encoded}"${openTag.slice(closePos)}`;
}

export function transformChildren(elXml: string, fn: (children: TopLevelElement[]) => TopLevelElement[]): string {
  const open = findTagEnd(elXml, 0);
  const openTag = elXml.slice(0, open.end);
  const next = fn(open.selfClosing ? [] : directChildren(elXml));
  if (next.length === 0 && open.selfClosing) return elXml;
  const tagName = openTag.slice(1).split(/[\s/>]/, 1)[0]!;
  const head = open.selfClosing ? `${openTag.slice(0, openTag.lastIndexOf("/"))}>` : openTag;
  const tail = open.selfClosing ? `</${tagName}>` : elXml.slice(elXml.lastIndexOf("</"));
  return `${head}${next.map((c) => c.xml).join("")}${tail}`;
}

export function upsertXml(
  children: readonly TopLevelElement[],
  name: string,
  xml: string,
  rankOf: RankFn,
): TopLevelElement[] {
  const item = makeEl(name, xml);
  const kept = children.filter((c) => c.localName !== item.localName);
  const targetRank = rankOf(item.localName);
  const pos = kept.findIndex((c) => rankOf(c.localName) > targetRank);
  if (pos < 0) kept.push(item);
  else kept.splice(pos, 0, item);
  return kept;
}

export function patchRPr(xml: string, fontPt?: number, hex?: string, fillIfMissing = true, bold?: boolean): string {
  const open = findTagEnd(xml, 0);
  let head = xml.slice(0, open.end);
  if (fontPt !== undefined) {
    head = setTagAttr(head, "sz", String(clampInt(fontPt * 100, 100, 400000)));
  }
  if (bold !== undefined) head = setTagAttr(head, "b", bold ? "1" : "0");
  const withAttrs = `${head}${xml.slice(open.end)}`;
  if (!hex) return withAttrs;
  return transformChildren(withAttrs, (kids) => {
    if (!fillIfMissing && !kids.some((k) => FILL_NAMES.has(k.localName))) return kids;
    const cleaned = kids.filter((k) => !FILL_NAMES.has(k.localName));
    return upsertXml(cleaned, "a:solidFill", `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`, RANKS.rPr);
  });
}

function mapNamedChild(xml: string, target: string, fn: (childXml: string) => string): string {
  return transformChildren(xml, (kids) => kids.map((k) => (k.localName === target ? makeEl(k.name, fn(k.xml)) : k)));
}

function noWrapBody(tx: string): string {
  const attrs = { wrap: "none", lIns: "0", tIns: "0", rIns: "0", bIns: "0" };
  return transformChildren(tx, (kids) => {
    const body = kids.find((k) => k.localName === "bodyPr")?.xml ?? "<a:bodyPr/>";
    const end = findTagEnd(body, 0).end;
    let head = body.slice(0, end);
    for (const [key, value] of Object.entries(attrs)) head = setTagAttr(head, key, value);
    return [makeEl("a:bodyPr", head + body.slice(end)), ...kids.filter((k) => k.localName !== "bodyPr")];
  });
}

/** Update an existing `<c:txPr>` or build a minimal valid `<c:txPr>`. */
export function patchOrBuildTxPr(
  existing: string | undefined,
  fontPt: number | undefined,
  hex: string | undefined,
  fonts?: FontPair,
  bold?: boolean,
  noWrap = false,
): string {
  if (!existing) {
    const sz = fontPt !== undefined ? ` sz="${clampInt(fontPt * 100, 100, 400000)}"` : "";
    const b = bold !== undefined ? ` b="${bold ? "1" : "0"}"` : "";
    const fill = hex ? `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>` : "";
    const ff = fonts ? `<a:latin typeface="${escapeXml(fonts.latin)}"/><a:ea typeface="${escapeXml(fonts.ea)}"/>` : "";
    const inner = `${fill}${ff}`;
    const def = inner ? `<a:defRPr${sz}${b}>${inner}</a:defRPr>` : `<a:defRPr${sz}${b}/>`;
    const tx = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${def}</a:pPr></a:p></c:txPr>`;
    return noWrap ? noWrapBody(tx) : tx;
  }
  const updateRun = (xml: string, target: string) =>
    mapNamedChild(xml, target, (x) => patchRPr(x, fontPt, hex, true, bold));
  return mapNamedChild(noWrap ? noWrapBody(existing) : existing, "p", (pXml) =>
    transformChildren(pXml, (pk) =>
      pk.map((p) => {
        if (p.localName === "pPr") return makeEl(p.name, updateRun(p.xml, "defRPr"));
        if (p.localName === "r" || p.localName === "fld") {
          return makeEl(p.name, updateRun(p.xml, "rPr"));
        }
        if (p.localName === "endParaRPr") {
          return makeEl(p.name, patchRPr(p.xml, fontPt, hex, false));
        }
        return p;
      }),
    ),
  );
}

// Replace opaque label backgrounds with noFill without touching text fills.
function transparentLabelShape(node: TopLevelElement): TopLevelElement {
  if (node.localName !== "spPr" || !node.xml.includes("solidFill")) return node;
  return makeEl(
    node.name,
    transformChildren(node.xml, (props) =>
      props.map((prop) => (prop.localName === "solidFill" ? makeEl("a:noFill", "<a:noFill/>") : prop)),
    ),
  );
}

function patchPointDLbl(
  dLblXml: string,
  ctx: {
    tx: string;
    shape: string;
    seriesFmt?: string;
    origSeriesHex?: string;
    fontPt?: number;
    hex?: string;
    fonts?: FontPair;
    bold?: boolean;
    keepPointInk: boolean;
  },
): string {
  return transformChildren(dLblXml, (children) => {
    const point = children.map(transparentLabelShape);
    if (isTrueVal(childVal(point, "delete"))) return point;
    const props = point.find((c) => c.localName === "txPr")?.xml;
    const pointHex = readTxPrHex(props);
    const preservePointInk = ctx.keepPointInk || (Boolean(pointHex) && pointHex !== ctx.origSeriesHex);
    const text = props
      ? patchOrBuildTxPr(props, ctx.fontPt, preservePointInk ? undefined : ctx.hex, ctx.fonts, ctx.bold, true)
      : ctx.tx;
    const withFmt =
      !ctx.seriesFmt || point.some((c) => c.localName === "numFmt")
        ? point
        : upsertXml(point, "c:numFmt", ctx.seriesFmt, RANKS.dLbl);
    const styled = withFmt.some((c) => c.localName === "spPr")
      ? withFmt
      : upsertXml(withFmt, "c:spPr", ctx.shape, RANKS.dLbl);
    return upsertXml(styled, "c:txPr", text, RANKS.dLbl);
  });
}

/** Update `<c:dLbls>` and point `<c:dLbl>` text styling while skipping `<c:delete val="1"/>`. */
export function patchDLbls(
  xml: string,
  fontPt: number | undefined,
  color: string | undefined,
  fonts?: FontPair,
  bold?: boolean,
  keepPointInk = false,
): string {
  const hex = normalizeHex(color);
  return transformChildren(xml, (kids) => {
    const deleted = isTrueVal(childVal(kids, "delete"));
    const origSeriesTx = kids.find((c) => c.localName === "txPr")?.xml;
    const origSeriesHex = readTxPrHex(origSeriesTx);
    const tx = patchOrBuildTxPr(origSeriesTx, fontPt, hex, fonts, bold, true);
    const shapes = kids.map(transparentLabelShape);
    const shape = shapes.find((c) => c.localName === "spPr")?.xml ?? "<c:spPr/>";
    const seriesFmt = kids.find((c) => c.localName === "numFmt")?.xml;
    const ctx = { tx, shape, seriesFmt, origSeriesHex, fontPt, hex, fonts, bold, keepPointInk };
    const out = shapes.map((k) => {
      if (k.localName === "txPr") return makeEl(k.name, tx);
      if (k.localName === "dLbl") return makeEl(k.name, patchPointDLbl(k.xml, ctx));
      return k;
    });
    if (deleted || out.some((k) => k.localName === "txPr")) return out;
    return upsertXml(out, "c:txPr", patchOrBuildTxPr(undefined, fontPt, hex, fonts, bold, true), RANKS.dLbls);
  });
}
