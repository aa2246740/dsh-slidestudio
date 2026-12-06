import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createEmptyProject,
  listComposedPage,
  loadProject,
  saveProject,
  titleOnlyCoverPage,
} from "@open-slidestudio/pptd-v2";
import { exportProjectToPptx } from "@open-slidestudio/exporter-native";
import { createPresentationRun } from "../run.js";
import { commitAdoptedDesignSources } from "./design-adoption.js";
import { writeDomainRuntime } from "./domain-hands.js";
import {
  SOURCE_ID,
  T1_COLORS,
  readMissingReferences,
  readTemplateDesign,
  writeTemplate,
} from "./deck-template.testkit.js";
import { listDesignSystems, resolveSkillRoot } from "./playbook.js";
import { extractColorPaletteHexes } from "./theme-pack.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function terracottaVerificationPage() {
  const page = titleOnlyCoverPage("Q4 Operating Review");
  page.background = { type: "solid", color: "#F6F1EA" };
  page.elements.push(
    {
      elementId: "accent-rule",
      elementType: "line",
      bounds: [48, 96, 864, 4],
      viewBox: [864, 4],
      points: "0 2 864 2",
      border: { style: "solid", width: 2 },
    },
    {
      elementId: "okr-table",
      elementType: "table",
      bounds: [48, 120, 380, 120],
      columnWidths: [2, 1],
      rowHeights: [1, 1],
      rows: [
        [{ text: "Track" }, { text: "Score" }],
        [{ text: "Reliability" }, { text: "86%" }],
      ],
    },
    {
      elementId: "velocity-bar",
      elementType: "chart",
      bounds: [48, 260, 400, 220],
      data: {
        cols: ["Quarter", "Releases"],
        rows: [
          ["Q1", 28],
          ["Q2", 33],
          ["Q3", 39],
          ["Q4", 46],
        ],
      },
      series: [{ type: "bar", name: "Releases", encode: { x: "Quarter", y: "Releases" }, fill: "#B84722" }],
      labels: true,
      legend: false,
    },
    {
      elementId: "risk-scatter",
      elementType: "chart",
      bounds: [480, 260, 420, 220],
      data: {
        cols: ["Item", "Cost", "Impact"],
        rows: [
          ["API", 20, 80],
          ["ETL", 65, 45],
        ],
      },
      series: [{ type: "scatter", name: "Impact", encode: { x: "Cost", y: "Impact" }, fill: "#2B6854" }],
      labels: true,
      legend: false,
    },
  );
  return page;
}

async function assertTerracottaExportedPptx(data: Buffer) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(data);
  const themeXml = await zip.file("ppt/theme/theme1.xml")!.async("string");
  assert.match(themeXml, /<a:dk1>\s*<a:srgbClr val="1E1916"\/>/);
  assert.match(themeXml, /<a:lt1>\s*<a:srgbClr val="F6F1EA"\/>/);
  assert.match(themeXml, /<a:accent1>\s*<a:srgbClr val="B84722"\/>/);
  for (const [slot, color] of Object.entries({
    accent5: "B84722",
    accent6: "F07C54",
    hlink: "B84722",
    folHlink: "F07C54",
  })) {
    assert.ok(
      themeXml.includes(`<a:${slot}><a:srgbClr val="${color}"/></a:${slot}>`),
      `${slot} must use the declared palette`,
    );
  }
  assert.match(themeXml, /<a:majorFont>[\s\S]*?<a:latin typeface="Space Grotesk"/);
  assert.match(themeXml, /<a:majorFont>[\s\S]*?<a:ea typeface="LXGW WenKai Lite"/);
  assert.match(themeXml, /<a:minorFont>[\s\S]*?<a:latin typeface="Inter"/);
  assert.match(themeXml, /<a:minorFont>[\s\S]*?<a:ea typeface="Noto Sans SC"/);

  const slideXml = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.doesNotMatch(slideXml, /2563EB/i, "default product blue must not leak onto unstyled lines");
  assert.match(slideXml, /<a:ln[^>]*>\s*<a:solidFill>\s*<a:srgbClr val="B84722"\/>/);
  assert.match(slideXml, /<a:tc[\s\S]*?<a:latin typeface="Inter"/, "table inherits seeded schemeMinor font");
  assert.match(slideXml, /<a:tc[\s\S]*?CCCCCC/, "table uses neutralChrome border color");
  assert.doesNotMatch(slideXml, /D1D5DB/, "legacy blue-grey table border is disabled under neutralChrome");
  assert.doesNotMatch(slideXml, /sz="675"/, "scatter overlay labels must be >= 10px (7.5pt = sz 750)");
  assert.match(slideXml, /sz="750"/, "scatter overlay labels export at 7.5pt (10px)");

  const chartFiles = Object.keys(zip.files).filter((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name));
  assert.equal(chartFiles.length, 2);
  for (const chartFile of chartFiles) {
    const chartXml = await zip.file(chartFile)!.async("string");
    assert.doesNotMatch(chartXml, /sz="675"/, `${chartFile} must not export 9px (6.75pt) chart text`);
    assert.match(chartXml, /sz="750"/, `${chartFile} exports 10px (7.5pt) tick/data labels`);
    assert.match(chartXml, /E5E5E5/, `${chartFile} uses neutralChrome grid color`);
    assert.doesNotMatch(chartXml, /E5E7EB/, `${chartFile} must not keep legacy grid color`);
    if (/<c:barChart>/.test(chartXml)) {
      assert.match(chartXml, /<a:latin typeface="Inter"\/>/, `${chartFile} inherits Inter from seeded theme`);
    }
  }
}

describe("commit_design theme token seeding", () => {
  it("copies scheme colors and mapped font pairs onto the deck without choosing new ones", async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "theme-seed-"));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const projectRoot = path.join(temp, "project");
    createEmptyProject(projectRoot, { title: "公司介绍" });
    writeTemplate(projectRoot);
    writeDomainRuntime(projectRoot, {
      brief: "给董事会做一份上半年经营汇报。",
      designDirection: "self-directed",
      strictExecution: true,
    });
    const run = createPresentationRun({ repoRoot: REPO_ROOT });
    const handle = await run.open({
      projectRoot,
      sessionId: "theme-seed",
      brief: "给董事会做一份上半年经营汇报。",
      editorBaseUrl: "http://127.0.0.1:55200",
      design: { kind: "self-directed" },
      provider: { providerId: "test", modelId: "offline" },
    });
    const context = {
      runId: handle.runId,
      sessionId: handle.sessionId,
      projectRoot,
      abortSignal: new AbortController().signal,
    };
    const plan = [{ pageId: "cover", title: "公司介绍", layoutFamily: "cover", exhibits: [] }];
    const beforeRead = await run.execute(
      { name: "commit_design", args: { slidePlan: plan, adoptedSourceIds: [SOURCE_ID] } },
      { ...context, toolCallId: "theme-seed-before-read" },
    );
    assert.equal(beforeRead.ok, false);
    assert.equal(loadProject(projectRoot).presentation.theme?.colors?.accent1, undefined);
    assert.equal(loadProject(projectRoot).presentation.theme?.colors?.primary, "#2563EB");

    await readTemplateDesign(run, context, projectRoot, "theme-seed");
    await readMissingReferences(run, context, "theme-seed");
    const committed = await run.execute(
      { name: "commit_design", args: { slidePlan: plan, adoptedSourceIds: [SOURCE_ID] } },
      { ...context, toolCallId: "theme-seed-commit" },
    );
    assert.equal(committed.ok, true, committed.detail);
    const theme = loadProject(projectRoot).presentation.theme;
    for (const [key, hex] of Object.entries(T1_COLORS)) {
      assert.equal(theme?.colors?.[key], hex);
    }
    assert.equal(theme?.colors?.primary, T1_COLORS.accent1, "primary follows the adopted accent1");
    assert.equal(theme?.neutralChrome, undefined, "a deck-template adoption keeps the legacy table and chart chrome");
    const major = theme?.textStyles?.schemeMajor?.fontFamily as { latin?: string; ea?: string };
    const minor = theme?.textStyles?.schemeMinor?.fontFamily as { latin?: string; ea?: string };
    assert.deepEqual(major, { latin: "Arial", ea: "微软雅黑" });
    assert.deepEqual(minor, { latin: "Georgia", ea: "宋体" });
    const dumped = JSON.stringify(theme);
    assert.equal(dumped.includes("Montserrat"), false);
    assert.equal(dumped.includes("思源黑体"), false);
    assert.equal(dumped.includes("Calibri"), false);
    assert.equal(dumped.includes("等线"), false);
  });

  it("seeds disk theme, fonts, neutralChrome and exported PPTX from adopted local markdown theme work/terracotta-warm-annual", async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "theme-seed-terracotta-"));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const projectRoot = path.join(temp, "project");
    const brief = "团队 Q4 经营复盘与 2027 OKR 年度工作汇报。";
    createEmptyProject(projectRoot, { title: "Q4 Operating Review" });
    writeDomainRuntime(projectRoot, {
      brief,
      designDirection: "self-directed",
      strictExecution: true,
    });
    const run = createPresentationRun({ repoRoot: REPO_ROOT });
    const handle = await run.open({
      projectRoot,
      sessionId: "theme-seed-terracotta",
      brief,
      editorBaseUrl: "http://127.0.0.1:55200",
      design: { kind: "self-directed" },
      provider: { providerId: "test", modelId: "offline" },
    });
    const context = {
      runId: handle.runId,
      sessionId: handle.sessionId,
      projectRoot,
      abortSignal: new AbortController().signal,
    };
    await readMissingReferences(run, context, "theme-seed-terracotta");
    const terracottaRead = await run.execute(
      {
        name: "read_reference",
        args: { sourceId: "openkimi:reference/design_system/work/terracotta-warm-annual/design.md", chunkIndex: 0 },
      },
      { ...context, toolCallId: "terracotta-read-0" },
    );
    assert.equal(terracottaRead.ok, true, terracottaRead.detail);
    const plan = [{ pageId: "cover", title: "Q4 Operating Review", layoutFamily: "cover", exhibits: [] }];
    const committed = await run.execute(
      {
        name: "commit_design",
        args: { slidePlan: plan, adoptedSourceIds: ["work/terracotta-warm-annual"] },
      },
      { ...context, toolCallId: "terracotta-commit" },
    );
    assert.equal(committed.ok, true, committed.detail);

    const project = loadProject(projectRoot);
    const theme = project.presentation.theme;
    assert.ok(theme?.colors, "adopted local theme seeds presentation.theme.colors");
    assert.deepEqual(
      {
        dk1: theme.colors.dk1,
        lt1: theme.colors.lt1,
        dk2: theme.colors.dk2,
        lt2: theme.colors.lt2,
        accent1: theme.colors.accent1,
        accent2: theme.colors.accent2,
        accent3: theme.colors.accent3,
        accent4: theme.colors.accent4,
        accent5: theme.colors.accent5,
        accent6: theme.colors.accent6,
        hlink: theme.colors.hlink,
        folHlink: theme.colors.folHlink,
        primary: theme.colors.primary,
        text: theme.colors.text,
        background: theme.colors.background,
      },
      {
        dk1: "#1E1916",
        lt1: "#F6F1EA",
        dk2: "#2C2521",
        lt2: "#EAE2D7",
        accent1: "#B84722",
        accent2: "#F07C54",
        accent3: "#2B6854",
        accent4: "#6BC4A6",
        accent5: "#B84722",
        accent6: "#F07C54",
        hlink: "#B84722",
        folHlink: "#F07C54",
        primary: "#B84722",
        text: "#1E1916",
        background: "#F6F1EA",
      },
      "seeds all 12 scheme slots plus primary/text/background from declared terracotta palette",
    );
    assert.equal(theme.neutralChrome, true, "enables neutral table/chart chrome for local theme adoption");
    assert.deepEqual(theme.textStyles?.schemeMajor?.fontFamily, { latin: "Space Grotesk", ea: "LXGW WenKai Lite" });
    assert.deepEqual(theme.textStyles?.schemeMinor?.fontFamily, { latin: "Inter", ea: "Noto Sans SC" });

    const runtime = JSON.parse(fs.readFileSync(path.join(projectRoot, "_agent", "runtime.json"), "utf8")) as {
      designDirection?: string;
    };
    assert.notEqual(runtime.designDirection, "user-design");

    // Verify real PPTX export consumes seeded theme colors, fonts, neutralChrome and >=10px chart font sizes.
    listComposedPage(project, "pages/cover.page", terracottaVerificationPage());
    saveProject(project);

    const exported = await exportProjectToPptx(loadProject(projectRoot));
    assert.equal(exported.report.ok, true);
    await assertTerracottaExportedPptx(exported.data);
  });

  it("keeps material template priority over local theme packs regardless of adoption order", (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "theme-seed-material-priority-"));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const projectRoot = path.join(temp, "project");
    createEmptyProject(projectRoot, { title: "材质优先" });
    writeTemplate(projectRoot);
    writeDomainRuntime(projectRoot, {
      brief: "按附件模板制作工作汇报",
      designDirection: "self-directed",
      strictExecution: false,
    });
    // Local theme listed before material template: material must still win every shared slot.
    const saved = commitAdoptedDesignSources(projectRoot, ["work/terracotta-warm-annual", SOURCE_ID], "priority-test", [
      { source: SOURCE_ID, aspects: ["palette", "fonts", "logo"] },
    ]);
    assert.equal(saved.error, undefined, saved.error);
    const theme = loadProject(projectRoot).presentation.theme;
    assert.equal(theme?.colors?.accent1, T1_COLORS.accent1);
    assert.equal(theme?.colors?.primary, T1_COLORS.accent1);
    assert.equal(theme?.colors?.dk1, T1_COLORS.dk1);
    assert.equal(theme?.colors?.lt1, T1_COLORS.lt1);
    assert.equal(theme?.neutralChrome, undefined, "deck-template material preserves legacy chrome contract");
    assert.deepEqual(theme?.textStyles?.schemeMajor?.fontFamily, { latin: "Arial", ea: "微软雅黑" });
    assert.deepEqual(theme?.textStyles?.schemeMinor?.fontFamily, { latin: "Georgia", ea: "宋体" });
  });

  it("leaves an unadopted or self-directed deck theme untouched", (t) => {
    for (const adopted of [[], ["agent-self-directed-plan"]] as const) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "theme-seed-unadopted-"));
      t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
      const projectRoot = path.join(temp, "project");
      createEmptyProject(projectRoot, { title: "未采纳" });
      writeDomainRuntime(projectRoot, {
        brief: "普通文稿",
        designDirection: "self-directed",
        strictExecution: false,
      });
      const before = JSON.stringify(loadProject(projectRoot).presentation.theme);
      const saved = commitAdoptedDesignSources(projectRoot, adopted, "unadopted-test");
      assert.equal(saved.error, undefined, saved.error);
      const after = loadProject(projectRoot).presentation.theme;
      assert.equal(JSON.stringify(after), before);
      assert.equal(after?.colors?.primary, "#2563EB");
      assert.equal(after?.colors?.accent1, undefined);
      assert.equal(after?.neutralChrome, undefined);
    }
  });

  it("seeds every clean-room theme solely from its declared PART B palette and whitelisted fonts", (t) => {
    const cleanRoom = listDesignSystems(resolveSkillRoot()).filter((sys) =>
      sys.file.includes(`${path.sep}themes${path.sep}`),
    );
    assert.ok(cleanRoom.length > 0, "clean-room themes are discovered");
    const majorEaVoices = new Set<string>();
    for (const sys of cleanRoom) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "theme-seed-cleanroom-"));
      t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
      const projectRoot = path.join(temp, "project");
      createEmptyProject(projectRoot, { title: sys.id });
      writeDomainRuntime(projectRoot, {
        brief: sys.id,
        designDirection: "self-directed",
        strictExecution: false,
      });
      const declared = new Set(extractColorPaletteHexes(fs.readFileSync(sys.file, "utf8")));
      const saved = commitAdoptedDesignSources(projectRoot, [sys.id], `seed-${sys.id}`);
      assert.equal(saved.error, undefined, `${sys.id}: ${saved.error}`);
      const theme = loadProject(projectRoot).presentation.theme;
      assert.ok(theme?.colors?.accent1, `${sys.id}: accent1 seeded`);
      assert.notEqual(theme?.colors?.primary, "#2563EB", `${sys.id}: default blue replaced`);
      assert.equal(theme?.neutralChrome, true, `${sys.id}: neutralChrome enabled`);
      for (const slot of [
        "dk1",
        "lt1",
        "dk2",
        "lt2",
        "accent1",
        "accent2",
        "accent3",
        "accent4",
        "accent5",
        "accent6",
        "hlink",
        "folHlink",
      ]) {
        assert.ok(theme?.colors?.[slot], `${sys.id}: ${slot} must replace the Office default`);
      }
      for (const [slot, value] of Object.entries(theme?.colors ?? {})) {
        assert.ok(
          typeof value === "string" && declared.has(value),
          `${sys.id}: theme.colors.${slot}=${String(value)} must come from declared 【Color Palette】`,
        );
      }
      const majorFont = theme?.textStyles?.schemeMajor?.fontFamily as { latin?: string; ea?: string } | undefined;
      const minorFont = theme?.textStyles?.schemeMinor?.fontFamily as { latin?: string; ea?: string } | undefined;
      assert.ok(majorFont?.latin && majorFont?.ea, `${sys.id}: schemeMajor seeded`);
      assert.ok(minorFont?.latin && minorFont?.ea, `${sys.id}: schemeMinor seeded`);
      assert.notEqual(majorFont.ea, "MiSans", `${sys.id}: clean-room theme uses pure SIL OFL CJK face`);
      assert.equal(minorFont.ea, "Noto Sans SC", `${sys.id}: clean-room body uses dual-weight Noto Sans SC`);
      majorEaVoices.add(majorFont.ea);
    }
    assert.deepEqual(
      [...majorEaVoices].sort(),
      ["LXGW WenKai Lite", "Noto Sans SC Black", "Noto Serif SC", "Smiley Sans"],
      "clean-room themes cover all four distinct OFL CJK display voices",
    );
  });
});
