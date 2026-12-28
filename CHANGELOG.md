# Changelog

## 0.4.2 — 2026-12-28

- DeepSeek Harness 0.4.0-rc.1 compatibility (`dsh-slidestudio`): `engines.dsh` and the `@deepseek-ai/dsh` peer add `>=0.4.0-rc.1 <0.4.1-0`, and the Cordis peer adds `~4.3.0`. 0.4 checks `engines.dsh` with prereleases included and skips the whole bundle when it does not match, so 0.4.1 did not load there. No runtime code changed: the webServer, connection, llm, attachments, mcpManager and client slot contracts the plugin uses are unchanged, and 0.2 / 0.3 hosts keep working.

## 0.4.1 — 2026-12-14

- DeepSeek Harness 0.3.0-rc.1 compatibility (`dsh-slidestudio`, `@open-slidestudio/dsh-slides-host`): `engines.dsh` and the `@deepseek-ai/dsh` peer are `>=0.2.0-rc.2 <0.3.0-0 || >=0.3.0-rc.1 <0.3.1-0`, so 0.3.0-rc.1 through 0.3.0 load and 0.3.0-rc.0 / 0.3.1+ stay out. Cordis peers are `~4.0.4 || ~4.1.0 || ~4.2.0` (0.3 uses `~4.2.0`). Protected routes pass `auth: "required"` because 0.3 treats omitted auth as required and removed `requestRejection` / `authorizeIndex`; 0.2 ignores the extra field and still uses those optional calls. Standalone product routes pass `auth: "anonymous"`.

## 0.4.0 — 2026-12-06

- Clean-room 16-theme catalog and `vendor/open-kimi-ppt` removal (`themes/`, `playbook/`, `apps/native-web`, `packages/presentation-run`, `packages/agent-harness`, `packages/slides-tools`, `packages/dsh-slides-bundle`): replaces legacy vendored templates with 16 original clean-room design systems (`design.md`, `preview-strip.jpg`, canvas slices, bespoke assets) and native `playbook/` workflow docs, removes `vendor/open-kimi-ppt`, trims non-runtime `assets/`, `slices/`, `slices-zh/`, and `preview-strip-zh.jpg` from the published tarball (`dsh-slidestudio/scripts/release.mjs`, ~70 MB `.tgz`), updates catalog prompt references, and refactors `extractPalette` to honor `dk1`/`accent1` labels with neutral `#1B1A17` / `#C45C26` fallbacks.
- Pure SIL OFL 1.1 bilingual CJK/Latin font stack (`apps/native-web/public/fonts/`): bundles 12 static WOFF2 font families (including `Noto Sans SC`, `Noto Sans SC Black`, `Noto Serif SC`, `LXGW WenKai Lite`, `Smiley Sans`, `Inter`, `IBM Plex Sans`, `Playfair Display`, `Barlow Condensed`, `Space Grotesk`, `Maple Mono`, and `Unna`) with pan-CJK coverage, `U+2212` minus glyph seeding, `NOTICE.md`, and per-family `*-OFL.txt` license files.
- Exporter parity and ECMA-376 / Microsoft 365 OOXML schema fixes (`@open-slidestudio/exporter-native`, `@open-slidestudio/pptd-v2`, `@open-slidestudio/canvas-session`, `@open-slidestudio/native-web`, `@open-slidestudio/presentation-run`): preserves explicit `ImageElement.cropShape.adjustments` inside `<a:prstGeom><a:avLst>`, adds optional `theme.chartChrome` (`ink`, `grid`, `gridVisible`, `axisLineVisible`, `tickMarks`) synced across canvas and OOXML export, preserves real `OS/2 usWeightClass` in W3C EOT headers with full 4-slot embedding (`regular`, `bold`, `italic`, `boldItalic`), and fixes five real `pptxgenjs` OOXML schema violations (`<p:notesMasterIdLst>` ordering, `<c:lineChart>` `<c:grouping>`, illegal `<c:invertIfNegative>` on line series, `<c:marker>`/`<c:dPt>` before `<c:dLbls>`, and duplicate `<a:pPr>` after `<a:br/>` — bringing Microsoft 365 `OpenXmlValidator` errors to `0` on both the clean-room probe and `fixtures/okp-yu7-ppt`).
- Automated PPTX parity & OOXML verification gates, CI, and developer hooks (`scripts/verify-pptx-parity.mjs`, `scripts/verify-ooxml.mjs`, `scripts/ooxml-validator/`, `.github/workflows/ci.yml`, `.husky/`): adds headless LibreOffice + `pdffonts` zero-fallback + Chromium RGB MAE pixel diff verification (`npm run verify:pptx-parity`) and official `DocumentFormat.OpenXml 3.3.0` strict schema checking (`npm run verify:ooxml`), expands CI with `slides-tools`/`slides-runtime`/`slides-mcp` typechecks plus `pptx-parity` and `release-package` jobs, fixes the macOS FSEvents warmup race in `apps/native-web/tests/review-polling-lock.spec.mjs`, and splits Husky into a fast `pre-commit` gate and full `pre-push` gate.

## 0.3.5 — 2026-11-30

- OOXML multi-level chart category extraction and materialization hardening (`@open-slidestudio/native-web`, `@open-slidestudio/slides-tools`, `@open-slidestudio/presentation-run`): parses `<c:multiLvlStrRef>` / `<c:multiLvlStrCache>` (single- and multi-level grouped category axes) across PPTX, DOCX, and XLSX charts with bounded raw `<c:pt>` counts and UTF-8 text byte budgets (`title`, `series.name`, `formatCode`, and cache cells), invalidates pre-rev2 stale chart derivatives (`reuse-policy.mjs`) with fail-closed `read_material charts`, replaces same-SHA/same-kind entries with explicit `supersededIds` lineage, and rejects symlinked `_agent` / `_agent/materials` roots or unsafe superseded IDs before writing or pruning.
- Multi-part delivery provenance (`@open-slidestudio/presentation-run`, `@open-slidestudio/native-web`): counts coverage across multi-part materials (`design` + `charts`, table row windows + charts), deduplicates named default parts against legacy unnamed chunk facts, and inherits historical reads through explicit `supersededIds` (falling back to SHA only for a unique active match so unread same-SHA siblings never inherit reads).
- Chart layout, OOXML export, `roundRect` geometry, and raster contrast auditing (`@open-slidestudio/pptd-v2`, `@open-slidestudio/exporter-native`, `@open-slidestudio/native-web`, `@open-slidestudio/presentation-run`): emits valid paired `<c:axId>` axes and `<a:avLst>` adjustments in hybrid PPTX export, aligns secondary axis ticks to primary gridlines, adds theme-aware `paint-order: stroke` halos and 2D collision avoidance on combo labels, routes doughnut outside callout leaders cleanly with WCAG `sliceInk` inside contrast, fixes wide `roundRect` drag-handle scaling, adds compact scientific tick formatting and overflow-safe stacked/scale math for extreme numeric ranges, and teaches `page-raster` (`page-raster-gradient.ts`) to evaluate `paint-order: stroke` halos and point-sampled SVG linear/radial gradient occlusion.
- Editor disconnect protection, commit-clock ordering, single-flight version restore, and restart-safe review locks (`@open-slidestudio/native-web`): enforces transport-level disconnected/offline write guards across composer sends, retries, comment edits/deletes, snapshots, restores, and multi-step async turns without erasing offline state on bare activity reads; adds bounded timeouts and monotonic sequencing for `/api/versions` and live reloads; introduces a server-side monotonic commit clock (`project-commit-clock.mjs`, `(serverEpoch, commitSeq)`) with `retiredServerEpochs` and single-flight `historyRestorePending` / `historyRestoreGeneration` guards so concurrent reads, writes, or cross-restart replies never diverge canvas and disk; enforces `activeOrDurableReviewAiLock` across all mutating routes (commands, snapshots, restores, layout, `/api/media`, `DELETE /api/projects`) and safely settles post-restart durable batch locks via matching token (`review-batch-restart-release.mjs`) with status verification on `409 REVIEW_BATCH_LOCK_UNKNOWN`.

## 0.3.4 — 2026-11-30

- Idle post-edit poll suppression (`@open-slidestudio/native-web`): updates `executionCanResume` in `generation-process.js` so completed post-generation edits (`phase === "edited"`, `conversation.mode === "edit"`), discussions (`discussion` / `discuss`), and fault-free completed decks are no longer classified as resumable generation candidates when `deck.composed` is stale after single-page `edit_elements`, and stops `scheduleNextGenerationPoll` from polling every 4 seconds once an idle Host turn has settled.
- Bounded disconnect retries and offline recovery card (`@open-slidestudio/native-web`): caps consecutive poll failures at `MAX_DISCONNECT_POLL_ATTEMPTS` (6 attempts, ~28 s exponential backoff) in `client-resilience.js` and `app.js`, closes the broken `EventSource`, clears the pulsing `"连接中断，正在重连…"` status, and renders a static `"无法连接到本地服务"` warning card with a manual `"重新连接"` action (and automatic retry on browser `online`) plus full English i18n copy in `generation-status-i18n.js`.

## 0.3.3 — 2026-11-27

- Full multi-format attachment materialization in Hub and Editor (`@open-slidestudio/dsh-slides-host`): replaces the legacy `utf8-full-v1`-only receipt gate in `verifiedAttachment` and `routes.ts` with full `@open-slidestudio/slides-tools` material verification (`verifySessionMaterials`), project materialization (`writeSessionMaterials` / `materializeSessionAttachments`), and `<reference_materials>` delivery across `POST /slides/sessions`, follow-up turns, and busy steers. DOCX, XLSX, PDF, PPTX, images, and >48k text uploads now pass end-to-end instead of failing with HTTP 400, small UTF-8 text/CSV uploads also materialize into `_agent/materials/manifest.json` so `list_materials` / `read_material` / `query_material` and provenance checks work accurately, discussion mode gains read-only material tools, and disk-summary cold starts list materialized reference files.
- Follow-up slice-page count parsing (`@open-slidestudio/presentation-run`): updates `page-count-requirement.ts` to ignore Chinese page-slice references (`前 N 页`, `后 N 页`, `最后 N 页`, `其余 N 页`, `剩下 N 页`, `开头/结尾/中间 N 页`) in addition to `第 N 页` ordinals, preventing follow-up edit instructions like `"不要修改前 3 页"` from overwriting the deck's total page requirement and blocking `compose_deck` / `export_deck`.

## 0.3.2 — 2026-11-27

- Small-context and low-`maxTokens` runtime optimization (`@open-slidestudio/slides-runtime`, `@open-slidestudio/dsh-slides-host`): adds online provider-usage token calibration (`TokenCalibration`), tiered window budgets (early `<60k` produce pre-flight rejection with `context-window-too-small`, `64k–96k` working-set pruning with superseded `write_page` compaction, `128k` balanced mode, and `>=180k` cache-first hold), `max-tokens` thinking-truncation auto step-down and continuation, model-declared `supportedReasoningEfforts` filtering for both effort capping and step-down, and disk-summary cold-start seeding for review and model-switch turns.
- Sectioned references and stage-scoped tools (`@open-slidestudio/presentation-run`, `@open-slidestudio/slides-tools`): introduces `openkimi-sectioned-v2` reference loading (cutting pre-plan required reference payload by 51.5% with on-demand gates for `table`, `chart`, `image`, `line`, `icon`, and `animation`), delivery-confirmed reference accounting (`reference_delivery_confirmation` feature flag, default `true`), cross-model baseline reference carry-over (`reference.epoch-carried`), cross-turn disk raster awareness in `review_pages`, trimmed produce tool allowlist (−36.8 KB to −42.3 KB schema bytes), opt-in `patch_page_elements` targeted element patching, and compact design cards / capped rejection details.
- Left-panel `context-window-too-small` recovery UI (`@open-slidestudio/native-web`): maps `context-window-too-small` to a clear pause/resolve card guiding users to switch to a `>=64k` model, with full Chinese and English i18n coverage.

## 0.3.1 — 2026-11-27

- Unified left AI panel status and recovery card: replaces legacy hidden generation fallback DOM/CSS with a warm/ink-themed `.generation-status-card` featuring live 429 retry countdown, model switch, stop wait, resume, collapsible technical details, mode-aware discuss/edit failure cards, and complete English i18n coverage.
- Fault classification parity and live recovery: aligns provider fault classification (`2056` token-plan, `401/403` auth, `429` rate-limit, `5xx` unavailable, quota) across `@open-slidestudio/dsh-slides-host` and `@open-slidestudio/slides-runtime`, persists `turn-max-tokens` pause faults instead of leaving the panel stuck on thinking, and detects interrupted long turns whose start scrolled past the 128 KB trace tail window.
- Left-panel state machine and responsiveness fixes: unlocks resume on 0-page empty decks, prevents ghost DOM leaks on row kind changes, eliminates duplicate `/slides/state` polling with out-of-order sequence guards, makes reasoning timers demand-driven, ensures Stop works immediately after Resume, isolates `/api/open` refresh failures from disconnect handling, surfaces visible reconnect status, and lazily resolves the session ID on early submit.

## 0.3.0 — 2026-11-27

- DSH 0.2.2-rc.5 compatibility and 4-service thin shell: `dsh-slidestudio` and `@open-slidestudio/dsh-slides-host` inject only `webServer`, `connection`, `llm`, and `attachments`, removing host agent, tool-registry, preset, workspace, and session-journal dependencies.
- Host-agnostic SlideStudio Core architecture:
  - `@open-slidestudio/slides-tools`: canonical 32-tool slide contract, material readers, layout writing, batch footer removal, and atomic dual-file project writer lease (`writer-lease.v1.json` + `runtime-turn.lease.v1.json`) with PID/hostname guard.
  - `@open-slidestudio/slides-runtime`: standalone `@earendil-works/pi-agent-core@1.6.1` + `@earendil-works/pi-ai@1.6.1` agent loop, `DshLlmPort` streaming adapter, context budget, session log (`runtime-session.v1.jsonl`), and 2-lane priority session transitions (user commands preempt automatic rate-limit resume).
  - `@open-slidestudio/slides-mcp`: standalone stdio and loopback HTTP MCP server over the canonical slide tools, plus optional DSH rc.5 `mcpManager.register` integration behind feature flag `mcp_register` and reusable external skill (`skills/slidestudio/SKILL.md`).
- Editor, PPTD v2, and exporter upgrades: full Layout Mode (`#layout-rail`, `#layout-banner`, master/layout editing, page-number insertion), attachment chips and material scoping, upgraded PPTD v2 XML lint, and verified hybrid native PPTX export (`validateExportReport`).
- Pure-JS release packaging: DAG-hoisted dependency bundling with zero `sharp` / `@napi-rs/canvas` native addons and `verify:no-intranet` public-boundary enforcement.

## 0.2.9 — 2026-11-03

- The published plugin includes `config/feature-flags.json`. If that file is missing, the editor uses the safe flag defaults instead of crashing on startup.
- An editor sidecar that exits is restarted after a short cooldown, on its configured port, instead of answering 503 until the plugin is reloaded.

## 0.2.8 — 2026-10-20

- Playwright onboarding in the Hub: a runtime panel shows checking, installing, ready, failed, or manual setup, with the failure reason, a retry button, `npm run setup:browser`, and the `SLIDESTUDIO_PLAYWRIGHT_RUNTIME` override. `/slides/health` reports the actual rendering runtime.
- Tools pane and image API presets with safe endpoint templating; interruptible stop and standalone editor routing.
- AI review locks: new `GET /api/reviews/ai-lock/status`; expired or orphaned review guards can be recovered, while live guards and busy sessions stay protected. A pending browser edit is archived and kept in the composer, never resubmitted.
- Session checks no longer take the project write lock; run ledger and binding writes are skipped when nothing changed; an operator stop waits at most 15 s for idle.
- The `/app` editor proxy passes same-origin edits to the sidecar and rejects cross-site requests.
- Windows: the local launcher starts DSH through the current Node (no `spawn npm ENOENT`), key files are written atomically with owner-only ACLs, tar extraction and `chrome-headless-shell.exe` detection work, and permission errors during the session scan return 400 instead of 500.
- Node engines are now `^22.19.0 || >=24.11.0`.
- Repository tooling: ops alerting, automated PR review digests, feature flags, ratcheted type checks, bundle budgets for all four app payloads, and generated API docs. CI builds native packages and installs the pinned Playwright runtime before coverage.

## 0.2.4 — 2026-10-05

- Resolve the Playwright rendering runtime automatically: `SLIDESTUDIO_PLAYWRIGHT_RUNTIME`, the repo copy, a managed dir under the DSH data dir, a self-consistent `~/.codex` seed, or a machine-wide Playwright install. A stale codex seed no longer claims the runtime, and machines with nothing usable get a background download of the pinned runtime (npm registry tarballs plus Playwright's own browser installer, npmmirror fallback, no npm required on the host).

## 0.2.2 — 2026-10-05

- Keep freely adopted design sources through the strict planning gate and later outline updates, fixing repeated `missing_theme_pack` rejections.
- Read image-input capability from the Harness-resolved model metadata. Distinguish missing page rendering, disconnected providers, disabled visual review, and text-only models.
- Refuse to start generation when its required rendering runtime is missing; discussion remains available.
- Show concrete unfinished checks and the recovery action below a stopped generation, including when the model ended without reporting an exception.

## Unreleased

- DSH kernel upgraded to `@deepseek-ai/dsh` 0.2.0-rc.2 (was rc.1); vendored `dsh-llm-pi-ai` rebased to upstream rc.2 with the three Open SlideStudio patches re-applied; `dsh-oauth-login` vendor refreshed to upstream main `1b64aa8`
- PNG export follows the browser tab's current page, not the default session's page
- Inspector X, Y, width, and height edits no longer overwrite each other
- A deck with no AI conversation explains why, and that it can still be edited by hand

## 0.2.0 — 2026-09-29

Sealed snapshot of `main` (`1b82468`). Product version only; workspace package versions stay at 0.1.0.

- Native DSH (`@deepseek-ai/dsh` 0.2.0-rc.1) is the production agent kernel
- YAML PPTD v2 remains the document; the editor covers direct edits, comments, versions, and one continuous chat
- Editable PPTX export; slide faces are Office and WPS fonts, and canvas and export share one chart layout
- Warm and ink themes, instant launch from the Hub, and a folded live agent timeline
- A finished deck that only needs another export is not offered as a paused generation
- Office and WPS fonts are not reported as export failures

## 0.1.0 — 2026-08-04

### Production release

- Full Create → Mock Agent → Workspace → PPTX export path
- PPTD structured IR as document source of truth
- Packages: `pptd`, `agent-core`, `exporter-pptx`, `design-brain`, `web`
- Chart whitelist with editable table fallback
- Version history, comments, play mode, undo/redo, keyboard nudge
- Offline smoke + browser E2E (Playwright)
- GitHub Actions CI
- Apache-2.0 license
