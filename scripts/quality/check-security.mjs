import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveShippedDependencyClosure } from "../lib/release-bundle.mjs";
import { ROOT } from "./source-files.mjs";
import { classifyExposure, evaluateAdvisories, formatSecuritySummaryMarkdown } from "./security-policy.mjs";

const result = spawnSync("npm", ["audit", "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
if (result.error) throw result.error;
const report = JSON.parse(result.stdout);
if (report.error) throw new Error(`Dependency advisory service failed: ${report.error.code}`);

const shippedClosure = resolveShippedDependencyClosure(ROOT);
const resolveInstalledNode = (nodePath) => {
  const abs = path.resolve(ROOT, nodePath);
  return existsSync(abs) ? realpathSync(abs) : null;
};

const findings = [];
for (const [name, value] of Object.entries(report.vulnerabilities ?? {})) {
  const nodes = Array.isArray(value.nodes) ? value.nodes : [];
  const { exposure, shippedNodes, devNodes, unresolvedNodes } = classifyExposure({
    nodes,
    shippedPaths: shippedClosure.realPaths,
    resolveNode: resolveInstalledNode,
  });
  for (const advisory of value.via) {
    if (typeof advisory !== "object") continue;
    findings.push({
      name,
      severity: advisory.severity,
      exposure,
      url: advisory.url,
      range: advisory.range,
      nodes,
      shippedNodes,
      devNodes,
      unresolvedNodes,
    });
  }
}
findings.sort((a, b) => `${a.name} ${a.url}`.localeCompare(`${b.name} ${b.url}`));

const baselineFile = path.join(ROOT, "config/security-baseline.json");
if (process.argv.includes("--record-baseline")) {
  mkdirSync(path.dirname(baselineFile), { recursive: true });
  const expires = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const recordedFindings = findings.map(({ name, severity, exposure, url, range }) => ({
    name,
    severity,
    exposure,
    url,
    range,
  }));
  writeFileSync(
    baselineFile,
    `${JSON.stringify(
      {
        version: 1,
        reviewedAt: new Date().toISOString().slice(0, 10),
        expires,
        rationale:
          "Remaining advisories were reviewed and accepted temporarily pending upstream compatibility upgrades. Exposure (shipped vs dev-only) is computed automatically from scripts/lib/release-bundle.mjs; PR gate blocks critical, unaccepted high, and dev-only-to-shipped exposure escalations.",
        findings: recordedFindings,
      },
      null,
      2,
    )}\n`,
  );
}

const mode = process.argv.includes("--monitor") ? "monitor" : "gate";
const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
const { expiry, exposureSummary, failures, warnings } = evaluateAdvisories({ findings, baseline, mode });

mkdirSync(path.join(ROOT, "output/quality"), { recursive: true });
writeFileSync(
  path.join(ROOT, "output/quality/security.json"),
  `${JSON.stringify(
    {
      mode,
      shippedPackageCount: shippedClosure.packages.length,
      summary: report.metadata.vulnerabilities,
      exposureSummary,
      expiry,
      findings,
      warnings,
      failures,
    },
    null,
    2,
  )}\n`,
);

for (const item of warnings) {
  const tag = item.exposure ? ` [${item.exposure}]` : "";
  console.warn(`[warn] ${item.name}: ${item.severity}${tag} ${item.url}`);
}
for (const item of failures) {
  const tag = item.exposure ? ` [${item.exposure}]` : "";
  const reason = item.reason ? ` (${item.reason})` : "";
  console.error(`${item.name}: ${item.severity}${tag} ${item.url}${reason}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    formatSecuritySummaryMarkdown({
      mode,
      summary: report.metadata.vulnerabilities,
      exposureSummary,
      failures,
      warnings,
      expiry,
    }),
  );
}

console.log(
  `Security advisories (${mode}): ${report.metadata.vulnerabilities.total} affected packages; shipped=${exposureSummary.shipped}, dev-only=${exposureSummary.devOnly}${exposureSummary.unknown ? `, unknown=${exposureSummary.unknown}` : ""}; ${failures.length} blocking; ${warnings.length} warnings; baseline expires ${expiry.expires}`,
);
process.exitCode = failures.length ? 1 : 0;
