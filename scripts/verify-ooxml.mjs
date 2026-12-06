#!/usr/bin/env node
/**
 * 封装微软官方 DocumentFormat.OpenXml 严格 Schema 校验器。
 * 首次运行会将产物构建到 gitignored 的 `.runtime/ooxml-validator/` 并复用。
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT_FILE = path.join(REPO_ROOT, "scripts/ooxml-validator/OoxmlValidator.csproj");
const SOURCE_FILE = path.join(REPO_ROOT, "scripts/ooxml-validator/Program.cs");
const BUILT_DLL = path.join(REPO_ROOT, ".runtime/ooxml-validator/bin/Release/OoxmlValidator.dll");

function hasDotnet() {
  const probe = spawnSync("dotnet", ["--version"], { encoding: "utf8" });
  return probe.status === 0;
}

function needsBuild() {
  if (!fs.existsSync(BUILT_DLL)) return true;
  const binMtime = fs.statSync(BUILT_DLL).mtimeMs;
  return fs.statSync(PROJECT_FILE).mtimeMs > binMtime || fs.statSync(SOURCE_FILE).mtimeMs > binMtime;
}

function parseArgs(argv) {
  let version = "Microsoft365";
  let allowMissingDotnet = false;
  let baselinePath = "";
  let recordBaseline = false;
  const files = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version") version = argv[++i] ?? "Microsoft365";
    else if (arg === "--allow-missing-dotnet") allowMissingDotnet = true;
    else if (arg === "--baseline") baselinePath = argv[++i] ?? "";
    else if (arg === "--record-baseline") recordBaseline = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/verify-ooxml.mjs [--version Office2016|Office2019|Microsoft365] [--baseline <json>] [--record-baseline] [--allow-missing-dotnet] <file.pptx>...",
      );
      process.exit(0);
    } else {
      files.push(path.resolve(arg));
    }
  }
  return { version, allowMissingDotnet, baselinePath, recordBaseline, files };
}

function signatureOf(err) {
  return `${err.id} | ${err.errorType} | ${err.description}`;
}

export function validatePptxSchema(files, { version = "Microsoft365" } = {}) {
  if (!hasDotnet()) {
    throw new Error("dotnet SDK not found in PATH; install .NET 10 SDK to run OpenXmlValidator");
  }
  if (needsBuild()) {
    execFileSync("dotnet", ["build", PROJECT_FILE, "-c", "Release", "--nologo", "-v", "quiet"], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  const run = spawnSync("dotnet", [BUILT_DLL, "--version", version, ...files], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const text = (run.stdout || "").trim();
  if (!text) {
    throw new Error(`OoxmlValidator produced no output (exit ${run.status}): ${run.stderr}`);
  }
  return JSON.parse(text);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.files.length) {
    console.error("verify-ooxml: provide at least one .pptx path");
    process.exit(2);
  }
  if (!hasDotnet()) {
    if (opts.allowMissingDotnet) {
      console.log(JSON.stringify({ ok: true, skipped: true, reason: "dotnet unavailable" }));
      return;
    }
    console.error("verify-ooxml: dotnet SDK is required");
    process.exit(1);
  }
  const report = validatePptxSchema(opts.files, { version: opts.version });
  const uniqueSignatures = [
    ...new Set(report.results.flatMap((row) => row.errors.map((err) => signatureOf(err)))),
  ].sort();

  if (opts.recordBaseline && opts.baselinePath) {
    fs.mkdirSync(path.dirname(path.resolve(opts.baselinePath)), { recursive: true });
    fs.writeFileSync(
      path.resolve(opts.baselinePath),
      JSON.stringify({ version: report.version, allowedSignatures: uniqueSignatures }, null, 2) + "\n",
    );
    console.log(`Recorded ${uniqueSignatures.length} unique OOXML signatures to ${opts.baselinePath}`);
    return;
  }

  let newSignatures = uniqueSignatures;
  if (opts.baselinePath && fs.existsSync(path.resolve(opts.baselinePath))) {
    const baseline = JSON.parse(fs.readFileSync(path.resolve(opts.baselinePath), "utf8"));
    const allowed = new Set(baseline.allowedSignatures ?? []);
    newSignatures = uniqueSignatures.filter((sig) => !allowed.has(sig));
  }

  const summary = {
    version: report.version,
    ok: opts.baselinePath ? newSignatures.length === 0 : report.ok,
    totalErrors: report.totalErrors,
    uniqueErrorCount: uniqueSignatures.length,
    newSignatureCount: newSignatures.length,
    newSignatures,
    files: report.results.map((r) => ({ file: r.file, ok: r.ok, errorCount: r.errorCount })),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
