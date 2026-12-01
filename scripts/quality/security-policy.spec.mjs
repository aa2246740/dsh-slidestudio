import { describe, expect, it } from "vitest";
import {
  baselineExpiryStatus,
  classifyExposure,
  evaluateAdvisories,
  formatSecuritySummaryMarkdown,
} from "./security-policy.mjs";

const BASELINE = {
  version: 1,
  reviewedAt: "2026-12-01",
  expires: "2026-12-31",
  findings: [
    {
      name: "glob",
      severity: "moderate",
      url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
      range: ">=9.0.0 <=14.0.1",
    },
    {
      name: "image-size",
      severity: "high",
      url: "https://github.com/advisories/GHSA-5p2g-fcmc-qvqq",
      range: ">=1.2.0 <=2.0.2",
    },
  ],
};

const NOW_ACTIVE = new Date("2026-12-10T12:00:00Z");
const NOW_EXPIRED = new Date("2027-01-01T00:00:01Z");

describe("security advisory policy (gate vs monitor)", () => {
  it("ignores upstream range string drift for an already accepted advisory", () => {
    const findings = [
      {
        name: "glob",
        severity: "moderate",
        url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
        range: ">=9.0.0 <13.0.7",
      },
    ];
    for (const mode of ["gate", "monitor"]) {
      const result = evaluateAdvisories({ findings, baseline: BASELINE, now: NOW_ACTIVE, mode });
      expect(result.failures).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
  });

  it("accepts severity downgrades without false failures", () => {
    const findings = [
      {
        name: "image-size",
        severity: "moderate",
        url: "https://github.com/advisories/GHSA-5p2g-fcmc-qvqq",
        range: ">=1.2.0 <=2.0.2",
      },
    ];
    for (const mode of ["gate", "monitor"]) {
      const result = evaluateAdvisories({ findings, baseline: BASELINE, now: NOW_ACTIVE, mode });
      expect(result.failures).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
  });

  it("re-triggers on severity upgrades (moderate -> high) in both modes", () => {
    const findings = [
      {
        name: "glob",
        severity: "high",
        url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
        range: ">=9.0.0 <13.0.7",
      },
    ];
    for (const mode of ["gate", "monitor"]) {
      const result = evaluateAdvisories({ findings, baseline: BASELINE, now: NOW_ACTIVE, mode });
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].name).toBe("glob");
    }
  });

  it("warns on new unaccepted moderate/low in gate mode and fails in monitor mode", () => {
    const findings = [
      {
        name: "glob",
        severity: "moderate",
        url: "https://github.com/advisories/GHSA-qxr8-q827-836c",
        range: ">=13.0.5 <=14.0.5",
      },
    ];
    const gate = evaluateAdvisories({ findings, baseline: BASELINE, now: NOW_ACTIVE, mode: "gate" });
    expect(gate.failures).toEqual([]);
    expect(gate.warnings).toHaveLength(1);

    const monitor = evaluateAdvisories({ findings, baseline: BASELINE, now: NOW_ACTIVE, mode: "monitor" });
    expect(monitor.failures).toHaveLength(1);
    expect(monitor.warnings).toEqual([]);
  });

  it("always fails on critical findings even if listed in baseline", () => {
    const baselineWithCritical = {
      ...BASELINE,
      findings: [
        ...BASELINE.findings,
        { name: "bad-pkg", severity: "critical", url: "https://github.com/advisories/GHSA-xxxx-xxxx-xxxx" },
      ],
    };
    const findings = [
      { name: "bad-pkg", severity: "critical", url: "https://github.com/advisories/GHSA-xxxx-xxxx-xxxx" },
    ];
    for (const mode of ["gate", "monitor"]) {
      const result = evaluateAdvisories({ findings, baseline: baselineWithCritical, now: NOW_ACTIVE, mode });
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0].severity).toBe("critical");
    }
  });

  it("warns on expired baseline in gate mode and fails in monitor mode", () => {
    const gate = evaluateAdvisories({ findings: [], baseline: BASELINE, now: NOW_EXPIRED, mode: "gate" });
    expect(gate.failures).toEqual([]);
    expect(gate.warnings).toEqual([
      { name: "baseline", severity: "expired", url: "Renew only after a real security review" },
    ]);

    const monitor = evaluateAdvisories({ findings: [], baseline: BASELINE, now: NOW_EXPIRED, mode: "monitor" });
    expect(monitor.failures).toEqual([
      { name: "baseline", severity: "expired", url: "Renew only after a real security review" },
    ]);
  });

  it("flags expiring-soon baselines within 7 days and fails closed on missing expiry", () => {
    const soon = baselineExpiryStatus(BASELINE, new Date("2026-12-26T12:00:00Z"));
    expect(soon.expired).toBe(false);
    expect(soon.expiringSoon).toBe(true);

    const invalid = baselineExpiryStatus({}, NOW_ACTIVE);
    expect(invalid.expired).toBe(true);
  });

  it("fails closed on unknown or misspelled severity in both baseline and findings", () => {
    const typoBaseline = {
      ...BASELINE,
      findings: [{ name: "image-size", severity: "hgih", url: "https://github.com/advisories/GHSA-5p2g-fcmc-qvqq" }],
    };
    const highFinding = [
      { name: "image-size", severity: "high", url: "https://github.com/advisories/GHSA-5p2g-fcmc-qvqq" },
    ];
    for (const mode of ["gate", "monitor"]) {
      expect(
        evaluateAdvisories({ findings: highFinding, baseline: typoBaseline, now: NOW_ACTIVE, mode }).failures,
      ).toHaveLength(1);
    }

    const unknownFinding = [{ name: "weird-pkg", severity: "urgent", url: "https://github.com/advisories/GHSA-0000" }];
    expect(
      evaluateAdvisories({ findings: unknownFinding, baseline: BASELINE, now: NOW_ACTIVE, mode: "gate" }).failures,
    ).toHaveLength(1);
  });

  it("classifies shipped, dev-only, mixed, and unresolved nodes conservatively", () => {
    const shippedPaths = new Set(["/repo/node_modules/pptxgenjs", "/repo/node_modules/image-size"]);
    const resolveNode = (n) => (n.includes("missing") ? null : `/repo/${n}`);

    expect(classifyExposure({ nodes: ["node_modules/image-size"], shippedPaths, resolveNode })).toEqual({
      exposure: "shipped",
      shippedNodes: ["node_modules/image-size"],
      devNodes: [],
      unresolvedNodes: [],
    });

    expect(
      classifyExposure({ nodes: ["node_modules/eslint", "node_modules/image-size"], shippedPaths, resolveNode }),
    ).toEqual({
      exposure: "shipped",
      shippedNodes: ["node_modules/image-size"],
      devNodes: ["node_modules/eslint"],
      unresolvedNodes: [],
    });

    expect(classifyExposure({ nodes: ["node_modules/eslint"], shippedPaths, resolveNode })).toEqual({
      exposure: "dev-only",
      shippedNodes: [],
      devNodes: ["node_modules/eslint"],
      unresolvedNodes: [],
    });

    expect(classifyExposure({ nodes: ["node_modules/missing"], shippedPaths, resolveNode }).exposure).toBe("unknown");
    expect(classifyExposure({ nodes: [], shippedPaths, resolveNode }).exposure).toBe("unknown");
  });

  it("blocks exposure escalations when a dev-only baseline finding becomes shipped or unknown", () => {
    const devOnlyBaseline = {
      ...BASELINE,
      findings: [
        {
          name: "glob",
          severity: "moderate",
          exposure: "dev-only",
          url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
        },
      ],
    };

    const stillDevOnly = [
      {
        name: "glob",
        severity: "moderate",
        exposure: "dev-only",
        url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
      },
    ];
    expect(
      evaluateAdvisories({ findings: stillDevOnly, baseline: devOnlyBaseline, now: NOW_ACTIVE, mode: "gate" }).failures,
    ).toEqual([]);

    for (const escalatedExposure of ["shipped", "unknown"]) {
      const escalated = [
        {
          name: "glob",
          severity: "moderate",
          exposure: escalatedExposure,
          url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
        },
      ];
      for (const mode of ["gate", "monitor"]) {
        const res = evaluateAdvisories({ findings: escalated, baseline: devOnlyBaseline, now: NOW_ACTIVE, mode });
        expect(res.failures).toHaveLength(1);
        expect(res.failures[0].reason).toContain(`exposure escalated to ${escalatedExposure}`);
      }
    }

    const typoExposureBaseline = {
      ...BASELINE,
      findings: [
        {
          name: "glob",
          severity: "moderate",
          exposure: "devonly",
          url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
        },
      ],
    };
    const monitorRes = evaluateAdvisories({
      findings: stillDevOnly,
      baseline: typoExposureBaseline,
      now: NOW_ACTIVE,
      mode: "monitor",
    });
    expect(monitorRes.failures).toHaveLength(1);
  });

  it("formats exposure summary and tags in Job Summary markdown", () => {
    const md = formatSecuritySummaryMarkdown({
      mode: "gate",
      summary: { total: 4, critical: 0, high: 0, moderate: 3, low: 1 },
      exposureSummary: { shipped: 0, devOnly: 4, unknown: 0 },
      failures: [
        {
          name: "glob",
          severity: "moderate",
          exposure: "shipped",
          url: "https://github.com/advisories/GHSA-3g3m-2fjr-6pw4",
          reason: "exposure escalated to shipped",
        },
      ],
      warnings: [],
      expiry: { expires: "2026-12-31", daysLeft: 20, expired: false },
    });
    expect(md).toContain("shipped: **0**, dev-only: **4**");
    expect(md).toContain("`glob` (moderate) [shipped]");
    expect(md).toContain("exposure escalated to shipped");
  });
});
