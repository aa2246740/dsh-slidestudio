import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pageCountRequirementFromBrief, savePageRaster } from "@open-slidestudio/presentation-run";
import { renderFixturePage } from "@open-slidestudio/presentation-run/testkit";
import { readProjectLease } from "@open-slidestudio/slides-tools";
import { parseCliArgs } from "./config.js";
import { records } from "./macro-delivery.js";
import { createSlidesMcpServer, type SlidesMcpConfig } from "./server.js";
import { INIT_PARAMS, pngBytes, SessionClient, tempDir, toolData } from "./testkit.js";

process.env.SLIDESTUDIO_PLAYWRIGHT_RUNTIME = "/nonexistent/slides-mcp-test/runtime.mjs";

const EXPECTED_TOOLS = [
  "slides_start",
  "slides_import",
  "slides_themes",
  "slides_plan",
  "slides_page",
  "slides_preview",
  "slides_export",
];

function fixture(t: TestContext, options: Partial<SlidesMcpConfig> = {}) {
  const dataRoot = options.dataRoot ?? tempDir("macro");
  const server = createSlidesMcpServer({
    dataRoot,
    mode: "macro",
    editorBaseUrl: "http://127.0.0.1:9",
    sidecarOptions: { checkHealth: async () => true },
    ...options,
  });
  t.after(async () => {
    await server.closeAll();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  const c = new SessionClient(server.createSession());
  async function ok(name: string, args: Record<string, unknown> = {}) {
    const result = await c.call(name, args);
    const data = toolData(result);
    assert.equal(result.isError, undefined, `${name}: ${JSON.stringify(data)}`);
    assert.notEqual(data.ok, false, `${name}: ${JSON.stringify(data)}`);
    assert.notEqual(data.outcome, "rejected", `${name}: ${JSON.stringify(data)}`);
    return data;
  }
  return { c, ok, dataRoot };
}

test("slides_start refuses a configured editor whose health check fails before creating a project", async (t) => {
  const { c } = fixture(t, {
    sidecarOptions: { checkHealth: async () => false },
    log: () => undefined,
  });
  const result = await c.call("slides_start");
  assert.equal(result.isError, true);
  assert.equal(toolData(result).error, "editor_unavailable");
  assert.equal(c.session.state.binding, undefined);
});

test("CLI flags keep environment data-root and default full mode, with explicit import and export roots", () => {
  const config = parseCliArgs(
    [
      "--mode",
      "macro",
      "--auto-editor",
      "--allow-cwd",
      "--allow-import-root",
      "/fixtures",
      "--export-root",
      "/out",
      "--export-root=/out2",
    ],
    { SLIDESTUDIO_DATA_DIR: "/data" },
  );
  assert.ok(config !== "help");
  assert.equal(config.dataRoot, "/data");
  assert.equal(config.mode, "macro");
  assert.equal(config.autoEditor, true);
  assert.equal(config.editorBaseUrl, undefined);
  assert.deepEqual(config.allowedImportRoots, ["/fixtures", process.cwd()]);
  assert.deepEqual(config.allowedExportRoots, ["/out", "/out2", process.cwd()]);
  const fallback = parseCliArgs(["--allow-import-root", "/fixtures"], { SLIDESTUDIO_DATA_DIR: "/data" });
  assert.ok(fallback !== "help");
  assert.equal(fallback.mode, "full");
  assert.deepEqual(fallback.allowedExportRoots, ["/fixtures"]);
  assert.throws(() => parseCliArgs(["--data-root", "/d", "--mode", "other"], {}), /full or macro/);
  assert.throws(() => parseCliArgs(["--data-root", "/d", "--export-root", "relative"], {}), /absolute/);
});

test("macro tools/list has exactly seven tools and stays below 30% of the full response bytes", async (t) => {
  const macro = fixture(t).c;
  const full = fixture(t, { mode: "full" }).c;
  await macro.request("initialize", INIT_PARAMS);
  const macroList = (await macro.request("tools/list")).result;
  const fullList = (await full.request("tools/list")).result;
  const listed = macroList?.tools;
  assert.ok(Array.isArray(listed));
  assert.deepEqual(
    listed.map((entry: unknown) => records(entry).name),
    EXPECTED_TOOLS,
  );
  const macroBytes = Buffer.byteLength(JSON.stringify(macroList));
  const fullBytes = Buffer.byteLength(JSON.stringify(fullList));
  assert.ok(macroBytes < fullBytes * 0.3);
  t.diagnostic(`tools/list result bytes: full=${fullBytes}, macro=${macroBytes}`);
  assert.equal((await macro.request("tools/call", { name: "open_project" })).error?.code, -32602);
  assert.equal(toolData(await macro.call("slides_plan", { action: "status" })).error, "project_not_bound");
});

test("slides_start creates a deck with its theme and brief, creates another, and binds the prior deck", async (t) => {
  const { c, ok } = fixture(t);
  const { themes } = await ok("slides_themes", { action: "list" });
  assert.ok(Array.isArray(themes) && themes.length > 0);
  const themeId = records(themes[0]).id;
  const start = await ok("slides_start", { title: "Operations", themeId, pageCount: 3, language: "en" });
  assert.equal(start.mode, "macro");
  assert.equal(start.status, "created");
  assert.equal(records(start.card).title, "Operations");
  assert.match(String(start.editorUrl), /127\.0\.0\.1:9\/\?project=/);
  const first = c.session.state.binding;
  assert.ok(first);
  const runtime = JSON.parse(fs.readFileSync(path.join(first.projectRoot, "_agent/runtime.json"), "utf8"));
  assert.equal(runtime.designSystemId, themeId);
  assert.deepEqual(pageCountRequirementFromBrief(runtime.brief), { kind: "exact", count: 3 });
  assert.match(runtime.brief, /Deck language: en/);
  await ok("slides_themes", { action: "read", themeId });
  const after = await ok("slides_start", { title: "Another deck" });
  assert.notEqual(after.projectId, start.projectId);
  assert.equal(readProjectLease(first.projectRoot).holder, undefined);
  const bound = await ok("slides_start", { projectId: start.projectId });
  assert.equal(bound.status, "bound");
  assert.equal(bound.projectId, start.projectId);
});

test("slides_import delegates to canonical material tools and preserves the caller's label", async (t) => {
  const dataRoot = tempDir("macro-import");
  const { ok } = fixture(t, { dataRoot, allowedImportRoots: [dataRoot] });
  const source = path.join(dataRoot, "facts.md");
  fs.writeFileSync(source, "# Facts\nRevenue 12\n");
  await ok("slides_start");
  const result = await ok("slides_import", { path: source, label: "Quarterly numbers", role: "data" });
  assert.equal(result.name, "Quarterly numbers");
  assert.equal(result.role, "data");
  const materials = records((await ok("slides_plan", { action: "materials" })).payload).materials;
  assert.ok(Array.isArray(materials));
  assert.equal(records(materials[0]).id, result.materialId);
  const read = await ok("slides_plan", { action: "read_material", payload: { materialId: result.materialId } });
  assert.match(JSON.stringify(read), /Revenue 12/);
});

test("macro tools run the canonical plan-to-editable-PPTX pipeline, copy atomically and refuse path escapes", async (t) => {
  const output = tempDir("macro-output");
  const outside = tempDir("macro-outside");
  const { c, ok } = fixture(t, { allowedExportRoots: [output] });
  t.after(() => {
    for (const root of [output, outside]) fs.rmSync(root, { recursive: true, force: true });
  });
  const start = await ok("slides_start", { title: "Operations" });
  const root = c.session.state.binding?.projectRoot;
  assert.ok(root);
  await ok("slides_plan", { action: "capabilities" });
  const refs = await ok("slides_themes", { action: "reference" });
  const missing = records(refs.payload).missingReferenceChunks;
  assert.ok(Array.isArray(missing) && missing.length > 0);
  for (const ref of missing) {
    const { sourceId, chunkIndex } = records(ref);
    await ok("slides_themes", { action: "reference", reference: sourceId, section: chunkIndex });
  }
  const ids = ["p01", "p02"];
  const plan = ids.map((pageId) => ({ pageId, title: `标题 ${pageId}`, layoutFamily: "content", exhibits: [] }));
  assert.equal((await ok("slides_plan", { action: "plan", slidePlan: plan })).outcome, "committed");
  assert.equal((await ok("slides_plan", { action: "todo", payload: { items: plan } })).outcome, "committed");
  for (const id of ids) {
    assert.equal(
      (
        await ok("slides_page", {
          action: "write",
          id,
          pageType: "content",
          elements: [
            {
              elementId: "title",
              elementType: "text",
              bounds: [80, 120, 800, 70],
              content: { text: `标题 ${id}`, fontSize: 32, color: "#1F2937" },
            },
            {
              elementId: "body",
              elementType: "text",
              bounds: [80, 220, 800, 160],
              content: { text: "明确负责人，核对输入信息，再记录交付结果。", fontSize: 24, color: "#1F2937" },
            },
          ],
        })
      ).outcome,
      "written",
    );
    renderFixturePage(root, id);
    savePageRaster(root, id, pngBytes(60, 34));
  }
  assert.match(JSON.stringify(await ok("slides_page", { action: "read", pageId: "p01" })), /标题 p01/);
  assert.equal(toolData(await c.call("slides_page", { action: "patch", pageId: "p01" })).error, "invalid_arguments");
  const before = fs.readFileSync(path.join(root, "_agent/writer-lease.v1.json"));
  const previewRpc = (await c.request("tools/call", { name: "slides_preview", arguments: {} })).result;
  assert.ok(previewRpc);
  const card = toolData(await c.call("slides_preview"));
  const structured = records(previewRpc.structuredContent);
  assert.equal(card.pageCount, 2);
  assert.equal(card.projectId, start.projectId);
  assert.ok(Array.isArray(card.pages));
  assert.deepEqual(
    card.pages.map(({ id, title, type, rendered }) => ({ id, title, type, rendered })),
    [
      { id: "p01", title: "标题 p01", type: "content", rendered: true },
      { id: "p02", title: "标题 p02", type: "content", rendered: true },
    ],
  );
  // 模型文本回执不含 base64 缩略图，避免挤占上下文；MCP Apps 卡片从 structuredContent 读取。
  assert.equal(records(card.pages[0]).thumbnail, undefined);
  assert.ok(Array.isArray(structured.pages));
  assert.match(String(records(structured.pages[0]).thumbnail), /^data:image\/png;base64,/);
  // 真实 960×540 幻灯片 PNG 常大于 32 KB（约 35–90 KB），应在 160 KB 单页预算内保留。
  const bigPng = Buffer.concat([pngBytes(60, 34), Buffer.alloc(48 * 1024)]);
  savePageRaster(root, "p01", bigPng);
  const bigStructured = records(
    (await c.request("tools/call", { name: "slides_preview", arguments: {} })).result?.structuredContent,
  );
  assert.ok(Array.isArray(bigStructured.pages));
  assert.match(String(records(bigStructured.pages[0]).thumbnail), /^data:image\/png;base64,/);
  assert.deepEqual(fs.readFileSync(path.join(root, "_agent/writer-lease.v1.json")), before);
  await ok("slides_preview", { mode: "review", pageIds: ids });
  assert.equal((await ok("slides_plan", { action: "status" })).draftedPageCount, 2);

  fs.symlinkSync(outside, path.join(output, "link"));
  const externalFile = path.join(outside, "existing.pptx");
  fs.writeFileSync(externalFile, "untouched");
  fs.symlinkSync(externalFile, path.join(output, "linked.pptx"));
  for (const refused of [
    `${output}/../${path.basename(outside)}/escaped.pptx`,
    path.join(output, "link", "escaped.pptx"),
    path.join(output, "linked.pptx"),
    path.join(outside, "escaped.pptx"),
    path.join(output, "renamed.zip"),
  ]) {
    const result = await c.call("slides_export", { action: "compose_and_export", outputPath: refused });
    assert.equal(result.isError, true, refused);
    assert.equal(toolData(result).error, "export_path_refused", refused);
  }
  assert.equal(fs.readFileSync(externalFile, "utf8"), "untouched");
  assert.equal(fs.existsSync(path.join(outside, "escaped.pptx")), false);
  const dest = path.join(output, "editable.pptx");
  const exported = await ok("slides_export", { action: "compose_and_export", outputPath: dest });
  assert.equal(exported.outputPath, dest);
  assert.equal(exported.nativeCoverage, 1);
  assert.equal(exported.editorUrl, start.editorUrl);
  assert.ok(typeof exported.exportedPath === "string");
  const bytes = fs.readFileSync(dest);
  assert.equal(bytes.subarray(0, 2).toString(), "PK");
  assert.equal(bytes.length, exported.bytes);
  assert.deepEqual(bytes, fs.readFileSync(exported.exportedPath));
  assert.deepEqual(fs.readdirSync(output).sort(), ["editable.pptx", "link", "linked.pptx"]);
});

test("deck card skips larger KPI metrics when choosing slide heading and exposes latest export download URL", async (t) => {
  const { readDeckCard } = await import("./deck-card.js");
  const root = tempDir("card-heading");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "pages"), { recursive: true });
  fs.mkdirSync(path.join(root, "_agent", "export", "exp-1"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "deck.pptd"),
    "version: v2\ntitle: 效能简报\nsize: [960, 540]\npages:\n  - pages/1_kpi.pptd\n",
  );
  fs.writeFileSync(
    path.join(root, "pages", "1_kpi.pptd"),
    [
      "pageType: content",
      "background:",
      "  type: solid",
      '  color: "#F6F3EC"',
      "elements:",
      "  - elementId: metric-1",
      "    elementType: text",
      "    bounds: [620, 220, 260, 50]",
      "    content:",
      "      text: 38 次",
      "      fontSize: 44",
      "  - elementId: metric-0",
      "    elementType: text",
      "    exhibitRole: kpi-card",
      "    bounds: [620, 120, 260, 50]",
      "    content:",
      "      text: 核心指标提升",
      "      fontSize: 48",
      "  - elementId: headline",
      "    elementType: text",
      "    bounds: [48, 46, 860, 55]",
      "    content:",
      "      text: CI 平均耗时从 14.2 降至 6.8 分钟",
      "      fontSize: 34",
      "",
    ].join("\n"),
  );
  const pptxFile = path.join(root, "_agent", "export", "exp-1", "report.pptx");
  fs.writeFileSync(pptxFile, Buffer.from("PK\x03\x04demo"));
  fs.writeFileSync(
    path.join(root, "_agent", "export", "current.json"),
    JSON.stringify({ artifactPath: "_agent/export/exp-1/report.pptx", slideCount: 1 }),
  );
  const card = readDeckCard(
    { projectRoot: root, projectId: "mcp-kpi", displayRoot: "output/dsh-slices/mcp-kpi" },
    "http://127.0.0.1:58393",
    false,
  );
  assert.equal(card.pages[0]?.title, "CI 平均耗时从 14.2 降至 6.8 分钟");
  assert.equal(card.lastExport?.filename, "report.pptx");
  assert.equal(card.lastExport?.bytes, 8);
  assert.equal(
    card.lastExport?.downloadUrl,
    "http://127.0.0.1:58393/api/export/latest?project=output%2Fdsh-slices%2Fmcp-kpi",
  );
});
