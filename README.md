# DSH SlideStudio

**English** | [简体中文](README.zh-CN.md)

DSH SlideStudio is a local-first AI presentation engine, canvas editor, and MCP server for Claude Code, Codex, Antigravity, Pi, VS Code, and DeepSeek Harness. It includes 16 original clean-room themes and bilingual CJK and Latin fonts under SIL OFL 1.1. The native exporter produces editable `.pptx` for Microsoft 365 with strict ECMA-376 schema validation available.

## Launch Video

https://github.com/user-attachments/assets/db1bea18-6b48-476e-b516-584e6dd9004d

<details>
<summary>Watch Chinese Edition (中文配音完整版 · 01:14)</summary>

https://github.com/user-attachments/assets/bbccb878-1b2f-4f94-abdb-dbc29a90a1eb

</details>

Full-bitrate 1080p MP4 downloads are also attached to [Release v0.3.5](https://github.com/aa2246740/dsh-slidestudio/releases/tag/v0.3.5) ([English 11.8 MB](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-en.mp4) · [Chinese 17.1 MB](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-zh.mp4)).

## Quick start

| Host                                | Entry point                                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code, Codex, Antigravity, Pi | [Install the host plugin](docs/CROSS-HOST.md) and connect it to `slidestudio mcp`.                                                             |
| T3 Code, VS Code                    | [Register `slidestudio mcp` as a stdio server](docs/CROSS-HOST.md#mcp-clients).                                                                |
| Standalone editor or CLI            | Run `npm install -g slidestudio && slidestudio assets install`, then `slidestudio serve --open`. See [docs/CROSS-HOST.md](docs/CROSS-HOST.md). |
| DeepSeek Harness                    | Install `dsh-slidestudio@0.4.2` from npm using the [Desktop or CLI steps below](#install).                                                     |

## Version & Compatibility

Current release: **0.4.2** (prebuilt pure-JS package with zero native addon compilation). Full history in [CHANGELOG.md](CHANGELOG.md).

| Component / Requirement   | Supported Range & Limits                                                      | Notes                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| DeepSeek Harness (DSH)    | `>=0.2.0-rc.2 <0.3.0-0 \|\| >=0.3.0-rc.1 <0.3.1-0 \|\| >=0.4.0-rc.1 <0.4.1-0` | Core features run on `0.2.0-rc.2`, `0.2.2-rc.5`, `0.3.0-rc.1` through `0.3.0`, and `0.4.0-rc.1` through `0.4.0`. `0.3.0-rc.0`, `0.3.1`, `0.4.0-alpha.x`, and `0.4.1+` are outside this range. Optional `mcp_register` requires `0.2.2-rc.5+` (skipped with a warning on older hosts). Cordis peers: `~4.0.4 \|\| ~4.1.0 \|\| ~4.2.0 \|\| ~4.3.0` |
| Node.js                   | `^22.19.0 \|\| >=24.11.0`                                                     | Plugin manifest minimum is `^22.19.0 \|\| >=24.9.0`; source development and recommended runtime is `^22.19.0 \|\| >=24.11.0`                                                                                                                                                                                                                     |
| `dsh-personal` (optional) | `>=0.2.8 <0.3.0` (`0.2.9+` recommended)                                       | Appears in the Personal sidebar when installed; otherwise appears in the main workspace navigation                                                                                                                                                                                                                                               |
| Model context window      | **`>=64k`** required for full-deck generation                                 | Models `<60k` fail pre-flight cleanly with a prompt to switch models; adaptive context budgets cover `64k–96k`, `128k`, and `>=180k`                                                                                                                                                                                                             |
| Model vision input        | Optional (declared in DSH model catalog)                                      | Vision-capable models enable visual page review; text-only models still complete deterministic layout checks, composition, and export                                                                                                                                                                                                            |
| Browser rendering runtime | Pinned **Playwright 1.61.1 / Chromium Headless Shell 1228**                   | Auto-discovered or downloaded in the background into `$DSH_HOME/data/dsh-slidestudio/playwright-runtime`; offline hosts should set `SLIDESTUDIO_PLAYWRIGHT_RUNTIME`                                                                                                                                                                              |

> Note: The repository root `package.json` still pins `@deepseek-ai/dsh@0.2.0-rc.2` for the built-in `npm start` source launcher. This only affects local repo-launcher development and does not affect the published `dsh-slidestudio@0.4.2` plugin running on `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, or `0.4.0-rc.1`.

## Install

### Desktop: enter one package name

Open **Plugins → Add plugin**, enter:

```text
dsh-slidestudio
```

Click **Install**, then **Enable now**. When Personal is installed, Slides appears in the Personal sidebar; otherwise it appears in the main workspace navigation. Personal is optional (`>=0.2.8 <0.3.0`; [Personal 0.2.9](https://github.com/aa2246740/dsh-personal-entry/releases/tag/v0.2.9) is recommended for clean sidebar layout and direct deck return).

If the installer prompts "Loads after next restart" after an upgrade, wait for running tasks to finish, then quit and reopen DSH normally.

### CLI: one command

Install into the Web profile:

```sh
dsh plugin --profile web add dsh-slidestudio
```

Desktop users should prefer the in-app plugin manager so the plugin installs into the active window profile. You can also download the `.tgz` from [Releases](https://github.com/aa2246740/dsh-slidestudio/releases) and paste its absolute path into **Add plugin**.

Published using the official **npm package + `dsh.bundle.patch`** convention. Prebuilt assets are included — no git clone or install-time compilation is required. See the official [plugin publishing guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md) and [plugin manager docs](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-plugin-manager/README.zh.md).

### Before generating

1. Configure a `>=64k` model under **DSH Settings → Models** — SlideStudio reuses the same model catalog and credentials.
2. Page rendering uses pinned **Playwright 1.61.1 / Chromium Headless Shell 1228**. On activation the plugin searches `SLIDESTUDIO_PLAYWRIGHT_RUNTIME`, the repo `.runtime/playwright`, the managed `$DSH_HOME/data/dsh-slidestudio/playwright-runtime`, a healthy `~/.codex` seed, or an existing system Playwright, and downloads the pinned runtime automatically in the background when none is present (no host `npm` required). Offline setup and manual checks are documented in [INSTALL-DSH.md](INSTALL-DSH.md#渲染运行时).

## Features

- **Multi-format reference parsing**: Attach PPTX, DOCX, XLSX, PDF, images, and text directly in Create Hub to extract real tables, multi-level OOXML chart categories, and source-reading provenance.
- **YAML PPTD v2 single source of truth**: Text, shapes, tables, and charts persist as deterministic structured files shared by both manual edits and AI tools — never flat full-page bitmaps.
- **Real browser raster QA**: Audits halo contrast, gradient occlusion, and overlaps on real Chromium renders before delivery.
- **Direct canvas & Layout Mode**: Edit text, shapes, tables, and live chart data directly on the canvas; unify headers, footers, and page numbers across the deck in Master / Layout Mode.
- **Scoped AI comments & one-click rollback**: Select elements, pin batch comments for AI revisions within scope, and rely on automatic pre-edit snapshots, disconnect write guards, and restart-safe review locks.
- **Hybrid native editable PPTX export**: Compiles text, vector shapes, and charts with embedded Excel workbooks into native OOXML objects editable in Microsoft PowerPoint and WPS.
- **Multi-model freedom & MCP**: Works with cloud, local, and private/intranet models configured in DSH, adapts to English and Chinese UI locales, and exposes a host-agnostic core plus standard `slides-mcp` (stdio / Loopback HTTP) server.

## Data & Upgrades

New installations store projects under `$DSH_HOME/data/dsh-slidestudio/workspace`, preserved across plugin uninstalls. Linked source workspaces keep their original location recorded in `$DSH_HOME/data/dsh-slidestudio/workspace.json`.

The plugin manager currently upgrades via uninstall + reinstall. **Before upgrading from `0.2.0` or the legacy `dsh-openslides` name, follow the [migration guide](INSTALL-DSH.md#旧版本迁移)** to preserve older projects stored inside the package directory.

See [INSTALL-DSH.md](INSTALL-DSH.md) for runtime resolution, data locations, and packaging details.

## Development from Source

Requires Node.js `^22.19.0 || >=24.11.0` and npm. From a fresh clone:

```sh
npm run setup:dev
```

This installs locked dependencies, builds native packages, prepares the pinned browser runtime, and starts the product (`Ctrl+C` stops the launched services). For an initialized checkout use `npm start`.

The Hub runs at `http://127.0.0.1:13080` and the editor at `http://127.0.0.1:55200` using an isolated `.dsh/home` profile (never conflicting with your desktop DSH Home). Set `SLIDES_DSH_PORT` and `SLIDES_EDITOR_PORT` if a port is occupied.

Use `npm run build:native` for daily native builds, `npm run build` for full builds (including legacy packages), `npm run typecheck` after a full build, `npm run test:native` for native package tests, and `npm test -w @open-slidestudio/native-web` for editor tests. `npm run dev` launches only the archived legacy web/API stack and is not the product entry. See [AGENTS.md](AGENTS.md) for full workflow and validation gates.

## License

Apache-2.0 — see [LICENSE](LICENSE).

## Generation Sessions & Workspaces

Generation sessions stay out of the Work sidebar: new sessions run as subagent threads hidden from grouped, flat, and search views. Legacy generation sessions from earlier versions are archived automatically on startup and the old "演示文稿 · SlideStudio" workspace registration is removed while keeping all logs and decks intact. Reopening a legacy deck for AI edits unarchives its session as needed.

Opening an archived generation session displays its history with a "Continue in Slides" action; all editing, resume, and stop controls happen inside the editor while regular Work conversations remain unaffected.
