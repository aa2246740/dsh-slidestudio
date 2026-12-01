// 纯函数安全公告策略引擎：将 PR 门禁 (gate) 与周期巡检 (monitor) 解耦。

export const SEVERITY_RANK = Object.freeze({
  info: 0,
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
});

const DAY_MS = 86400000;

export function severityRank(level) {
  const key = String(level ?? "").toLowerCase();
  return key in SEVERITY_RANK ? SEVERITY_RANK[key] : SEVERITY_RANK.critical;
}

function baselineSeverityRank(level) {
  const key = String(level ?? "").toLowerCase();
  return key in SEVERITY_RANK ? SEVERITY_RANK[key] : -1;
}

export function baselineExpiryStatus(baseline, now = new Date(), warnDays = 7) {
  const expires = typeof baseline?.expires === "string" ? baseline.expires.trim() : "";
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(expires) ? Date.parse(`${expires}T23:59:59Z`) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    return { expires: expires || "missing", msLeft: -1, daysLeft: -1, expired: true, expiringSoon: false };
  }
  const msLeft = parsed - now.getTime();
  const daysLeft = Math.ceil(msLeft / DAY_MS);
  return {
    expires,
    msLeft,
    daysLeft,
    expired: msLeft < 0,
    expiringSoon: msLeft >= 0 && msLeft <= warnDays * DAY_MS,
  };
}

function buildAcceptedMap(baseline) {
  const accepted = new Map();
  for (const item of baseline?.findings ?? []) {
    const key = `${item.name} ${item.url}`;
    const rank = baselineSeverityRank(item.severity);
    if (rank < 0) continue;
    const prev = accepted.get(key);
    if (prev === undefined || rank > prev) accepted.set(key, rank);
  }
  return accepted;
}

/**
 * 评估依赖公告与基线有效期。
 * - `gate`（PR/本地门禁）：阻断全部 critical 与未接受的 high；未接受的 low/moderate 及过期仅作告警。
 * - `monitor`（周期巡检）：阻断全部未接受公告（含 low/moderate）以及过期基线。
 */
export function evaluateAdvisories({ findings = [], baseline = {}, now = new Date(), mode = "gate" } = {}) {
  const effectiveMode = mode === "monitor" ? "monitor" : "gate";
  const accepted = buildAcceptedMap(baseline);
  const failures = [];
  const warnings = [];

  for (const finding of findings) {
    const rank = severityRank(finding.severity);
    if (rank >= SEVERITY_RANK.critical) {
      failures.push(finding);
      continue;
    }
    const acceptedRank = accepted.get(`${finding.name} ${finding.url}`);
    if (acceptedRank !== undefined && rank <= acceptedRank) continue;

    if (effectiveMode === "monitor" || rank >= SEVERITY_RANK.high) {
      failures.push(finding);
    } else {
      warnings.push(finding);
    }
  }

  const expiry = baselineExpiryStatus(baseline, now);
  if (expiry.expired) {
    const notice = {
      name: "baseline",
      severity: "expired",
      url: "Renew only after a real security review",
    };
    if (effectiveMode === "monitor") failures.push(notice);
    else warnings.push(notice);
  }

  return { mode: effectiveMode, expiry, failures, warnings };
}

export function formatSecuritySummaryMarkdown({ mode, summary, failures, warnings, expiry }) {
  const lines = [
    `### Security Advisory Check (\`${mode}\`)`,
    "",
    `- Affected packages: **${summary?.total ?? 0}** (critical: ${summary?.critical ?? 0}, high: ${summary?.high ?? 0}, moderate: ${summary?.moderate ?? 0}, low: ${summary?.low ?? 0})`,
    `- Baseline expires: \`${expiry.expires}\` (${expiry.expired ? "expired" : `${expiry.daysLeft}d left`})`,
    `- Blocking failures: **${failures.length}** · Warnings: **${warnings.length}**`,
  ];
  if (failures.length) {
    lines.push(
      "",
      "#### Blocking findings",
      ...failures.map((item) => `- \`${item.name}\` (${item.severity}): ${item.url}`),
    );
  }
  if (warnings.length) {
    lines.push(
      "",
      "#### Warnings (non-blocking in gate mode)",
      ...warnings.map((item) => `- \`${item.name}\` (${item.severity}): ${item.url}`),
    );
  }
  return `${lines.join("\n")}\n`;
}
