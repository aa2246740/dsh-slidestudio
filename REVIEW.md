# Review guidelines — dsh-slidestudio

Repository rules live in `AGENTS.md`. These are the points a review should check first.

## Document model and surfaces

- **YAML PPTD v2 is the disk SSOT** (`packages/pptd-v2`). Flag any change that treats slide bitmaps as the document model or introduces a second IR.
- **Native path** (production): `packages/pptd-v2`, `project-store`, `exporter-native`, `canvas-session`, `presentation-run`, `agent-harness`, `slides-tools`, `slides-runtime`, `slides-mcp`, `dsh-slides-*`, `apps/native-web`.
- **Legacy** (`packages/pptd`, `agent-core`, `exporter-pptx`, `design-brain`, `apps/web`): do not extend it as SSOT. Flag native code importing legacy modules, or a PR that touches native and legacy together without keeping them separated.
- PPTX export must stay editable. A full-page raster export is a failure.
- No Kimi iframe/CDN in production, no Kimi trademarks in branding, no hardcoded single SaaS model vendor.
- No clickable editor control without an oracle row (`docs/editor-oracle/`).

## Quality ratchets and protected files

- `config/*-baseline.json` and `config/bundle-budgets.json` are ratchets. Flag a baseline that is loosened or re-recorded to hide a regression; a change must explain the existing debt.
- Lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `dsh-slidestudio/pnpm-lock.yaml`) should change only with a dependency change, and the lockfile must match `package.json`.
- `.github/workflows/**`: flag removed or skipped gates, or triggers that stop running on PRs to `main`.
- `_reference/`, `vendor/` and release files are protected; flag unrelated edits there.
- Flag credentials, private prompts, attachments or personal paths committed to the repo.

## PRs from `google-labs-stitch[bot]`

These are usually UI/design changes. Check that they:

- stay inside the stated scope and do not touch workflows, baselines, lockfiles, `_reference/` or `vendor/`;
- keep keyboard access, focus states, labels/ARIA and control sizes intact rather than only changing appearance;
- do not break the native/legacy boundary or the PPTD v2 contract;
- include or keep the tests for the behavior they change.

## Review output

Report concrete bugs, contract breaks and safety issues with file and line. Skip pure style preferences. Do not approve or merge; merging is the maintainer's decision.
