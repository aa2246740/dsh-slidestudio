// 纯函数安全公告策略引擎：将 PR 门禁 (gate)、周期巡检 (monitor) 与发布态暴露面分级解耦。

export const SEVERITY_RANK = Object.freeze({
  info: 0,
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
});

const EXPOSURE_SCOPE_RANK = Object.freeze({
  "dev-only": 1,
  shipped: 2,
  any: 2,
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

function baselineExposureScopeRank(exposure) {
  if (exposure === undefined || exposure === null || exposure === "") return EXPOSURE_SCOPE_RANK.any;
  const key = String(exposure).toLowerCase();
  return key in EXPOSURE_SCOPE_RANK ? EXPOSURE_SCOPE_RANK[key] : -1;
}

function findingExposureRequiredRank(exposure) {
  return String(exposure ?? "").toLowerCase() === "dev-only"
    ? EXPOSURE_SCOPE_RANK["dev-only"]
    : EXPOSURE_SCOPE_RANK.shipped;
}

/**
 * 依据发布态依赖闭包判定单条公告的暴露面：
 * - `shipped`：至少有一个受影响节点落入发布 tarball 闭包
 * - `dev-only`：全部受影响节点可解析且均位于发布闭包之外
 * - `unknown`：缺少节点列表或存在无法解析的节点路径（按 fail-closed 保留）
 */
export function classifyExposure({ nodes = [], shippedPaths = new Set(), resolveNode = (node) => node } = {}) {
  const shippedNodes = [];
  const devNodes = [];
  const unresolvedNodes = [];
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { exposure: "unknown", shippedNodes, devNodes, unresolvedNodes };
  }
  for (const node of nodes) {
    const resolved = resolveNode(node);
    if (!resolved) {
      unresolvedNodes.push(node);
    } else if (shippedPaths.has(resolved)) {
      shippedNodes.push(node);
    } else {
      devNodes.push(node);
    }
  }
  const exposure = shippedNodes.length > 0 ? "shipped" : unresolvedNodes.length > 0 ? "unknown" : "dev-only";
  return { exposure, shippedNodes, devNodes, unresolvedNodes };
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
    const scopeRank = baselineExposureScopeRank(item.exposure);
    if (rank < 0 || scopeRank < 0) continue;
    const list = accepted.get(key) ?? [];
    list.push({ rank, scopeRank });
    accepted.set(key, list);
  }
  return accepted;
}

function summarizeExposures(findings) {
  const counts = { shipped: 0, devOnly: 0, unknown: 0 };
  for (const finding of findings) {
    const exp = String(finding.exposure ?? "unknown").toLowerCase();
    if (exp === "shipped") counts.shipped += 1;
    else if (exp === "dev-only") counts.devOnly += 1;
    else counts.unknown += 1;
  }
  return counts;
}

/**
 * 评估依赖公告与基线有效期。
 * - `gate`（PR/本地门禁）：阻断全部 critical、未接受的 high、以及仅按 `dev-only` 豁免但已升级为 `shipped`/`unknown` 的暴露面回归；
 *   其他未接受 low/moderate 及基线过期仅作告警。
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
    const entries = accepted.get(`${finding.name} ${finding.url}`) ?? [];
    const requiredScopeRank = findingExposureRequiredRank(finding.exposure);
    const covered = entries.some((entry) => rank <= entry.rank && requiredScopeRank <= entry.scopeRank);
    if (covered) continue;

    const exposureEscalated =
      entries.some((entry) => rank <= entry.rank) && !entries.some((entry) => requiredScopeRank <= entry.scopeRank);

    if (effectiveMode === "monitor" || rank >= SEVERITY_RANK.high || exposureEscalated) {
      failures.push(
        exposureEscalated ? { ...finding, reason: `exposure escalated to ${finding.exposure ?? "unknown"}` } : finding,
      );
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

  return {
    mode: effectiveMode,
    expiry,
    exposureSummary: summarizeExposures(findings),
    failures,
    warnings,
  };
}

function formatFindingLine(item) {
  const exposureTag = item.exposure ? ` [${item.exposure}]` : "";
  const reasonTag = item.reason ? ` — ${item.reason}` : "";
  return `- \`${item.name}\` (${item.severity})${exposureTag}: ${item.url}${reasonTag}`;
}

export function formatSecuritySummaryMarkdown({ mode, summary, exposureSummary, failures, warnings, expiry }) {
  const exp = exposureSummary ?? { shipped: 0, devOnly: 0, unknown: 0 };
  const exposureDetail = `shipped: **${exp.shipped}**, dev-only: **${exp.devOnly}**${exp.unknown ? `, unknown: **${exp.unknown}**` : ""}`;
  const lines = [
    `### Security Advisory Check (\`${mode}\`)`,
    "",
    `- Affected packages: **${summary?.total ?? 0}** (critical: ${summary?.critical ?? 0}, high: ${summary?.high ?? 0}, moderate: ${summary?.moderate ?? 0}, low: ${summary?.low ?? 0})`,
    `- Advisory exposure: ${exposureDetail}`,
    `- Baseline expires: \`${expiry.expires}\` (${expiry.expired ? "expired" : `${expiry.daysLeft}d left`})`,
    `- Blocking failures: **${failures.length}** · Warnings: **${warnings.length}**`,
  ];
  if (failures.length) {
    lines.push("", "#### Blocking findings", ...failures.map(formatFindingLine));
  }
  if (warnings.length) {
    lines.push("", "#### Warnings (non-blocking in gate mode)", ...warnings.map(formatFindingLine));
  }
  return `${lines.join("\n")}\n`;
}
