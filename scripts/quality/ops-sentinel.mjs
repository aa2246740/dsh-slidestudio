#!/usr/bin/env node
/**
 * ops-sentinel — evaluate config/alert-rules.json and deliver failures via
 * GitHub Actions Job Summary (and non-zero exit code for native run alerts),
 * without creating public GitHub Issues.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./source-files.mjs";
import { baselineExpiryStatus } from "./security-policy.mjs";

const rules = JSON.parse(readFileSync(path.join(ROOT, "config/alert-rules.json"), "utf8")).rules;

function tailOutput(text, maxLines = 30) {
  const lines = String(text ?? "")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  return lines.slice(-maxLines).join("\n");
}

function evaluateBaselineExpiry() {
  const file = path.join(ROOT, "config/security-baseline.json");
  const baseline = JSON.parse(readFileSync(file, "utf8"));
  const status = baselineExpiryStatus(baseline);
  if (status.expired) return { detail: `security baseline expired on ${status.expires}`, tail: "" };
  if (status.expiringSoon) {
    return { detail: `security baseline expires ${status.expires} (${status.daysLeft}d left)`, tail: "" };
  }
  return null;
}

function evaluate(rule) {
  if (rule.check === "baseline-expiry") return evaluateBaselineExpiry();
  const childEnv = { ...process.env };
  delete childEnv.GITHUB_STEP_SUMMARY;
  const result = spawnSync("npm", ["run", rule.check], { cwd: ROOT, encoding: "utf8", env: childEnv });
  if (result.status === 0) return null;
  const combined = [result.stdout, result.stderr].filter(Boolean).join("\n");
  return { detail: `${rule.check} exited ${result.status}`, tail: tailOutput(combined) };
}

function writeSummary(alerts) {
  const lines = [
    "## Ops Sentinel Report",
    "",
    `- Rules evaluated: **${rules.length}**`,
    `- Fired alerts: **${alerts.length}**`,
  ];
  for (const { rule, detail, tail } of alerts) {
    lines.push("", `### \`${rule.id}\` (${rule.check})`, "", detail);
    if (tail) lines.push("", "```text", tail, "```");
  }
  const markdown = `${lines.join("\n")}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
  return markdown;
}

const alerts = [];
for (const rule of rules) {
  if (rule.notifier !== "job-summary") throw new Error(`unknown notifier ${rule.notifier}`);
  const outcome = evaluate(rule);
  if (!outcome) continue;
  alerts.push({ rule, ...outcome });
  console.error(`[ops-sentinel] ${rule.id} fired: ${outcome.detail}`);
  if (outcome.tail) console.error(outcome.tail);
}

writeSummary(alerts);
console.log(`[ops-sentinel] ${rules.length} rules evaluated, ${alerts.length} alert(s) fired`);
process.exitCode = alerts.length > 0 ? 1 : 0;
