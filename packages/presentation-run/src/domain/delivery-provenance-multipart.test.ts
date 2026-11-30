import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createEmptyProject } from "@open-slidestudio/pptd-v2";
import { persistPresentationRunProvider } from "../capabilities.js";
import { buildDeliveryProvenance } from "./delivery-provenance.js";
import { runDomainHand, writeDomainRuntime } from "./domain-hands.js";
import { templateMaterialPartText } from "./material-template-text.js";
import { verifyMaterial } from "./material-pack.js";
import { appendFact, ensureRunLedger, recordMaterialChunk, type DeckComposedFact } from "./run-ledger.js";

type Rec = Record<string, unknown>;
const AT = "2026-01-01T00:00:00.000Z";
const sha256 = (value: string | Buffer): string => crypto.createHash("sha256").update(value).digest("hex");
const SIX_PARTS = ["design", "layouts", "slides", "tables", "charts", "kit"].map((part) => ({ part, chunks: 1 }));
const TEMPLATE_BYTES = Buffer.from("synthetic pptx material");
const TEMPLATE_SHA = sha256(TEMPLATE_BYTES);
const EPOCH = "provenance-epoch";
const COVER_DERIV = { "deck-template": { slides: [{ index: 1, title: "封面" }] } };

function withTmpDir<T>(prefix: string, run: (root: string) => T): T {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function withTmpDirAsync(prefix: string, run: (root: string) => Promise<void>): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    await run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function preparedProject(root: string, title: string, pages: number): void {
  createEmptyProject(root, { title });
  writeDomainRuntime(root, { brief: `制作 ${pages} 页测试：${title}。`, designDirection: "self-directed" });
  persistPresentationRunProvider(root, {
    providerId: "offline",
    modelId: "fixture",
    ready: true,
    modelInputModalities: ["text"],
  });
  ensureRunLedger(root, {
    manifestSha256: "fixture",
    requirementsId: "fixture",
    requirements: [],
    executionPolicy: { currentRenderedLayoutRequired: false, structuralReviewRequired: true },
  });
}

const makeComposeFact = (factId: string, title: string): DeckComposedFact => ({
  type: "deck.composed",
  factId,
  at: AT,
  contextEpochId: EPOCH,
  title,
  deckSha256: sha256(factId),
  pageRevisions: { p1: sha256("p1") },
});

function recChunk(root: string, commandId: string, materialId: string, materialSha256: string, extra: Rec = {}): void {
  const chunkSha256 = sha256(`${materialId}:${JSON.stringify(extra)}`);
  recordMaterialChunk(
    root,
    { commandId, contextEpochId: EPOCH },
    { materialId, materialSha256, chunkIndex: 0, chunkCount: 1, chunkSha256, ...extra },
  );
}

function writeManifest(root: string, materials: Rec[]): void {
  fs.mkdirSync(path.join(root, "_agent", "materials"), { recursive: true });
  fs.writeFileSync(path.join(root, "_agent", "materials", "manifest.json"), JSON.stringify({ version: 1, materials }));
}

const manifestEntry = (
  id: string,
  kind: "deck-template" | "document",
  sha: string,
  parts: Rec[],
  extra: Rec = {},
): Rec => ({
  id,
  name: kind === "document" ? `${id}.docx` : `${id}.pptx`,
  kind,
  summaryZh: "摘要",
  needsVision: false,
  parser: kind === "document" ? "docx-ooxml-v1" : "pptx-ooxml-v2",
  sha256: sha,
  parts,
  ...extra,
});

type PackOpts = {
  id: string;
  name: string;
  kind: "document" | "table" | "deck-template";
  parser: string;
  ext: string;
  parts: Rec[];
  derivative: Rec;
  originalBytes?: Buffer;
  withDesignSource?: boolean;
};

function writeMaterialPack(projectRoot: string, opts: PackOpts): Rec & { sha256: string } {
  const { id, name, kind, parser, ext, parts, derivative } = opts;
  const dir = path.join(projectRoot, "_agent", "materials", id);
  fs.mkdirSync(dir, { recursive: true });
  const orig = opts.originalBytes ?? Buffer.from(`bytes-${id}`);
  const origSha = sha256(orig);
  fs.writeFileSync(path.join(dir, `original${ext}`), orig);
  const derivBytes = Buffer.from(
    JSON.stringify({
      schema: "material-derivative/v1",
      materialId: id,
      kind,
      source: { name, bytes: orig.length, sha256: origSha, extension: ext },
      parser: { id: parser, revision: 2, engine: "test" },
      status: "ok",
      truncated: { applied: false },
      warnings: [],
      summary: { zh: `${name} 摘要` },
      ...derivative,
    }),
    "utf8",
  );
  fs.writeFileSync(path.join(dir, "derivative.json"), derivBytes);
  const designExtra: Record<string, string> = {};
  if (opts.withDesignSource) {
    const designMd = "# Synthetic design\n";
    const designJson = '{"schema":"design-source/v1","layouts":[]}\n';
    fs.writeFileSync(path.join(dir, "design-source.md"), designMd);
    fs.writeFileSync(path.join(dir, "design-source.json"), designJson);
    designExtra.designSourceMdSha256 = sha256(designMd);
    designExtra.designSourceJsonSha256 = sha256(designJson);
  }
  const receipt = {
    version: 1,
    id,
    name,
    kind,
    parser,
    originalSha256: origSha,
    derivativeSha256: sha256(derivBytes),
    ...designExtra,
    originalBytes: orig.length,
    materializedAt: AT,
  };
  fs.writeFileSync(path.join(dir, "receipt.json"), JSON.stringify(receipt));
  return { id, name, kind, summaryZh: `${name} 摘要`, needsVision: false, parser, sha256: origSha, parts };
}

function writeTemplateMaterial(
  projectRoot: string,
  options: { id: string; name: string; parts: Rec[]; derivative: Rec },
): void {
  writeManifest(projectRoot, [
    writeMaterialPack(projectRoot, {
      ...options,
      kind: "deck-template",
      parser: "pptx-ooxml-v2",
      ext: ".pptx",
      originalBytes: TEMPLATE_BYTES,
      withDesignSource: true,
    }),
  ]);
}

describe("multi-part delivery provenance and combo chart axis rendering", () => {
  it("sums per-part chunk counts for multi-part materials instead of reporting 6/1", () => {
    withTmpDir("delivery-provenance-multipart-", (root) => {
      preparedProject(root, "多段模板", 1);
      writeTemplateMaterial(root, { id: "tpl-pptx", name: "底稿.pptx", parts: SIX_PARTS, derivative: COVER_DERIV });
      for (const part of ["design", "layouts", "slides", "tables"]) {
        recChunk(root, "delivery-provenance-multipart", "tpl-pptx", sha256("orig"), { part });
      }
      const composeFact = makeComposeFact("seal-multipart-1", "多段模板");
      const partial = buildDeliveryProvenance(root, composeFact);
      assert.equal(partial.file.materials[0]!.chunksRead, 4);
      assert.equal(partial.file.materials[0]!.chunkCount, 6);

      for (const part of ["charts", "kit"]) {
        recChunk(root, "delivery-provenance-multipart", "tpl-pptx", sha256("orig"), { part });
      }
      const complete = buildDeliveryProvenance(root, composeFact);
      assert.equal(complete.file.materials[0]!.chunksRead, 6);
      assert.equal(complete.file.materials[0]!.chunkCount, 6);
    });
  });

  it("surfaces chart category mismatches in delivery provenance and summary", () => {
    withTmpDir("delivery-provenance-cat-", (root) => {
      preparedProject(root, "类别核对", 1);
      writeTemplateMaterial(root, {
        id: "tpl-pptx",
        name: "底稿.pptx",
        parts: [{ part: "charts", chunks: 1 }],
        derivative: { "deck-template": { slides: [{ index: 1, title: "LCOS" }] } },
      });
      recChunk(root, "delivery-provenance-cat", "tpl-pptx", sha256("orig"), { part: "charts" });
      appendFact(root, {
        type: "page.revision-committed",
        factId: "rev-p1",
        at: "2026-01-01T00:00:00.000Z",
        contextEpochId: EPOCH,
        pageId: "p1",
        revision: 1,
        pageSha256: sha256("p1"),
      });
      appendFact(root, {
        type: "page.material-figures",
        factId: "fig-p1",
        at: "2026-01-01T00:00:00.000Z",
        contextEpochId: EPOCH,
        pageId: "p1",
        revision: 1,
        pagePeriods: [],
        matches: [
          {
            value: "0.35",
            materialId: "tpl-pptx",
            sourcePage: 5,
            sourcePeriods: [],
            chart: { sourceChartId: "chart3", sourceType: "line", outputTypes: ["line"], categoriesMatch: false },
          },
        ],
      });
      const built = buildDeliveryProvenance(root, makeComposeFact("seal-cat-1", "类别核对"));
      assert.equal(built.file.pages[0]!.detected?.chartCategoryMismatch, true);
      assert.match(built.summary, /图表类别不同/);
    });
  });

  it("renders combo chart series type and primary/secondary axis in template charts part text", () => {
    withTmpDir("template-combo-axis-", (root) => {
      const cats = ["2025Q4", "2026Q1"];
      const mkSeries = (name: string, chartType: string, axis: string, values: number[], numFmt: string) => ({
        name,
        chartType,
        axis,
        categories: cats,
        values,
        numFmt,
      });
      const slides = [{ index: 2, title: "经营表现" }];
      const charts = [
        {
          chartId: "chart1",
          slide: 2,
          type: "combination",
          title: "营收与毛利率",
          series: [
            mkSeries("主营营收", "bar", "primary", [18.42, 16.85], "0.00"),
            mkSeries("毛利率", "line", "secondary", [26.8, 25.4], "0.0"),
          ],
        },
      ];
      writeTemplateMaterial(root, {
        id: "combo-pptx",
        name: "组合图.pptx",
        parts: [{ part: "charts", chunks: 1 }],
        derivative: { "deck-template": { slides, templateDetail: { slides, charts } } },
      });
      const text = templateMaterialPartText(verifyMaterial(root, "combo-pptx"), "charts");
      assert.match(text, /系列「主营营收」（柱状图·左轴）/);
      assert.match(text, /系列「毛利率」（折线图·右轴）/);
    });
  });

  it("fails closed on stale pre-revision-2 OOXML charts with empty categories, while passing revision>=2 or populated categories", async () => {
    await withTmpDirAsync("stale-charts-gate-", async (root) => {
      preparedProject(root, "旧版图表门禁", 1);
      const context = { commandId: "stale-charts-gate", contextEpochId: EPOCH };
      const mkChart = (categories: string[]) => ({
        chartId: "c1",
        slide: 1,
        type: "bar",
        series: [{ name: "营收", categories, values: [18.42] }],
      });
      const readCharts = (materialId: string) =>
        runDomainHand("read_material", { materialId, part: "charts", __openSlideStudio: context }, root);
      const writeCase = (id: string, name: string, revision: number | undefined, chart: Rec) =>
        writeTemplateMaterial(root, {
          id,
          name,
          parts: [{ part: "charts", chunks: 1 }],
          derivative: {
            parser: { id: "pptx-ooxml-v2", ...(revision !== undefined ? { revision } : {}), engine: "test" },
            "deck-template": { slides: [{ index: 1, title: "营收" }], templateDetail: { slides: [], charts: [chart] } },
          },
        });

      writeCase("stale-pptx", "旧版底稿.pptx", undefined, mkChart([]));
      const refused = await readCharts("stale-pptx");
      assert.equal(refused.ok, false);
      assert.match(refused.detail, /由旧版本解析，内嵌图表类别缺失；请重新上传该原件以刷新解析结果后再读取 charts/);
      writeCase("fresh-pptx", "新版底稿.pptx", 2, mkChart([]));
      assert.equal((await readCharts("fresh-pptx")).ok, true);
      writeCase("legacy-with-cats", "有类别旧稿.pptx", 1, mkChart(["Q1"]));
      assert.equal((await readCharts("legacy-with-cats")).ok, true);
    });
  });

  it("fixes docx unread-charts miscount, mixed legacy-unnamed 6-part template, and excel row-window + charts breakdown", () => {
    withTmpDir("delivery-provenance-3fixes-", (root) => {
      preparedProject(root, "多段与混合口径", 1);
      const docx = writeMaterialPack(root, {
        id: "doc-with-charts",
        name: "复盘.docx",
        kind: "document",
        parser: "docx-ooxml-v1",
        ext: ".docx",
        parts: [
          { part: "document", blocks: 1 },
          { part: "charts", charts: 1 },
        ],
        derivative: {
          document: {
            blocks: [{ type: "paragraph", text: "正文" }],
            charts: [{ chartId: "c1", type: "bar", series: [{ name: "营收", categories: ["Q1"], values: [10] }] }],
          },
        },
      });
      const tpl = writeMaterialPack(root, {
        id: "tpl-mixed",
        name: "模板.pptx",
        kind: "deck-template",
        parser: "pptx-ooxml-v2",
        ext: ".pptx",
        parts: SIX_PARTS,
        derivative: COVER_DERIV,
      });
      const tableDeriv = {
        table: {
          sheets: [{ name: "Sheet1", rowCount: 500, rows: [] }],
          charts: [{ chartId: "c1", type: "line", series: [] }],
        },
      };
      const xlsxPack = (id: string, name: string, rows: number) =>
        writeMaterialPack(root, {
          id,
          name,
          kind: "table",
          parser: "xlsx-ooxml-v1",
          ext: ".xlsx",
          parts: [
            { part: "sheet:Sheet1", rows },
            { part: "charts", charts: 1 },
          ],
          derivative: tableDeriv,
        });
      const xlsxMixed = xlsxPack("xlsx-mixed", "台账.xlsx", 500);
      const xlsxCharts = xlsxPack("xlsx-charts-only", "图表.xlsx", 10);
      const csvRows = writeMaterialPack(root, {
        id: "csv-rows-only",
        name: "明细.csv",
        kind: "table",
        parser: "csv-v1",
        ext: ".csv",
        parts: [{ part: "rows", rows: 20 }],
        derivative: { table: { rowCount: 20 } },
      });
      writeManifest(root, [docx, tpl, xlsxMixed, xlsxCharts, csvRows]);

      recChunk(root, "3fixes", "doc-with-charts", docx.sha256, { part: "document" });
      recChunk(root, "3fixes", "tpl-mixed", tpl.sha256);
      for (const part of ["layouts", "slides", "tables"]) recChunk(root, "3fixes", "tpl-mixed", tpl.sha256, { part });
      recChunk(root, "3fixes", "xlsx-mixed", xlsxMixed.sha256, {
        part: "sheet:Sheet1",
        rowStart: 1,
        rowEnd: 200,
        rowTotal: 500,
      });
      recChunk(root, "3fixes", "xlsx-mixed", xlsxMixed.sha256, {
        part: "sheet:Sheet1",
        rowStart: 201,
        rowEnd: 400,
        rowTotal: 500,
      });
      recChunk(root, "3fixes", "xlsx-mixed", xlsxMixed.sha256, { part: "charts" });
      recChunk(root, "3fixes", "xlsx-charts-only", xlsxCharts.sha256, { part: "charts" });
      recChunk(root, "3fixes", "csv-rows-only", csvRows.sha256, {
        part: "rows",
        rowStart: 1,
        rowEnd: 20,
        rowTotal: 20,
      });

      const byId = new Map(
        buildDeliveryProvenance(root, makeComposeFact("seal-3fixes", "多段与混合口径")).file.materials.map((item) => [
          item.id,
          item,
        ]),
      );
      assert.equal(byId.get("doc-with-charts")!.chunksRead, 1);
      assert.equal(byId.get("doc-with-charts")!.chunkCount, 2);
      assert.equal(byId.get("tpl-mixed")!.chunksRead, 4);
      assert.equal(byId.get("tpl-mixed")!.chunkCount, 6);
      assert.equal(byId.get("xlsx-mixed")!.chunksRead, 3);
      assert.equal(byId.get("xlsx-mixed")!.rowWindowsRead, 2);
      assert.equal(byId.get("xlsx-mixed")!.chartChunksRead, 1);
      assert.equal(byId.get("xlsx-charts-only")!.chunksRead, 1);
      assert.equal(byId.get("xlsx-charts-only")!.rowWindowsRead, 0);
      assert.equal(byId.get("xlsx-charts-only")!.chartChunksRead, 1);
      assert.equal("rowWindowsRead" in byId.get("csv-rows-only")!, false);
      assert.equal("chartChunksRead" in byId.get("csv-rows-only")!, false);
    });
  });

  it("preserves historical read provenance across same-SHA material replacement without cross-attaching active IDs", () => {
    withTmpDir("delivery-provenance-replace-", (root) => {
      preparedProject(root, "同SHA替换溯源", 1);
      writeTemplateMaterial(root, { id: "id_old", name: "底稿.pptx", parts: SIX_PARTS, derivative: COVER_DERIV });
      for (const part of ["design", "layouts", "slides", "tables", "charts", "kit"]) {
        recChunk(root, "replace", "id_old", TEMPLATE_SHA, { part, chunkSha256: sha256(`old:${part}`) });
      }
      writeTemplateMaterial(root, { id: "id_new", name: "底稿.pptx", parts: SIX_PARTS, derivative: COVER_DERIV });
      recChunk(root, "replace", "id_new", TEMPLATE_SHA, { part: "charts", chunkSha256: sha256("new:charts") });

      const composeFact = makeComposeFact("seal-replace-1", "同SHA替换溯源");
      const built = buildDeliveryProvenance(root, composeFact);
      assert.equal(built.file.materials.length, 1);
      assert.equal(built.file.materials[0]!.id, "id_new");
      assert.equal(built.file.materials[0]!.chunksRead, 6);
      assert.equal(built.file.materials[0]!.chunkCount, 6);

      const activeSha = sha256("active-pair-bytes");
      writeManifest(root, [
        manifestEntry("active-a", "deck-template", activeSha, SIX_PARTS),
        manifestEntry("active-b", "deck-template", activeSha, SIX_PARTS),
      ]);
      recChunk(root, "replace", "active-a", activeSha, { part: "charts" });
      const byId = new Map(buildDeliveryProvenance(root, composeFact).file.materials.map((item) => [item.id, item]));
      assert.equal(byId.get("active-a")!.chunksRead, 1);
      assert.equal(byId.get("active-b")!.chunksRead, 0);
    });
  });

  it("attributes superseded reads by explicit lineage and refuses ambiguous multi-active SHA fallback", () => {
    const docParts = [{ part: "document", chunks: 7 }];
    const mapById = (root: string, factId: string) =>
      new Map(
        buildDeliveryProvenance(root, makeComposeFact(factId, "多活跃同SHA")).file.materials.map((m) => [m.id, m]),
      );

    // 1. two-active-plus-inactive-history: explicit supersededIds assigns 6/6 to fresh only, leaving active-doc unread.
    withTmpDir("delivery-provenance-two-active-", (root) => {
      preparedProject(root, "显式血缘", 1);
      for (const part of ["design", "layouts", "slides", "tables", "charts", "kit"]) {
        recChunk(root, "two-active", "old", TEMPLATE_SHA, { part, chunkSha256: sha256(`old:${part}`) });
      }
      writeManifest(root, [
        manifestEntry("fresh", "deck-template", TEMPLATE_SHA, SIX_PARTS, { supersededIds: ["old"] }),
        manifestEntry("active-doc", "document", TEMPLATE_SHA, docParts),
      ]);
      const byId = mapById(root, "seal-two-active");
      assert.equal(byId.get("fresh")!.chunksRead, 6);
      assert.equal(byId.get("fresh")!.chunkCount, 6);
      assert.equal(byId.get("active-doc")!.chunksRead, 0);
      assert.equal(byId.get("active-doc")!.chunkCount, null);
      assert.deepEqual(byId.get("active-doc")!.use, []);
    });

    // 2. legacy-two-active-plus-inactive-history: without supersededIds, two active same-SHA entries never forge 6/6.
    withTmpDir("delivery-provenance-legacy-two-active-", (root) => {
      preparedProject(root, "旧版双活跃", 1);
      for (const part of ["design", "layouts", "slides", "tables", "charts", "kit"]) {
        recChunk(root, "legacy-two", "old", TEMPLATE_SHA, { part, chunkSha256: sha256(`legacy:${part}`) });
      }
      writeManifest(root, [
        manifestEntry("legacy-fresh", "deck-template", TEMPLATE_SHA, SIX_PARTS),
        manifestEntry("legacy-active", "document", TEMPLATE_SHA, docParts),
      ]);
      const unread = mapById(root, "seal-legacy-two-1");
      assert.equal(unread.get("legacy-fresh")!.chunksRead, 0);
      assert.equal(unread.get("legacy-active")!.chunksRead, 0);
      assert.equal(unread.get("legacy-active")!.chunkCount, null);
      recChunk(root, "legacy-two", "legacy-fresh", TEMPLATE_SHA, { part: "charts" });
      const partial = mapById(root, "seal-legacy-two-2");
      assert.equal(partial.get("legacy-fresh")!.chunksRead, 1);
      assert.equal(partial.get("legacy-active")!.chunksRead, 0);
    });

    // 3. Multi-generation replacement chain old-1 -> old-2 -> fresh preserves all historical reads without leaking to active-doc.
    withTmpDir("delivery-provenance-multigen-", (root) => {
      preparedProject(root, "多代替换链", 1);
      for (const part of ["design", "layouts"]) recChunk(root, "multigen", "old-1", TEMPLATE_SHA, { part });
      for (const part of ["slides", "tables"]) recChunk(root, "multigen", "old-2", TEMPLATE_SHA, { part });
      for (const part of ["charts", "kit"]) recChunk(root, "multigen", "fresh", TEMPLATE_SHA, { part });
      writeManifest(root, [
        manifestEntry("fresh", "deck-template", TEMPLATE_SHA, SIX_PARTS, { supersededIds: ["old-1", "old-2"] }),
        manifestEntry("active-doc", "document", TEMPLATE_SHA, docParts),
      ]);
      const byId = mapById(root, "seal-multigen");
      assert.equal(byId.get("fresh")!.chunksRead, 6);
      assert.equal(byId.get("fresh")!.chunkCount, 6);
      assert.equal(byId.get("active-doc")!.chunksRead, 0);
      assert.equal(byId.get("active-doc")!.chunkCount, null);
    });
  });

  it("deduplicates named default part and legacy unnamed chunk fact into 1/6", () => {
    withTmpDir("delivery-provenance-dedup-", (root) => {
      preparedProject(root, "默认段去重", 1);
      writeTemplateMaterial(root, { id: "tpl-dedup", name: "底稿.pptx", parts: SIX_PARTS, derivative: COVER_DERIV });
      const sharedChunkSha = sha256("design-chunk-0");
      recChunk(root, "dedup", "tpl-dedup", TEMPLATE_SHA, { part: "design", chunkSha256: sharedChunkSha });
      recChunk(root, "dedup", "tpl-dedup", TEMPLATE_SHA, { chunkSha256: sharedChunkSha });
      const built = buildDeliveryProvenance(root, makeComposeFact("seal-dedup-1", "默认段去重"));
      assert.equal(built.file.materials[0]!.chunksRead, 1);
      assert.equal(built.file.materials[0]!.chunkCount, 6);
    });
  });
});
