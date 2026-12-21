# Quality and readiness workflow

## Cursor Cloud checklist

Use a trusted, pushed ref. Check Linux, `git rev-parse HEAD` against the
expected full SHA and a clean `git status --porcelain` before starting and
after finishing. Stop on a target mismatch. Use an isolated workspace, no
provider credentials, no real generation and no source edits, commits or pushes.

- Follow the Ubuntu setup in `.github/workflows/ci.yml` with Node 22.19+
  on the 22 line or Node 24.11+ LTS, `npm ci`, `npm run setup:browser` and
  the pinned Playwright Chromium OS dependencies. Verify the browser launches.
- Run `npm run test:tooling`, `npm run verify:secrets`, `npm run verify:no-intranet`,
  `npm run build`, `npm run quality:fast`, `npm run docs:check`, `npm run typecheck`,
  `npm run test:coverage`, `npm run quality:security` and `npm test` (all workspaces).
  Record each exit code and retain the advisory report in `output/quality/security.json`.
- Run `node scripts/native-smoke.mjs` and `npm run native:export-current`.
  For PPTX parity follow the CI job with LibreOffice, Poppler and .NET 10,
  including `npm run verify:pptx-parity -- --require-tools --skip-browser --schema --out output/qa-pptx-parity/ci`.
  That probe covers LibreOffice and OOXML. Report browser checks separately.
- Keep the request ID private. Follow the same run with `cursor_cloud_result`
  through completion. Retain the first failure, workspace pass/fail/skip counts,
  retries, JUnit, coverage and parity evidence when available. Verify the remote
  branch still points to the tested SHA before attributing results to its tip.

## Fast feedback

After editing, run `npm run quality:fast`, `npm run docs:check`, and the affected
Vitest project (`npm run test:quality -- --project <native-web|server|web|plugin>`).
The original Node tests remain authoritative for the existing product surface.
New code uses `*.spec.ts` / `*.spec.mjs` for Vitest; never import a `node:test`
file into Vitest.
Native Vitest files live in `apps/native-web/tests/`, outside the directory
copied by the protected release packager.

`npm run test:list` uses runner-native collection. It imports declarations but
does not execute test bodies, start test HTTP servers, or generate presentations.
Tests create listeners and fixtures inside hooks/test bodies. Tests use ephemeral
loopback ports and their own temporary directories.

`npm run test:coverage` gates each explicitly listed critical interface at 80%
lines, statements, functions and branches. The include list is in
`vitest.config.mjs`. This is **not** whole-product coverage. Expand the include
list when adding a new critical module; do not lower thresholds to pass a change.
The original native editor has much broader Node/browser regression suites.

## Visible historical debt

`config/*-baseline.json` records existing debt rather than excluding entire
directories or disabling rules. Source quality blocks files above 500 nonblank
lines and functions above complexity 20 unless that exact historical exception
exists. Historical exceptions may shrink but not grow. Duplication gates the
absolute cloned line count independently for each of four apps. Dependency use
is measured by Knip; known dynamic-loading false positives are retained in the
report. New findings fail.

Version drift compares dependency declarations across root, all packages, all
apps and the standalone plugin. Existing React 18/19, TypeScript 5/6 and Harness
adapter constraints remain explicit exceptions. Do not flatten incompatible
client dependencies to make a report look clean.

TODO/FIXME/HACK additions must link a ticket, for example
`TODO(OOP-123): ...` or `TODO(https://...): ...`. Existing markers are inventoried.
The label taxonomy is in `config/issue-labels.json`; it is a local specification,
not a claim that remote Feishu/GitHub labels or backlog have been changed.

For a justified baseline change: identify the findings, explain why the change
is unavoidable, get reviewer agreement and edit only those entries. The
`--record-baseline` switches are bootstrap/measurement tools, **not** the normal
fix for a failed gate. Include the debt/exception diff in review.

## Builds, bundles and docs

`npm run build:tracked` builds native and legacy workspaces, retains the last 30
stage timings and uses TypeScript incremental build state. Add `-- --with-plugin`
only when the external Harness client-build adapter is available. The root
lockfile supports `npm ci`; the standalone plugin remains outside npm workspaces.

`npm run quality:bundles` measures gzip bytes for built legacy web and standalone
plugin JS/CSS, reports largest assets and enforces `config/bundle-budgets.json`.
Use `-- --web-only` in a portable environment without the Harness client adapter.
Missing outputs fail rather than silently passing.

`npm run docs:generate` writes the three OpenAPI documents and route tables from
`scripts/quality/api-contracts.mjs`; `npm run docs:check` rejects stale output.
Legacy coverage includes all five documented routes; native and Host cover the
listed critical interfaces, not every internal route. Change the contract with
the handler, and verify actual request/response shapes.

`npm run release:notes -- <base-ref> <head-ref>` writes a local draft from commit
subjects to `output/release-notes.md`. Review it before publishing. It neither
changes release CI nor creates a remote release.

## Security and CI

`npm run quality:security` asks npm's advisory service about dependency metadata.
It sends package names/versions, not credentials or presentation content.
Each finding's installed `nodes` are automatically classified as `shipped`,
`dev-only`, or `unknown` against the single-source production closure in
`scripts/lib/release-bundle.mjs` (shared with `dsh-slidestudio/scripts/release.mjs`).
Accepted findings in `config/security-baseline.json` match by package name and
advisory URL (ignoring upstream `range` wording drift) using severity-rank and
exposure-scope checks so downgrades stay accepted while severity upgrades
(`moderate` to `high`) or exposure escalations (`dev-only` to `shipped`/`unknown`)
re-trigger immediately. In PR `gate` mode (`npm run quality:security`), any
`critical`, unaccepted `high`, or exposure-escalated advisory fails, while
unaccepted `low`/`moderate` findings and expired baselines print visible warnings.
In scheduled `monitor` mode (`npm run quality:security:monitor`, run weekly by
`.github/workflows/ops-sentinel.yml`), any unaccepted advisory or expired baseline
fails the run and publishes a report to the Actions Job Summary without opening
public GitHub issues. See `config/security-baseline.json` for the current reviewed
exceptions.

Renovate is configured to wait seven days before normal dependency updates,
without automerge. Harness/workspace releases require an explicit compatibility
review. Activation and actual update PRs require the maintainer to enable
Renovate. A config file alone is not evidence that update PRs are being created.

The separate `Readiness quality` workflow retains JUnit, duration/retry history,
coverage, advisory, duplication, dependency and bundle reports for 14 days.
Retries are measured, and any retried test makes the quality gate fail even if
the second attempt passes. No blanket quarantine or silent flaky pass is used.
Native/legacy product CI and release CI are unchanged. New workflow/config files
remain local until the maintainer publishes them; remote CI activation and
branch protection need separate authorization.
