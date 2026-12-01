#!/usr/bin/env node
/** Verify the repository-owned Pi dependency. Never installs or edits user auth. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED = "1.7.0";
const packageFile = path.join(ROOT, "node_modules", "@earendil-works", "pi-coding-agent", "package.json");
const packageDir = path.dirname(packageFile);
const nodeVersion = process.versions.node;
const [major, minor] = nodeVersion.split(".").map(Number);
const nodeReady = major > 22 || (major === 22 && minor >= 19);
let installed = "";
let manifestBin = "";
try {
  const pkg = JSON.parse(fs.readFileSync(packageFile, "utf8"));
  installed = pkg.version || "";
  manifestBin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.pi || "";
} catch {
  // Keep empty defaults when package.json cannot be read.
}
const bin =
  [
    manifestBin ? path.join(packageDir, manifestBin) : "",
    path.join(packageDir, "dist", "bundle", "cli.js"),
    path.join(packageDir, "dist", "cli.js"),
  ].find((candidate) => candidate && fs.existsSync(candidate)) || path.join(packageDir, "dist", "bundle", "cli.js");
const versionProbe = fs.existsSync(bin)
  ? spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 10_000 })
  : undefined;
const ok = Boolean(
  nodeReady &&
  installed === EXPECTED &&
  versionProbe?.status === 0 &&
  String(versionProbe.stdout || versionProbe.stderr).includes(EXPECTED),
);
const report = {
  ok,
  expectedVersion: EXPECTED,
  installedVersion: installed || null,
  binary: fs.existsSync(bin) ? bin : null,
  binaryVersion: String(versionProbe?.stdout || versionProbe?.stderr || "").trim() || null,
  nodeVersion,
  nodeReady,
  authTouched: false,
  networkUsed: false,
};
console.log(JSON.stringify(report, null, 2));
process.exitCode = ok ? 0 : 1;
