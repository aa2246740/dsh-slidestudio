#!/usr/bin/env node
/**
 * PPTX 端到端一致性门禁：
 * 1) 导出原生可编辑 PPTX 并核验 nativeCoverage === 1、零降级、零跳过字体；
 * 2) 校验所有 ppt/fonts/font*.fntdata 具备合法 W3C EOT (0x00020001 / 0x504C) 头；
 * 3) 调用 LibreOffice 无头转 PDF + pdffonts 校验零意外系统字体回退；
 * 4) 可选拉起临时 native-web 编辑器截屏，与 LibreOffice PNG 逐页计算 RGB MAE 并输出差异热力图；
 * 5) 可选调用 OpenXmlValidator (`--schema`) 做微软官方 ECMA-376 严格校验。
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadProject } from "@open-slidestudio/pptd-v2";
import { collectUsedText, exportProjectToPptx } from "@open-slidestudio/exporter-native";
import { readZipEntriesMatching, writeCleanRoomParityProbe } from "./lib/pptx-parity-probe.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FALLBACK_DENY = [
  "liberation",
  "dejavu",
  "arial-black",
  "styuanti",
  "songti",
  "pingfang",
  "helvetica",
  "freesans",
  "nimbus",
  "hiragino",
  "lastresort",
];

function parseArgs(argv) {
  const opts = {
    project: "",
    pptx: "",
    out: "",
    maxMae: 24,
    skipBrowser: false,
    schema: false,
    schemaBaseline: "",
    allowFallback: [],
    requireTools: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--project") opts.project = path.resolve(argv[++i]);
    else if (arg === "--pptx") opts.pptx = path.resolve(argv[++i]);
    else if (arg === "--out") opts.out = path.resolve(argv[++i]);
    else if (arg === "--max-mae") opts.maxMae = Number(argv[++i]);
    else if (arg === "--skip-browser") opts.skipBrowser = true;
    else if (arg === "--schema") opts.schema = true;
    else if (arg === "--schema-baseline") opts.schemaBaseline = path.resolve(argv[++i]);
    else if (arg === "--allow-fallback") {
      opts.allowFallback.push(
        ...String(argv[++i] ?? "")
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      );
    } else if (arg === "--require-tools") opts.requireTools = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/verify-pptx-parity.mjs [--project <dir>] [--pptx <file>] [--out <dir>] [--max-mae 24] [--skip-browser] [--schema] [--schema-baseline <json>] [--allow-fallback a,b] [--require-tools]",
      );
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

function cmdExists(name) {
  const probe = spawnSync(name, [name === "soffice" ? "--version" : "-v"], { stdio: "ignore" });
  return probe.error?.code !== "ENOENT" && probe.status === 0;
}

async function auditEotFonts(pptxBytes) {
  const parts = readZipEntriesMatching(pptxBytes, /^ppt\/fonts\/font\d+\.fntdata$/);
  const entries = [];
  const failures = [];
  for (const { name, data: buf } of parts) {
    const eotSize = buf.byteLength >= 4 ? buf.readUInt32LE(0) : 0;
    const fontDataSize = buf.byteLength >= 8 ? buf.readUInt32LE(4) : 0;
    const version = buf.byteLength >= 12 ? buf.readUInt32LE(8) : 0;
    const weight = buf.byteLength >= 32 ? buf.readUInt32LE(28) : 0;
    const magic = buf.byteLength >= 36 ? buf.readUInt16LE(34) : 0;
    const ok =
      buf.byteLength >= 84 &&
      magic === 0x504c &&
      version === 0x00020001 &&
      eotSize === buf.byteLength &&
      fontDataSize > 0;
    entries.push({
      part: name,
      bytes: buf.byteLength,
      fontDataSize,
      version: `0x${version.toString(16)}`,
      weight,
      magic: `0x${magic.toString(16)}`,
      ok,
    });
    if (!ok)
      failures.push(
        `${name}: invalid EOT header (magic=0x${magic.toString(16)}, version=0x${version.toString(16)}, eotSize=${eotSize}/${buf.byteLength})`,
      );
  }
  return { count: entries.length, entries, failures };
}

function parsePdffonts(text) {
  const lines = text
    .split(/\r?\n/)
    .slice(2)
    .filter((line) => line.trim().length > 0);
  return lines.map((line) => {
    const match = line.match(/^(\S+)\s+(.+?)\s+(yes|no)\s+(yes|no)\s+(yes|no)\s+\d+/);
    if (!match) return { name: line.trim().split(/\s+/)[0] ?? "", embedded: "unknown", raw: line };
    return { name: match[1], embedded: match[3], subset: match[4], raw: line };
  });
}

function renderWithLibreOffice(pptxPath, outDir) {
  const loDir = path.join(outDir, "libreoffice");
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "lo-parity-profile-"));
  fs.mkdirSync(loDir, { recursive: true });
  try {
    execFileSync(
      "soffice",
      [
        "--headless",
        `--norestore`,
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        "--convert-to",
        "pdf",
        "--outdir",
        loDir,
        pptxPath,
      ],
      { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] },
    );
  } finally {
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
  const pdfName = fs.readdirSync(loDir).find((f) => f.toLowerCase().endsWith(".pdf"));
  if (!pdfName) throw new Error("LibreOffice produced no PDF file");
  const pdfPath = path.join(loDir, pdfName);
  const pdffontsText = execFileSync("pdffonts", [pdfPath], { encoding: "utf8" });
  fs.writeFileSync(path.join(outDir, "pdffonts.txt"), pdffontsText);
  execFileSync("pdftoppm", ["-png", "-r", "150", pdfPath, path.join(loDir, "slide")], {
    encoding: "utf8",
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const pngs = fs
    .readdirSync(loDir)
    .filter((f) => /^slide-\d+\.png$/.test(f))
    .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]))
    .map((f) => path.join(loDir, f));
  return { pdfPath, pdffontsText, fonts: parsePdffonts(pdffontsText), pngs };
}

function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(typeof addr === "object" && addr ? addr.port : 0));
    });
  });
}

async function waitHealth(baseUrl, server) {
  for (let i = 0; i < 100; i += 1) {
    if (server.exitCode !== null) throw new Error(`native-web exited ${server.exitCode} before health ready`);
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`native-web did not respond at ${baseUrl}/api/health`);
}

async function renderWithBrowser(projectRoot, pageCount, outDir) {
  const { resolvePlaywrightRuntime } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/presentation-run/dist/domain/playwright-runtime.js")).href
  );
  const { createPageRasterPort } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/presentation-run/dist/domain/page-raster.js")).href
  );
  const resolution = resolvePlaywrightRuntime(process.env, { repoRoot: REPO_ROOT });
  const resolved = resolution?.ready ? resolution.path : "";
  if (!resolved) {
    return {
      skipped: true,
      reason: "no Playwright runtime found (set SLIDESTUDIO_PLAYWRIGHT_RUNTIME or run setup:browser)",
      pngs: [],
    };
  }
  const port = await pickFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logs = [];
  const server = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      OPEN_SLIDESTUDIO_PROJECT: projectRoot,
      SLIDESTUDIO_RETENTION_DAYS: "0",
      SLIDESTUDIO_PLAYWRIGHT_RUNTIME: resolved,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => logs.push(String(d)));
  server.stderr.on("data", (d) => logs.push(String(d)));
  const browserDir = path.join(outDir, "browser");
  fs.mkdirSync(browserDir, { recursive: true });
  const pngs = [];
  try {
    await waitHealth(baseUrl, server);
    const raster = createPageRasterPort({ editorBaseUrl: baseUrl, pinnedRuntimePath: resolved, nativeSlideSize: true });
    try {
      for (let i = 0; i < pageCount; i += 1) {
        const shot = await raster.render({ projectRoot, pageIndex: i });
        if (shot.kind !== "native-slide" || !shot.bytes) {
          throw new Error(`browser render page ${i + 1} failed: ${shot.note || shot.kind}`);
        }
        const file = path.join(browserDir, `slide-${i + 1}.png`);
        fs.writeFileSync(file, shot.bytes);
        pngs.push(file);
      }
    } finally {
      await raster.close?.();
    }
    return { skipped: false, runtime: resolved, pngs };
  } finally {
    fs.writeFileSync(path.join(outDir, "server.log"), logs.join(""));
    if (server.exitCode === null) {
      const done = new Promise((r) => server.once("exit", r));
      server.kill("SIGTERM");
      await done;
    }
  }
}

function comparePngPairs(browserPngs, loPngs, diffDir) {
  fs.mkdirSync(diffDir, { recursive: true });
  const py = `
import json, pathlib, sys
from PIL import Image, ImageChops
pairs = json.loads(sys.argv[1])
diff_dir = pathlib.Path(sys.argv[2])
out = []
for idx, (bp, lp) in enumerate(pairs, 1):
    b = Image.open(bp).convert("RGB")
    l = Image.open(lp).convert("RGB").resize(b.size, Image.Resampling.LANCZOS)
    d = ImageChops.difference(b, l)
    raw = d.tobytes()
    total = len(raw)
    mae = sum(raw) / total if total else 0.0
    pixels = b.size[0] * b.size[1]
    over32 = 0
    for i in range(0, total, 3):
        if raw[i] > 32 or raw[i+1] > 32 or raw[i+2] > 32:
            over32 += 1
    heat = d.point(lambda v: min(255, v * 4))
    heat_path = diff_dir / f"slide-{idx}-diff.png"
    heat.save(heat_path)
    out.append({"slide": idx, "mae": round(mae, 2), "pctOver32": round(over32 * 100.0 / pixels, 2), "size": list(b.size), "diff": str(heat_path)})
print(json.dumps(out))
`;
  const pairs = browserPngs.map((bp, i) => [bp, loPngs[i]]);
  const raw = execFileSync("python3", ["-c", py, JSON.stringify(pairs), diffDir], { encoding: "utf8" });
  return JSON.parse(raw);
}

function checkFontFallbacks(fonts, allowList) {
  const bad = [];
  for (const font of fonts) {
    const lower = font.name.toLowerCase();
    const denied = DEFAULT_FALLBACK_DENY.find((token) => lower.includes(token));
    if (denied && !allowList.some((allowed) => lower.includes(allowed))) {
      bad.push({ name: font.name, embedded: font.embedded, matchedRule: denied });
    }
  }
  return bad;
}

function writeMarkdownReport(outDir, summary) {
  const rows = (summary.pixelParity?.slides ?? [])
    .map((s) => `| ${s.slide} | ${s.mae} | ${s.pctOver32}% | ${s.mae <= summary.maxMae ? "ok" : "FAIL"} |`)
    .join("\n");
  const md = [
    `# PPTX Parity Report`,
    ``,
    `- status: **${summary.ok ? "PASS" : "FAIL"}**`,
    `- project: \`${summary.projectRoot}\``,
    `- pptx: \`${summary.pptxPath}\``,
    `- eot fonts: ${summary.eot.count} (failures: ${summary.eot.failures.length})`,
    `- pdf fonts: ${summary.libreoffice.fonts.length} (unexpected fallbacks: ${summary.libreoffice.unexpectedFallbacks.length})`,
    `- degradations: ${summary.export.degradations.length}, skippedFonts: ${summary.export.skippedFonts.length}`,
    summary.failures.length ? `\n## Failures\n${summary.failures.map((f) => `- ${f}`).join("\n")}` : "",
    rows
      ? `\n## Pixel Parity (max MAE ${summary.maxMae})\n| Slide | RGB MAE | Pixels > 32 | Status |\n|---:|---:|---:|---|\n${rows}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  fs.writeFileSync(path.join(outDir, "report.md"), md + "\n");
}

function parseBundledFonts(fontsCssPath) {
  const css = fs.readFileSync(fontsCssPath, "utf8");
  const families = new Map();
  for (const match of css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)) {
    const block = match[1] ?? "";
    const fam = /font-family:\s*(?:"([^"]+)"|'([^']+)'|([^;]+))\s*;/.exec(block);
    const src = /src:\s*url\(["']?([^"')]+)["']?\)/.exec(block);
    if (!fam || !src?.[1]) continue;
    const family = String(fam[1] ?? fam[2] ?? fam[3] ?? "").trim();
    const file = path.resolve(path.dirname(fontsCssPath), src[1].trim());
    if (!family || !fs.existsSync(file)) continue;
    const weight = Number(/font-weight:\s*(\d+)/.exec(block)?.[1] ?? 400);
    const style = /font-style:\s*italic\b/i.test(block) ? "italic" : undefined;
    const list = families.get(family) ?? [];
    list.push({ weight, file, ...(style ? { style } : {}) });
    families.set(family, list);
  }
  return families;
}

async function runExport(opts, projectRoot, outDir) {
  if (opts.pptx) {
    const data = fs.readFileSync(opts.pptx);
    return { pptxPath: opts.pptx, data, ok: true, nativeCoverage: 1, degradations: [], skippedFonts: [] };
  }
  const project = loadProject(projectRoot);
  const fontsCss = path.join(REPO_ROOT, "apps/native-web/public/fonts.css");
  const fontsDir = path.join(REPO_ROOT, "apps/native-web/public/fonts");
  const families = fs.existsSync(fontsCss) ? parseBundledFonts(fontsCss) : new Map();
  const used = collectUsedText(project);
  const needsEmbed = [...used.families].some((f) => families.has(f));
  const exported = await exportProjectToPptx(project, needsEmbed ? { embedFonts: { fontsDir, families } } : undefined);
  const pptxPath = path.join(outDir, "deck.pptx");
  fs.writeFileSync(pptxPath, exported.data);
  fs.writeFileSync(path.join(outDir, "export-report.json"), JSON.stringify(exported.report, null, 2));
  return {
    pptxPath,
    data: exported.data,
    ok: exported.report.ok,
    nativeCoverage: exported.report.nativeCoverage,
    degradations: exported.report.degradations ?? [],
    skippedFonts: exported.report.skippedFonts ?? [],
  };
}

async function runSchemaGate(opts, pptxPath, failures) {
  if (!opts.schema) return null;
  const { validatePptxSchema } = await import("./verify-ooxml.mjs");
  const raw = validatePptxSchema([pptxPath]);
  const sigs = [
    ...new Set(raw.results.flatMap((r) => r.errors.map((e) => `${e.id} | ${e.errorType} | ${e.description}`))),
  ].sort();
  const allowed =
    opts.schemaBaseline && fs.existsSync(opts.schemaBaseline)
      ? new Set(JSON.parse(fs.readFileSync(opts.schemaBaseline, "utf8")).allowedSignatures ?? [])
      : new Set();
  const newSigs = sigs.filter((s) => !allowed.has(s));
  if (newSigs.length) failures.push(`OOXML schema regressions: ${newSigs.length} new signature(s)`);
  return { totalErrors: raw.totalErrors, uniqueErrors: sigs.length, newSignatures: newSigs };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = opts.out || path.join(REPO_ROOT, "output/qa-pptx-parity", stamp);
  fs.mkdirSync(outDir, { recursive: true });
  const missingTools = ["soffice", "pdffonts", "pdftoppm"].filter((t) => !cmdExists(t));
  if (missingTools.length) {
    const msg = `missing required CLI tools: ${missingTools.join(", ")}`;
    if (opts.requireTools) throw new Error(msg);
    console.log(JSON.stringify({ ok: true, skipped: true, reason: msg }));
    return;
  }

  let tempProbe = "";
  const projectRoot =
    opts.project ||
    ((tempProbe = fs.mkdtempSync(path.join(os.tmpdir(), "pptx-parity-probe-"))), writeCleanRoomParityProbe(tempProbe));
  const failures = [];
  try {
    const pageCount = loadProject(projectRoot).pages.length;
    const exp = await runExport(opts, projectRoot, outDir);
    if (!exp.ok) failures.push("export report.ok is false");
    if (exp.nativeCoverage !== 1) failures.push(`nativeCoverage=${exp.nativeCoverage} (expected 1)`);
    if (exp.degradations.length) failures.push(`degradations=${exp.degradations.length}`);
    if (exp.skippedFonts.length) failures.push(`skippedFonts=${exp.skippedFonts.map((f) => f.typeface).join(", ")}`);

    const eot = await auditEotFonts(exp.data);
    failures.push(...eot.failures);
    const lo = renderWithLibreOffice(exp.pptxPath, outDir);
    if (lo.pngs.length !== pageCount)
      failures.push(`LibreOffice rendered ${lo.pngs.length} pages, expected ${pageCount}`);
    const unexpectedFallbacks = checkFontFallbacks(lo.fonts, opts.allowFallback);
    for (const bad of unexpectedFallbacks)
      failures.push(`unexpected PDF fallback font: ${bad.name} (emb=${bad.embedded})`);

    const pixelParity = await runPixelParity(opts, projectRoot, pageCount, lo.pngs, outDir, failures);
    const schema = await runSchemaGate(opts, exp.pptxPath, failures);
    const summary = {
      ok: failures.length === 0,
      evidenceDir: outDir,
      projectRoot: tempProbe ? "<built-in clean-room probe>" : projectRoot,
      pptxPath: exp.pptxPath,
      pageCount,
      maxMae: opts.maxMae,
      export: {
        ok: exp.ok,
        nativeCoverage: exp.nativeCoverage,
        degradations: exp.degradations,
        skippedFonts: exp.skippedFonts,
      },
      eot,
      libreoffice: {
        pdfPath: lo.pdfPath,
        pageCount: lo.pngs.length,
        fonts: lo.fonts.map((f) => ({ name: f.name, embedded: f.embedded })),
        unexpectedFallbacks,
      },
      pixelParity,
      schema,
      failures,
    };
    fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(summary, null, 2) + "\n");
    writeMarkdownReport(outDir, summary);
    console.log(
      JSON.stringify(
        {
          ok: summary.ok,
          evidenceDir: outDir,
          pageCount,
          eotFonts: eot.count,
          pdfFonts: lo.fonts.length,
          unexpectedFallbacks,
          maxSlideMae: pixelParity?.maxSlideMae ?? null,
          schema,
          failures,
        },
        null,
        2,
      ),
    );
    if (!summary.ok) process.exit(1);
  } finally {
    if (tempProbe) fs.rmSync(tempProbe, { recursive: true, force: true });
  }
}

async function runPixelParity(opts, projectRoot, pageCount, loPngs, outDir, failures) {
  if (opts.skipBrowser) return { skipped: true, reason: "--skip-browser" };
  const browser = await renderWithBrowser(projectRoot, pageCount, outDir);
  if (browser.skipped) return { skipped: true, reason: browser.reason };
  if (browser.pngs.length !== loPngs.length) {
    failures.push(`page count mismatch browser=${browser.pngs.length} libreoffice=${loPngs.length}`);
    return { skipped: false, slides: [] };
  }
  const hasPil = spawnSync("python3", ["-c", "import PIL"], { stdio: "ignore" }).status === 0;
  if (!hasPil) return { skipped: true, reason: "python3 Pillow not installed" };
  const slides = comparePngPairs(browser.pngs, loPngs, path.join(outDir, "diff"));
  const maxSlideMae = Math.max(0, ...slides.map((s) => s.mae));
  for (const slide of slides) {
    if (slide.mae > opts.maxMae) failures.push(`slide ${slide.slide} RGB MAE ${slide.mae} > ${opts.maxMae}`);
  }
  return { skipped: false, maxSlideMae, slides };
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
