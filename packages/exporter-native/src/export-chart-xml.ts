/**
 * Chart XML post-passes for the native exporter. pptxgenjs writes the chart parts; these
 * functions correct what it cannot express (series formats, legend layout, label positions,
 * pie separators, horizontal bar crossing), then pair each part with its ChartPatch.
 */
import type JSZip from "jszip";
import type { LegendPosition, Rect } from "@open-slidestudio/pptd-v2";
import type { PointLabelShift } from "./chart-map.js";
import {
  patchChartSeriesValues,
  patchMultiLevelCategories,
  type CategoryWorksheet,
  type WorksheetSeries,
} from "./export-chart-categories.js";
import { patchRadarSeries, patchSeriesGradients, type ChartSeriesFill } from "./export-chart-kinds.js";
import { inheritRadarLabels, patchAxisTitles, patchRadarChartXml } from "./export-ooxml-chart-extras.js";
import { patchPointLabels, patchSeriesVisualXml, type SeriesVisualSpec } from "./export-ooxml-chart-series.js";
import {
  patchDLbls,
  RANKS,
  stripIllegalInvertIfNegative,
  transformChildren,
  upsertXml,
} from "./export-ooxml-style-xml.js";
import { escapeXml } from "./export-ooxml-xml.js";
import { patchChartFonts } from "./export-slide-xml.js";

export type ChartPatch = {
  slideIndex: number;
  elementId: string;
  /** Per-series Excel format codes, in declared series order. */
  seriesFormatCodes: string[];
  /** Series names written into the chart, used to pair a part back here. */
  seriesNames: string[];
  categoryWorksheet?: CategoryWorksheet;
  /** Written-order series values and missing flags for workbook/numCache fidelity. */
  seriesValues?: WorksheetSeries[];
  /**
   * Combo charts only: the declared series index of each `c:ser` in part
   * document order. pptxgenjs numbers idx/order by written position after
   * grouping the declaration by type, which renumbers a bar, line, bar model;
   * these values restore the model's identity and order.
   */
  seriesIndexes?: number[];
  legend?: { position: LegendPosition; layout?: Rect };
  /** ManualLayout fractions of the chart element for the plot area. */
  plotLayout?: { x: number; y: number; w: number; h: number };
  barHorizontal?: boolean;
  columnStaggers?: PointLabelShift[][];
  pie?: boolean;
  gapWidth?: number;
  radar?: boolean;
  radarScale?: { min: number; max: number };
  /** `false` when the element hides its data labels: every label show flag is cleared in the XML. */
  labels?: boolean;
  /** Gradient series fills, written as `a:gradFill` in each series' `c:spPr`. */
  seriesFills?: ChartSeriesFill[];
  /** Bundled CJK faces need matching ea/cs typefaces for CJK labels. */
  fontFace: string;
  /** Optional tick mark style (e.g. "none"). */
  tickMarks?: "none" | "out" | "in" | "cross";
  /** Hide catAx/valAx spine lines when false without removing major gridlines. */
  axisLineVisible?: boolean;
  /** Per-series visual extensions in written order (lineStyle, pointColors, labelColor). */
  seriesVisuals?: SeriesVisualSpec[];
};

/**
 * pptxgenjs writes one chart-level `dataLabelFormatCode` under each series'
 * `dLbls`. Per-series precision differs (0.091 vs 8.641 in the same chart), so
 * rewrite each `<c:ser>`'s `dLbls/numFmt` with the series' own format code.
 */
function patchSeriesFormatCodes(xml: string, formatCodes: string[]): string {
  let index = 0;
  return xml.replace(/<c:ser>([\s\S]*?)<\/c:ser>/g, (match, body: string) => {
    const code = formatCodes[index];
    index += 1;
    if (!code) return match;
    const replaced = body.replace(/<c:dLbls>([\s\S]*?)<\/c:dLbls>/, (_block, inner: string) => {
      const nf = `<c:numFmt formatCode="${escapeXml(code)}" sourceLinked="0"/>`;
      if (/<c:numFmt\b[^>]*\/>/.test(inner)) {
        return `<c:dLbls>${inner.replace(/<c:numFmt\b[^>]*\/>/, () => nf)}</c:dLbls>`;
      }
      const inserted = inner.replace(
        /^((?:\s*<c:dLbl>[\s\S]*?<\/c:dLbl>)*(?:\s*<c:delete\b[^/]*\/>)?)/,
        (prefix) => prefix + nf,
      );
      return `<c:dLbls>${inserted}</c:dLbls>`;
    });
    return `<c:ser>${replaced}</c:ser>`;
  });
}

function patchSeriesIndexes(xml: string, indexes: number[]): string {
  let position = 0;
  return xml.replace(/<c:ser>([\s\S]*?)<\/c:ser>/g, (match, body: string) => {
    const index = indexes[position];
    position += 1;
    if (index === undefined) return match;
    const replaced = body
      .replace(/<c:idx val="\d+"\/>/, `<c:idx val="${index}"/>`)
      .replace(/<c:order val="\d+"\/>/, `<c:order val="${index}"/>`);
    return `<c:ser>${replaced}</c:ser>`;
  });
}

function patchLegendLayout(xml: string, patch: ChartPatch): string {
  if (!patch.legend?.layout) return xml;
  const { x, y, w, h } = patch.legend.layout;
  const manual =
    `<c:layout><c:manualLayout>` +
    `<c:layoutTarget val="outer"/>` +
    `<c:xMode val="edge"/><c:yMode val="edge"/>` +
    `<c:x val="${x.toFixed(6)}"/><c:y val="${y.toFixed(6)}"/>` +
    `<c:w val="${w.toFixed(6)}"/><c:h val="${h.toFixed(6)}"/>` +
    `</c:manualLayout></c:layout>`;
  // CT_Legend: legendPos → legendEntry → layout → overlay → txPr …
  return xml.replace(/<c:legend>([\s\S]*?)<\/c:legend>/, (_match, inner: string) => {
    const withLayout = inner.includes("<c:layout>")
      ? inner
      : inner.replace(/(<c:legendPos val="[a-z]+"\/>)/, `$1${manual}`);
    const body =
      patch.legend?.position === "topRight" && (patch.radar || Boolean(patch.plotLayout))
        ? withLayout.replace(/<c:overlay val="0"\/>/, '<c:overlay val="1"/>')
        : withLayout;
    return `<c:legend>${body}</c:legend>`;
  });
}

function patchPieSeparator(xml: string): string {
  return xml.replace(
    /(<c:showBubbleSize val="[01]"\/>)(?=\s*<c:showLeaderLines|\s*<\/c:dLbl>)/g,
    `$1<c:separator> </c:separator>`,
  );
}

function patchHiddenLabels(xml: string): string {
  return xml.replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/g, (block) =>
    block.replace(
      /<c:(showLegendKey|showVal|showCatName|showSerName|showPercent|showBubbleSize) val="1"\/>/g,
      '<c:$1 val="0"/>',
    ),
  );
}

function patchHorizontalBarCrossing(xml: string): string {
  return xml.replace(/<c:valAx>([\s\S]*?)<\/c:valAx>/g, (match) => {
    const withCrosses = match.includes("<c:crosses")
      ? match.replace(/<c:crosses val="[^"]*"\/>/, '<c:crosses val="max"/>')
      : match.replace(/(<c:axId[^/]*\/>)/, `$1<c:crosses val="max"/>`);
    return withCrosses.replace(/<c:tickLblPos val="[^"]*"\/>/, '<c:tickLblPos val="nextTo"/>');
  });
}

function patchDataLabelPositions(xml: string): string {
  const setPos = (block: string, pos?: string) =>
    block.replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/g, (labels) =>
      transformChildren(labels, (kids) =>
        pos
          ? upsertXml(kids, "c:dLblPos", '<c:dLblPos val="' + pos + '"/>', RANKS.dLbls)
          : kids.filter((k) => k.localName !== "dLblPos"),
      ),
    );
  return xml
    .replace(/<c:barChart>[\s\S]*?<\/c:barChart>/g, (block) =>
      /<c:grouping val="clustered"\/>/.test(block) ? setPos(block, "outEnd") : block,
    )
    .replace(/<c:lineChart>[\s\S]*?<\/c:lineChart>/g, (block) => setPos(block, "t"))
    .replace(/<c:areaChart>[\s\S]*?<\/c:areaChart>/g, (block) => setPos(block));
}

const AXIS_ID = /<c:axId\s+val="(\d+)"\s*\/>/g;
const PLOT_GROUP = /<c:(\w+Chart)>[\s\S]*?<\/c:\1>/g;
const TWO_AXIS_PLOTS = new Set(["barChart", "lineChart", "areaChart", "radarChart"]);

function declaredChartAxes(plotArea: string) {
  const axes = new Map<string, { kind: string; crosses?: string }>();
  for (const [, kind, body] of plotArea.matchAll(/<c:(catAx|valAx|dateAx|serAx)>([\s\S]*?)<\/c:\1>/g)) {
    const id = body?.match(/<c:axId\s+val="(\d+)"\s*\/>/)?.[1];
    if (id && kind) {
      axes.set(id, { kind, crosses: body?.match(/<c:crossAx\s+val="(\d+)"\s*\/>/)?.[1] });
    }
  }
  return axes;
}

function patchPlotAxes(xml: string): string {
  // pptxgenjs also uses its category-axis writer for scatter X. CT_ValAx forbids these children.
  xml = xml.replace(/<c:valAx>[\s\S]*?<\/c:valAx>/g, (axis) =>
    axis.replace(/<c:(?:auto|lblAlgn|noMultiLvlLbl|tickLblSkip)\b[^>]*\/>/g, ""),
  );
  return xml.replace(/<c:plotArea>[\s\S]*?<\/c:plotArea>/g, (plotArea) => {
    const axes = declaredChartAxes(plotArea);
    return plotArea.replace(PLOT_GROUP, (group, kind: string) => {
      if (!TWO_AXIS_PLOTS.has(kind)) return group;
      const ids = Array.from(group.matchAll(AXIS_ID), (match) => match[1]);
      const categoryId = ids.find((id) => {
        const axis = id && axes.get(id);
        return axis && (axis.kind === "catAx" || axis.kind === "dateAx");
      });
      const valueId = categoryId ? axes.get(categoryId)?.crosses : undefined;
      if (!valueId || axes.get(valueId)?.kind !== "valAx" || !ids.includes(valueId)) return group;
      const pair = new Set([categoryId, valueId]);
      return group.replace(AXIS_ID, (entry, id: string) => (pair.delete(id) ? entry : ""));
    });
  });
}

export function assertPlotAxes(xml: string, part: string): void {
  for (const [plotArea] of xml.matchAll(/<c:plotArea>[\s\S]*?<\/c:plotArea>/g)) {
    const axes = declaredChartAxes(plotArea);
    for (const [group, kind] of plotArea.matchAll(PLOT_GROUP)) {
      const ids = Array.from(group.matchAll(AXIS_ID), (match) => match[1]!);
      const missing = ids.find((id) => !axes.has(id));
      if (missing) {
        throw new Error(`native exporter: ${part} ${kind} references undeclared axis ${missing}`);
      }
      if (!kind || !TWO_AXIS_PLOTS.has(kind)) continue;
      const categoryId = ids.find((id) => ["catAx", "dateAx"].includes(axes.get(id)?.kind ?? ""));
      const valueId = ids.find((id) => axes.get(id)?.kind === "valAx");
      if (ids.length !== 2 || !categoryId || !valueId || axes.get(categoryId)?.crosses !== valueId) {
        throw new Error(`native exporter: ${part} ${kind} requires a paired category and value axis`);
      }
    }
  }
}

function patchAxisChrome(
  xml: string,
  tickMarks: ChartPatch["tickMarks"],
  axisLineVisible: ChartPatch["axisLineVisible"],
): string {
  if (!tickMarks && axisLineVisible !== false) return xml;
  return xml.replace(/<c:(catAx|valAx|dateAx|serAx)>([\s\S]*?)<\/c:\1>/g, (_match, tag: string, body: string) => {
    let next = body;
    if (tickMarks) {
      next = next.replace(/<c:majorTickMark val="[^"]*"\/>/g, `<c:majorTickMark val="${tickMarks}"/>`);
    }
    if (axisLineVisible === false) {
      next = next.replace(
        /(<c:tickLblPos val="[^"]*"\/>\s*)<c:spPr>[\s\S]*?<\/c:spPr>/,
        "$1<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>",
      );
    }
    return `<c:${tag}>${next}</c:${tag}>`;
  });
}

function patchChartSchemaOrder(xml: string): string {
  const fixedLine = xml.replace(/<c:lineChart>([\s\S]*?)<\/c:lineChart>/g, (_m, body: string) => {
    let next = /^\s*<c:grouping\b/.test(body) ? body : `<c:grouping val="standard"/>${body}`;
    next = next.replace(/<c:ser>([\s\S]*?)<\/c:ser>/g, (_sm, ser: string) => {
      const cleaned = ser
        .replace(/\s*<c:invertIfNegative val="[^"]*"\/>/g, "")
        .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)(\s*<c:marker>[\s\S]*?<\/c:marker>)/, "$2$1")
        .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)((?:\s*<c:dPt>[\s\S]*?<\/c:dPt>)+)/, "$2$1");
      return `<c:ser>${cleaned}</c:ser>`;
    });
    return `<c:lineChart>${next}</c:lineChart>`;
  });
  const fixedBar = fixedLine.replace(/<c:barChart>([\s\S]*?)<\/c:barChart>/g, (_m, body: string) => {
    const next = body.replace(/<c:ser>([\s\S]*?)<\/c:ser>/g, (_sm, ser: string) => {
      const reordered = ser.replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)((?:\s*<c:dPt>[\s\S]*?<\/c:dPt>)+)/, "$2$1");
      return `<c:ser>${reordered}</c:ser>`;
    });
    return `<c:barChart>${next}</c:barChart>`;
  });
  const fixedArea = fixedBar.replace(/<c:areaChart>(?!\s*<c:grouping\b)/g, '<c:areaChart><c:grouping val="standard"/>');
  return stripIllegalInvertIfNegative(fixedArea);
}

function patchGapWidth(xml: string, gapWidth: number): string {
  // pptxgenjs treats zero as missing and drops the chart default in some combo groups.
  return xml.replace(/<c:barChart>[\s\S]*?<\/c:barChart>/g, (block) =>
    transformChildren(block, (kids) =>
      upsertXml(kids, "c:gapWidth", '<c:gapWidth val="' + Math.round(gapWidth) + '"/>', RANKS.barChart),
    ),
  );
}

function applyPreCategoryPatches(preview: string, patch: ChartPatch): string {
  let xml = patchChartFonts(preview);
  if (patch.radar) xml = xml.replace(/<c:radarChart>[\s\S]*?<\/c:radarChart>/g, inheritRadarLabels);
  xml = patchSeriesFormatCodes(xml, patch.seriesFormatCodes);
  if (patch.seriesIndexes) xml = patchSeriesIndexes(xml, patch.seriesIndexes);
  xml = patchSeriesGradients(xml, patch.seriesFills ?? []);
  if (patch.seriesVisuals?.length) xml = patchSeriesVisualXml(xml, patch.seriesVisuals);
  xml = patchLegendLayout(xml, patch);
  xml = patchDataLabelPositions(xml);
  if (patch.pie) xml = patchPieSeparator(xml);
  if (patch.gapWidth !== undefined) xml = patchGapWidth(xml, patch.gapWidth);
  if (patch.labels === false) xml = patchHiddenLabels(xml);
  if (patch.radar) xml = patchRadarSeries(xml);
  if (patch.barHorizontal) xml = patchHorizontalBarCrossing(xml);
  xml = patchAxisChrome(xml, patch.tickMarks, patch.axisLineVisible);
  if (xml.includes("<c:title>")) {
    xml = xml.replace(/<c:(catAx|valAx)>[\s\S]*?<\/c:\1>/g, (axis) =>
      axis.includes("<c:title>") ? transformChildren(axis, (kids) => patchAxisTitles(kids)) : axis,
    );
  }
  return patchChartSchemaOrder(xml);
}

async function applyChartPatch(zip: JSZip, rel: string, preview: string, patch: ChartPatch): Promise<void> {
  let xml = applyPreCategoryPatches(preview, patch);
  if (patch.categoryWorksheet) {
    xml = await patchMultiLevelCategories(zip, rel, xml, patch.categoryWorksheet);
  } else if (patch.seriesValues?.length) {
    xml = await patchChartSeriesValues(zip, rel, xml, patch.seriesValues);
  }
  if (patch.radar) {
    xml = xml.replace(/<c:radarChart>[\s\S]*?<\/c:radarChart>/g, (block) =>
      patchRadarChartXml(block, patch.radarScale),
    );
  }
  // patchSeriesIndexes already restored the declared series identity across combo groups.
  xml = xml.replace(/<c:ser>[\s\S]*?<\/c:ser>/g, (ser) => {
    const index = Number(ser.match(/<c:idx val="(\d+)"\/>/)?.[1]);
    return patchPointLabels(ser, patch.columnStaggers?.[index]);
  });
  xml = xml.replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/g, (block) => patchDLbls(block, undefined, undefined));
  xml = patchPlotAxes(xml);
  assertPlotAxes(xml, rel);
  zip.file(rel, xml);
}

/** Apply every chart patch to `ppt/charts/chart*.xml`, in slide order. */
export async function patchChartXml(zip: JSZip, charts: ChartPatch[]): Promise<void> {
  if (!charts.length) return;
  const partNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/chart(\d+)\.xml/)?.[1]) - Number(b.match(/chart(\d+)\.xml/)?.[1]));
  if (partNames.length < charts.length) {
    throw new Error(`native exporter: expected at least ${charts.length} chart parts, found ${partNames.length}`);
  }
  // Use part order when one chart produces one part; only split charts need a name-based fallback.
  const pending = charts.map((patch) => ({ patch, matched: false }));
  for (const [index, rel] of partNames.entries()) {
    const file = zip.file(rel);
    if (!file) throw new Error(`native exporter: missing chart part ${rel}`);
    const preview = await file.async("string");
    const owner =
      partNames.length === charts.length
        ? pending[index]
        : (pending.find(
            (entry) => !entry.matched && entry.patch.seriesNames.some((name) => preview.includes(escapeXml(name))),
          ) ?? pending.find((entry) => entry.matched));
    const patch = owner?.patch ?? charts[Math.min(index, charts.length - 1)]!;
    if (owner && !owner.matched) owner.matched = true;
    await applyChartPatch(zip, rel, preview, patch);
  }
}
