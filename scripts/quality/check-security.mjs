import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./source-files.mjs";
import { evaluateAdvisories, formatSecuritySummaryMarkdown } from "./security-policy.mjs";

const result = spawnSync("npm", ["audit", "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
if (result.error) throw result.error;
const report = JSON.parse(result.stdout);
if (report.error) throw new Error(`Dependency advisory service failed: ${report.error.code}`);

const findings = [];
for (const [name, value] of Object.entries(report.vulnerabilities ?? {})) {
  const nodes = Array.isArray(value.nodes) ? value.nodes : [];
  for (const advisory of value.via) {
    if (typeof advisory !== "object") continue;
    findings.push({ name, severity: advisory.severity, url: advisory.url, range: advisory.range, nodes });
  }
}
findings.sort((a, b) => `${a.name} ${a.url}`.localeCompare(`${b.name} ${b.url}`));

const baselineFile = path.join(ROOT, "config/security-baseline.json");
if (process.argv.includes("--record-baseline")) {
  mkdirSync(path.dirname(baselineFile), { recursive: true });
  const expires = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const recordedFindings = findings.map(({ name, severity, url, range }) => ({ name, severity, url, range }));
  writeFileSync(
    baselineFile,
    `${JSON.stringify(
      {
        version: 1,
        reviewedAt: new Date().toISOString().slice(0, 10),
        expires,
        rationale:
          "Remaining advisories were reviewed and accepted temporarily pending upstream compatibility upgrades. PR gate blocks critical and unaccepted high findings and warns on moderate/low or expiry; scheduled monitor fails on any unaccepted finding or expiry.",
        findings: recordedFindings,
      },
      null,
      2,
    )}\n`,
  );
}

const mode = process.argv.includes("--monitor") ? "monitor" : "gate";
const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
const { expiry, failures, warnings } = evaluateAdvisories({ findings, baseline, mode });

mkdirSync(path.join(ROOT, "output/quality"), { recursive: true });
writeFileSync(
  path.join(ROOT, "output/quality/security.json"),
  `${JSON.stringify({ mode, summary: report.metadata.vulnerabilities, expiry, findings, warnings, failures }, null, 2)}\n`,
);

for (const item of warnings) console.warn(`[warn] ${item.name}: ${item.severity} ${item.url}`);
for (const item of failures) console.error(`${item.name}: ${item.severity} ${item.url}`);

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    formatSecuritySummaryMarkdown({
      mode,
      summary: report.metadata.vulnerabilities,
      failures,
      warnings,
      expiry,
    }),
  );
}

console.log(
  `Security advisories (${mode}): ${report.metadata.vulnerabilities.total} affected packages; ${failures.length} blocking; ${warnings.length} warnings; baseline expires ${expiry.expires}`,
);
process.exitCode = failures.length ? 1 : 0;
