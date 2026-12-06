import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "..");
const repoRoot = path.resolve(here, "../../..");
/**
 * Slide and chart parts that the exporter wrote at 1437ac4, the commit before the neutral
 * chrome (3fe1779). Decks without `theme.neutralChrome` must still produce these bytes, except
 * for the chart strokes: ruling 112 moved them to the px convention (1 px = 9 525 EMU), so the
 * grid, axis, scatter ring and chart-area values in these goldens are the ruling 112 values.
 * The chart-area frame was a pt 0 border that pptxgenjs replaced with a 1 pt white line. Ruling
 * 113 removed the scatter plot-area frame, which the editor never paints, so the golden has none.
 * The chart readability update uses 10px ticks/data labels, their derived geometry, and
 * the theme font pair for scatter labels; these intentional changes are included in the golden.
 */
const golden = path.join(repoRoot, "packages/exporter-native/src/__golden__/pre-3fe1779");

/**
 * pptxgenjs numbers chart parts with a counter kept in the module, so the names depend on
 * every export made earlier in the same process. Each export runs in a fresh process so
 * that the numbering matches the golden output.
 */
const EXPORT_CHILD = `
import fs from "node:fs";
const { loadProject } = await import("@open-slidestudio/pptd-v2");
const { exportProjectToPptx } = await import(process.env.EXPORTER_URL);
const project = loadProject(process.env.EXPORT_PROJECT);
if (process.env.EXPORT_NEUTRAL === "1") {
  project.presentation.theme = { ...project.presentation.theme, neutralChrome: true };
}
const result = await exportProjectToPptx(project);
if (!result.report.ok) throw new Error("export reported failure");
fs.writeFileSync(process.env.EXPORT_OUT, result.data);
`;

/** Export a copy of a checked-in project and return its slide and chart parts. */
async function exportChrome(source: string, neutral: boolean): Promise<Map<string, string>> {
  const { default: JSZip } = await import("jszip");
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "exp-chrome-"));
  try {
    const project = path.join(work, "project");
    const out = path.join(work, "out.pptx");
    fs.cpSync(source, project, { recursive: true });
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      EXPORTER_URL: pathToFileURL(path.join(here, "export-pptd.js")).href,
      EXPORT_PROJECT: project,
      EXPORT_OUT: out,
      EXPORT_NEUTRAL: neutral ? "1" : "0",
    };
    delete env.NODE_TEST_CONTEXT;
    execFileSync(process.execPath, ["--input-type=module", "-e", EXPORT_CHILD], {
      cwd: packageRoot,
      env,
      stdio: "pipe",
    });
    const zip = await JSZip.loadAsync(fs.readFileSync(out));
    const parts = new Map<string, string>();
    for (const name of Object.keys(zip.files)) {
      if (/^ppt\/(slides|charts)\//.test(name) && !zip.files[name]!.dir) {
        parts.set(name, await zip.file(name)!.async("string"));
      }
    }
    return parts;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function readTree(root: string): Map<string, string> {
  const parts = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const key = path.relative(root, full).split(path.sep).join("/");
        parts.set(key, fs.readFileSync(full, "utf8"));
      }
    }
  };
  walk(root);
  return parts;
}

function assertMatchesGolden(actual: Map<string, string>, expectedDir: string): void {
  const expected = readTree(expectedDir);
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), "same parts");
  for (const [name, xml] of expected) {
    // The archived 2D bars carried an undeclared 3D series axis and placed dLbls before dPt (both invalid in ECMA-376).
    const validXml =
      name.endsWith(".xml") && name.startsWith("ppt/charts/")
        ? xml
            .replace('<c:axId val="2094734556"/>', "")
            .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)((?:\s*<c:dPt>[\s\S]*?<\/c:dPt>)+)/g, "$2$1")
        : xml;
    assert.equal(
      actual.get(name),
      validXml,
      `${name} matches the golden export apart from the obsolete axis reference`,
    );
  }
}

/** The legacy greys and the neutral set they become under `neutralChrome: true`. */
const CHROME_SWAP: [string, string][] = [
  ["D1D5DB", "CCCCCC"],
  ["CBD5E1", "D4D4D4"],
  ["475569", "525252"],
  ["E5E7EB", "E5E5E5"],
];

describe("export chrome follows the neutralChrome flag", () => {
  it("syn-smoke without the flag keeps the legacy chrome with the current chart typography", async () => {
    const parts = await exportChrome(path.join(repoRoot, "fixtures/syn-smoke"), false);
    assertMatchesGolden(parts, path.join(golden, "syn-smoke/expected"));
  });

  it("a legacy project with dark charts, a table and a placeholder keeps legacy chrome with the current chart geometry", async () => {
    const source = path.join(golden, "legacy-chrome/project");
    const parts = await exportChrome(source, false);
    assertMatchesGolden(parts, path.join(golden, "legacy-chrome/expected"));
    const slide2 = parts.get("ppt/slides/slide2.xml") ?? "";
    assert.match(slide2, /D1D5DB/, "table borders keep the legacy grey");
    assert.match(slide2, /E5E7EB/, "unmapped image placeholder keeps the legacy grey");
    const dark = parts.get("ppt/charts/chart1.xml") ?? "";
    assert.match(dark, /CBD5E1/, "dark-surface chart text keeps the legacy ink");
    assert.match(dark, /475569/, "dark-surface chart grid keeps the legacy grid");
  });

  it("the neutral flag swaps only the chrome colours and keeps every other byte", async () => {
    const source = path.join(golden, "legacy-chrome/project");
    const legacy = await exportChrome(source, false);
    const neutral = await exportChrome(source, true);
    assert.deepEqual([...neutral.keys()].sort(), [...legacy.keys()].sort());
    for (const [name, xml] of legacy) {
      const swapped = CHROME_SWAP.reduce((text, [from, to]) => text.split(from).join(to), xml);
      assert.equal(neutral.get(name), swapped, `${name} differs only in chrome colours`);
    }
    const slide2 = neutral.get("ppt/slides/slide2.xml") ?? "";
    assert.match(slide2, /CCCCCC/, "table borders use the neutral grey");
    assert.match(slide2, /E5E5E5/, "placeholder uses the neutral grey");
    const dark = neutral.get("ppt/charts/chart1.xml") ?? "";
    assert.match(dark, /D4D4D4/, "dark-surface chart text uses the neutral ink");
    assert.match(dark, /525252/, "dark-surface chart grid uses the neutral grid");
    assert.doesNotMatch(
      [...neutral.values()].join("\n"),
      /D1D5DB|CBD5E1|475569|E5E7EB/,
      "no legacy chrome colour survives the flag",
    );
  });

  it("applies optional theme.chartChrome grid, ink, tickMarks, and axisLineVisible overrides", async () => {
    const { createEmptyProject, listComposedPage, saveProject, titleOnlyCoverPage } =
      await import("@open-slidestudio/pptd-v2");
    const { exportProjectToPptx } = await import("./export-pptd.js");
    const { default: JSZip } = await import("jszip");
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "exp-chart-chrome-"));
    try {
      const project = createEmptyProject(work, { title: "自定义图表装饰线" });
      project.presentation.theme = {
        chartChrome: {
          ink: { light: "#484A50" },
          grid: { light: "#D9D5CC" },
          gridVisible: false,
          axisLineVisible: false,
          tickMarks: "none",
        },
      };
      const page = titleOnlyCoverPage("自定义图表装饰线");
      page.elements = [
        {
          elementId: "ch-1",
          elementType: "chart",
          bounds: [60, 100, 640, 320],
          data: {
            cols: ["季度", "收入"],
            rows: [
              ["Q1", 10],
              ["Q2", 18],
            ],
          },
          series: [{ type: "bar", name: "收入", encode: { x: "季度", y: "收入" } }],
        },
      ];
      listComposedPage(project, "pages/01.page", page);
      saveProject(project);
      const exported = await exportProjectToPptx(project);
      assert.equal(exported.report.ok, true);
      const zip = await JSZip.loadAsync(exported.data);
      const chartXml = await zip.file("ppt/charts/chart1.xml")!.async("string");
      assert.match(chartXml, /484A50/, "custom light ink applied");
      assert.doesNotMatch(chartXml, /<c:majorGridlines>/, "gridVisible=false omits valAxis majorGridlines");
      assert.doesNotMatch(chartXml, /<c:majorTickMark val="out"\/>/, "tickMarks=none replaces default outward ticks");
      assert.match(chartXml, /<c:majorTickMark val="none"\/>/);
      assert.match(
        chartXml,
        /<c:tickLblPos val="[^"]*"\/>\s*<c:spPr><a:ln><a:noFill\/><\/a:ln><\/c:spPr>/,
        "axisLineVisible=false hides axis spine line",
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});
