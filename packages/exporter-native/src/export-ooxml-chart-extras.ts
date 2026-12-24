/**
 * Chart OOXML post-passes shared across plain exports: axis title cleanup/multiline
 * splitting and radar point-label layout overrides.
 */
import { planRadarLabelOffsets } from "@open-slidestudio/pptd-v2";
import { readChartValues } from "./export-ooxml-chart-series.js";
import type { TopLevelElement } from "./export-ooxml-xml.js";
import {
  RANKS,
  childVal,
  directChildren,
  findChild,
  isTrueVal,
  makeEl,
  patchRPr,
  transformChildren,
  upsertXml,
} from "./export-ooxml-style-xml.js";

function patchTitleParagraph(pXml: string, fontPt: number): string {
  return transformChildren(pXml, (pk) =>
    pk.map((node) => {
      if (node.localName === "pPr") {
        const updated = transformChildren(node.xml, (ppr) =>
          ppr.map((d) => (d.localName === "defRPr" ? makeEl(d.name, patchRPr(d.xml, fontPt)) : d)),
        );
        return makeEl(node.name, updated);
      }
      if (node.localName === "r" || node.localName === "fld") {
        const run = transformChildren(node.xml, (rk) =>
          rk.map((r) => (r.localName === "rPr" ? makeEl(r.name, patchRPr(r.xml, fontPt)) : r)),
        );
        return makeEl(node.name, run);
      }
      return node;
    }),
  );
}

function patchExistingTitleXml(titleXml: string, fontPt: number): string {
  return transformChildren(titleXml, (kids) =>
    kids.map((k) => {
      if (k.localName !== "tx") return k;
      const tx = transformChildren(k.xml, (tk) =>
        tk.map((rich) => {
          if (rich.localName !== "rich") return rich;
          const body = transformChildren(rich.xml, (rk) =>
            rk.flatMap((p) => {
              if (p.localName !== "p") return [p];
              const xml = patchTitleParagraph(p.xml, fontPt);
              // pptxgenjs emits axis titles as a single rich run with literal newlines.
              const text = xml.match(/^([\s\S]*?<a:t>)([^<]*)(<\/a:t>[\s\S]*)$/);
              if (!text || !text[2]!.includes("\n") || text[3]!.includes("<a:t>")) {
                return [makeEl(p.name, xml)];
              }
              return text[2]!.split(/\r?\n/).map((line) => makeEl(p.name, text[1] + line + text[3]));
            }),
          );
          return makeEl(rich.name, body);
        }),
      );
      return makeEl(k.name, tx);
    }),
  );
}

/** WPS paints titles even on deleted secondary axes; strip them and split multiline titles. */
export function patchAxisTitles(kids: TopLevelElement[]): TopLevelElement[] {
  const deleted = isTrueVal(childVal(kids, "delete"));
  return kids.flatMap((child) => {
    if (child.localName !== "title") return [child];
    if (deleted) return [];
    return [makeEl(child.name, patchExistingTitleXml(child.xml, 8))];
  });
}

function radarLabels(
  xml: string,
  offsets: ReturnType<typeof planRadarLabelOffsets>[number] | undefined,
  inherited: boolean,
): string {
  if (!offsets) return xml;
  return transformChildren(xml, (kids) => {
    const show = childVal(kids, "showVal");
    if (
      (show === undefined ? !inherited : !isTrueVal(show)) ||
      isTrueVal(childVal(kids, "delete")) ||
      kids.some((k) => k.localName === "dLbl")
    ) {
      return kids;
    }
    // Copy series number format and text properties so WPS never falls back to General or default font on radar overrides.
    const seriesFmt = kids.find((c) => c.localName === "numFmt")?.xml ?? "";
    const shape = kids.find((c) => c.localName === "spPr")?.xml ?? "<c:spPr/>";
    const text = kids.find((c) => c.localName === "txPr")?.xml ?? "";
    const labels = offsets.flatMap((offset, k) => {
      if (!offset) return [];
      const xy = '<c:x val="' + Number(offset.dx.toFixed(6)) + '"/><c:y val="' + Number(offset.dy.toFixed(6)) + '"/>';
      const layout = "<c:layout><c:manualLayout>" + xy + "</c:manualLayout></c:layout>";
      return [
        makeEl(
          "c:dLbl",
          `<c:dLbl><c:idx val="${k}"/>${layout}${seriesFmt}${shape}${text}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbl>`,
        ),
      ];
    });
    return [...labels, ...kids];
  });
}

/** pptxgenjs emits only chart-level defaults for radar. Materialize them before applying series overrides. */
export function inheritRadarLabels(xml: string): string {
  return transformChildren(xml, (kids) => {
    const labels = kids.find((k) => k.localName === "dLbls");
    if (!labels) return kids;
    return kids.map((k) =>
      k.localName !== "ser"
        ? k
        : makeEl(
            k.name,
            transformChildren(k.xml, (series) =>
              series.some((node) => node.localName === "dLbls")
                ? series
                : upsertXml(series, "c:dLbls", labels.xml, RANKS.radarSer),
            ),
          ),
    );
  });
}

/** Apply isotropic radar point-label layout overrides so adjacent vertices stay readable. */
export function patchRadarChartXml(xml: string, scale?: { min: number; max: number }): string {
  return transformChildren(xml, (kids) => {
    const series = kids.filter((k) => k.localName === "ser").map(readChartValues);
    const defaults = kids.find((k) => k.localName === "dLbls")?.xml;
    const inherited = !!defaults && isTrueVal(childVal(directChildren(defaults), "showVal"));
    const offsets =
      series.length > 0 && !(defaults && findChild(defaults, "dLbl")) ? planRadarLabelOffsets({ series, scale }) : [];
    let index = 0;
    return kids.map((c) => {
      if (c.localName !== "ser") return c;
      const row = offsets[index++];
      const ser = transformChildren(c.xml, (sk) => {
        const existing = sk.find((k) => k.localName === "dLbls")?.xml;
        const labels = existing ?? (row && inherited ? defaults : undefined);
        return labels ? upsertXml(sk, "c:dLbls", radarLabels(labels, row, inherited), RANKS.radarSer) : sk;
      });
      return makeEl(c.name, ser);
    });
  });
}
