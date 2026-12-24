/**
 * Series-level OOXML chart patches: line styles / line-free point series, per-point
 * `<c:dPt>` colors, per-series label colors, and point-level `<c:dLbl>` layout overrides.
 */
import type { PointLabelShift } from "./chart-map.js";
import { getAttr, escapeXml, type TopLevelElement } from "./export-ooxml-xml.js";
import {
  RANKS,
  childVal,
  directChildren,
  isTrueVal,
  findChild,
  makeEl,
  normalizeHex,
  patchDLbls,
  patchOrBuildTxPr,
  readSolidHex,
  transformChildren,
  upsertXml,
} from "./export-ooxml-style-xml.js";

const NO_LINE_RE = /<a:ln\b[^>]*>[\s\S]*?<a:noFill\s*\/>[\s\S]*?<\/a:ln>/;
const LN_ORDER = [
  "noFill",
  "solidFill",
  "gradFill",
  "pattFill",
  "prstDash",
  "custDash",
  "round",
  "bevel",
  "miter",
  "headEnd",
  "tailEnd",
  "extLst",
];

function lnRank(name: string): number {
  const idx = LN_ORDER.indexOf(name);
  return idx >= 0 ? idx : LN_ORDER.length - 1;
}

/** Per-series visual extensions applied during chart XML post-processing. */
export type SeriesVisualSpec = Readonly<{
  lineStyle?: "solid" | "dashed" | "dotted" | "none";
  pointColors?: readonly string[];
  labelColor?: string;
  seriesColor?: string;
}>;

function hasNoFillLineStroke(serXml: string): boolean {
  const spXml = findChild(serXml, "spPr")?.xml;
  return spXml ? NO_LINE_RE.test(spXml) : false;
}

/** Numeric caches can omit points. Preserve their original category indexes. */
export function readChartValues(ser: TopLevelElement) {
  const cache = findChild(ser.xml, "val")?.xml ?? "";
  const declared = Number(cache.match(/<c:ptCount\s+val="(\d+)"/)?.[1] ?? 0);
  const values: number[] = [];
  const missing: boolean[] = [];
  for (const m of cache.matchAll(/<c:pt\s+idx="(\d+)"[^>]*>\s*<c:v>([^<]*)<\/c:v>/g)) {
    const index = Number(m[1]);
    if (index >= 1048576 || !m[2]?.trim() || !Number.isFinite(Number(m[2]))) continue;
    values[index] = Number(m[2]);
  }
  const count = Math.max(values.length, Math.min(1048576, declared));
  for (let i = 0; i < count; i++) {
    missing[i] = values[i] === undefined;
    values[i] ??= 0;
  }
  const numFmt = findChild(findChild(ser.xml, "dLbls")?.xml ?? "<x/>", "numFmt");
  return { values, missing, formatCode: numFmt ? getAttr(numFmt.xml, "formatCode") : undefined };
}

/** Remove optional decimal placeholders only from numeric tokens, never literals or fixed fractions. */
function integerLabelCode(code: string) {
  return code.replace(/"[^"]*"|\\.|\[[^\]]*\]|[0#?][0#?,]*\.#+(?![0#?])/g, (token) =>
    /^[0#?]/.test(token) ? token.slice(0, token.indexOf(".")) : token,
  );
}

function buildPointDLbl(
  index: number,
  shift: PointLabelShift | undefined,
  opts: {
    allInteger: boolean;
    code: string;
    integerCode: string;
    integers: Set<number>;
    numFmt: string;
    seriesFmt: string;
    seriesTxPr?: string;
    seriesPos?: string;
    flags: string;
  },
): TopLevelElement | undefined {
  if (shift?.hidden) return makeEl("c:dLbl", `<c:dLbl><c:idx val="${index}"/><c:delete val="1"/></c:dLbl>`);
  const x = Number(shift?.dx.toFixed(9) ?? 0);
  const y = Number(shift?.dy.toFixed(9) ?? 0);
  const layout =
    x || y
      ? "<c:layout><c:manualLayout>" +
        (x ? '<c:x val="' + x + '"/>' : "") +
        (y ? '<c:y val="' + y + '"/>' : "") +
        "</c:manualLayout></c:layout>"
      : "";
  const intOverride = !opts.allInteger && opts.code !== opts.integerCode && opts.integers.has(index);
  if (!layout && !intOverride && !shift?.flip && !shift?.ink) return undefined;
  // WPS resets a point-level <c:dLbl> without <c:numFmt> to General instead of inheriting <c:dLbls><c:numFmt>.
  const fmt = intOverride ? opts.numFmt : opts.seriesFmt;
  const shape = "<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>";
  const text = patchOrBuildTxPr(opts.seriesTxPr, undefined, normalizeHex(shift?.ink), undefined, undefined, true);
  // WPS defaults a point override to right, even when its series is explicitly top.
  const origin = shift?.flip ?? opts.seriesPos;
  const pos = origin === "t" || origin === "b" || origin === "outEnd" ? '<c:dLblPos val="' + origin + '"/>' : "";
  return makeEl("c:dLbl", `<c:dLbl><c:idx val="${index}"/>${layout}${fmt}${shape}${text}${pos}${opts.flags}</c:dLbl>`);
}

/** Emit one CT_DLbl per point, combining number and position overrides before text/show flags. */
export function patchPointLabels(serXml: string, shifts?: readonly PointLabelShift[]) {
  const row = readChartValues(makeEl("c:ser", serXml));
  const code = row.formatCode ?? "";
  const integerCode = integerLabelCode(code);
  if (integerCode === code && !shifts?.length) return serXml;
  const present = row.values.flatMap((value, k) => (row.missing[k] ? [] : [k]));
  const integers = new Set(present.filter((k) => Number.isInteger(row.values[k])));
  const allInteger = integers.size > 0 && integers.size === present.length;
  const numFmt = '<c:numFmt formatCode="' + escapeXml(integerCode) + '" sourceLinked="0"/>';
  return serXml.replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/, (block) =>
    transformChildren(block, (kids) => {
      if (!isTrueVal(childVal(kids, "showVal")) || isTrueVal(childVal(kids, "delete"))) return kids;
      const existing = new Set(
        kids.filter((k) => k.localName === "dLbl").map((k) => Number(childVal(directChildren(k.xml), "idx"))),
      );
      const flags = kids
        .filter((k) => /^show(LegendKey|Val|CatName|SerName|Percent|BubbleSize)$/.test(k.localName))
        .map((k) => k.xml)
        .join("");
      const next = allInteger && code !== integerCode ? upsertXml(kids, "c:numFmt", numFmt, RANKS.dLbls) : kids;
      const seriesFmt =
        next.find((c) => c.localName === "numFmt")?.xml ??
        (code ? '<c:numFmt formatCode="' + escapeXml(code) + '" sourceLinked="0"/>' : "");
      const seriesTxPr = kids.find((c) => c.localName === "txPr")?.xml;
      const seriesPos = childVal(kids, "dLblPos");
      const points = present.flatMap((k) => {
        if (existing.has(k)) return [];
        const pt = buildPointDLbl(k, shifts?.[k], {
          allInteger,
          code,
          integerCode,
          integers,
          numFmt,
          seriesFmt,
          seriesTxPr,
          seriesPos,
          flags,
        });
        return pt ? [pt] : [];
      });
      return [...points, ...next];
    }),
  );
}

function applyLineStyleVisual(
  kids: TopLevelElement[],
  spec: SeriesVisualSpec,
  rank: (name: string) => number,
): TopLevelElement[] {
  if (!spec.lineStyle || spec.lineStyle === "solid") return kids;
  const spCur = kids.find((k) => k.localName === "spPr")?.xml ?? "<c:spPr/>";
  if (spec.lineStyle === "none") {
    const spNext = transformChildren(spCur, (sk) => upsertXml(sk, "a:ln", "<a:ln><a:noFill/></a:ln>", RANKS.spPr));
    let next = upsertXml(kids, "c:spPr", spNext, rank);
    const fallbackHex = normalizeHex(spec.seriesColor);
    if (fallbackHex) {
      const mk = `<c:marker><c:symbol val="circle"/><c:size val="4"/><c:spPr><a:solidFill><a:srgbClr val="${fallbackHex}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:marker>`;
      next = upsertXml(next, "c:marker", mk, rank);
    }
    return next;
  }
  const dashVal = spec.lineStyle === "dotted" ? "sysDot" : "dash";
  const spNext = transformChildren(spCur, (sk) => {
    const lnCur = sk.find((c) => c.localName === "ln")?.xml ?? "<a:ln/>";
    const lnNext = transformChildren(lnCur, (lk) =>
      upsertXml(lk, "a:prstDash", `<a:prstDash val="${dashVal}"/>`, lnRank),
    );
    return upsertXml(sk, "a:ln", lnNext, RANKS.spPr);
  });
  return upsertXml(kids, "c:spPr", spNext, rank);
}

function applyPointColorsVisual(
  kids: TopLevelElement[],
  pointColors: readonly string[],
  rank: (name: string) => number,
): TopLevelElement[] {
  const next = kids.filter((k) => k.localName !== "dPt");
  const inherited = kids.filter(
    (k) => k.localName === "dPt" && !normalizeHex(pointColors[Number(childVal(directChildren(k.xml), "idx"))]),
  );
  const inv = '<c:invertIfNegative val="0"/>';
  const dPts = pointColors
    .map((c, idx) => {
      const hex = normalizeHex(c);
      if (!hex) return undefined;
      return makeEl(
        "c:dPt",
        `<c:dPt><c:idx val="${idx}"/>${inv}<c:spPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill></c:spPr></c:dPt>`,
      );
    })
    .filter((x): x is TopLevelElement => Boolean(x));
  const dPtRank = rank("dPt");
  dPts.push(...inherited);
  const pos = next.findIndex((k) => rank(k.localName) > dPtRank);
  if (pos < 0) next.push(...dPts);
  else next.splice(pos, 0, ...dPts);
  return next;
}

function patchOneSeriesVisual(serXml: string, spec: SeriesVisualSpec, chartKind: string): string {
  const rank = chartKind === "lineChart" ? RANKS.lineSer : chartKind === "radarChart" ? RANKS.radarSer : RANKS.barSer;
  const allowInvert = chartKind === "barChart" || chartKind === "bar3DChart";
  return transformChildren(serXml, (kids) => {
    let next = chartKind === "lineChart" ? applyLineStyleVisual([...kids], spec, rank) : [...kids];
    if (allowInvert && spec.pointColors?.length) {
      next = applyPointColorsVisual(next, spec.pointColors, rank);
    }
    const labelHex = normalizeHex(spec.labelColor);
    if (labelHex) {
      next = next.map((k) =>
        k.localName === "dLbls" ? makeEl(k.name, patchDLbls(k.xml, undefined, `#${labelHex}`)) : k,
      );
    }
    return next;
  });
}

function readSeriesLineHex(serKids: readonly TopLevelElement[]): string | undefined {
  const sp = serKids.find((k) => k.localName === "spPr")?.xml ?? "<c:spPr/>";
  const line = findChild(sp, "ln")?.xml ?? "<a:ln/>";
  const marker = serKids.find((k) => k.localName === "marker")?.xml ?? "<c:marker/>";
  return (
    readSolidHex(findChild(line, "solidFill")?.xml) ??
    readSolidHex(findChild(sp, "solidFill")?.xml) ??
    readSolidHex(findChild(findChild(marker, "spPr")?.xml ?? "<c:spPr/>", "solidFill")?.xml)
  );
}

function patchLineMarkerFill(existingXml: string | undefined, hex: string | undefined): string {
  return transformChildren(existingXml ?? "<c:marker/>", (kids) => {
    const effective = childVal(kids, "symbol");
    if (effective === "none") return kids.filter((c) => c.localName !== "spPr");
    if (!hex) return kids;
    const fill = `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
    const existing = kids.find((c) => c.localName === "spPr")?.xml;
    const line = existing && findChild(existing, "ln")?.xml;
    const border =
      line && findChild(line, "solidFill")
        ? transformChildren(line, (k) => upsertXml(k, "a:solidFill", fill, lnRank))
        : "<a:ln><a:noFill/></a:ln>";
    const sp = `<c:spPr>${fill}${border}</c:spPr>`;
    return upsertXml(kids, "c:spPr", sp, RANKS.marker);
  });
}

function normalizeLineMarkerSeries(serXml: string): string {
  if (!serXml.includes("<c:marker>") && !hasNoFillLineStroke(serXml)) return serXml;
  return transformChildren(serXml, (sk) => {
    const hex = readSeriesLineHex(sk);
    const cur = sk.find((k) => k.localName === "marker")?.xml;
    return upsertXml(sk, "c:marker", patchLineMarkerFill(cur, hex), RANKS.lineSer);
  });
}

/** Apply optional lineStyle, per-bar `<c:dPt>` pointColors, and series labelColor in written order. */
export function patchSeriesVisualXml(chartXml: string, specs: readonly SeriesVisualSpec[]): string {
  if (!chartXml.includes("<c:lineChart>") && !specs.some((s) => s.lineStyle || s.pointColors?.length || s.labelColor))
    return chartXml;
  let index = 0;
  return chartXml.replace(/<c:plotArea>([\s\S]*?)<\/c:plotArea>/, (paMatch) =>
    transformChildren(paMatch, (paKids) =>
      paKids.map((group) => {
        if (!group.localName.endsWith("Chart")) return group;
        const patchedGroup = transformChildren(group.xml, (gk) =>
          gk.map((node) => {
            if (node.localName !== "ser") return node;
            const spec = specs[index];
            index += 1;
            const line = group.localName === "lineChart";
            if (!line && !spec?.pointColors?.length && !spec?.labelColor) return node;
            const xml = patchOneSeriesVisual(node.xml, spec ?? {}, group.localName);
            return makeEl(node.name, line ? normalizeLineMarkerSeries(xml) : xml);
          }),
        );
        return makeEl(group.name, patchedGroup);
      }),
    ),
  );
}
