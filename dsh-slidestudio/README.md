# DSH SlideStudio

AI presentations for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): turn real office files into editable decks, refine them on the canvas or in Layout Mode, and export native PowerPoint / WPS `.pptx` files. 中英双语，复用 DSH 中已配置的模型。

Launch videos (1080p MP4): [English Edition (01:10)](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-en.mp4) · [中文配音版 (01:14)](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-zh.mp4)

## Install / 安装

**Desktop:** open **Plugins → Add plugin**, enter `dsh-slidestudio`, install and enable it.

**桌面端：**打开 **插件 → 添加插件**，输入 `dsh-slidestudio`，安装后点击 **立即启用**。

**CLI (Web profile):**

```sh
dsh plugin --profile web add dsh-slidestudio
```

This prebuilt pure-JS npm package uses the official `dsh.bundle.patch` convention. No source checkout, native addon compilation, or install-time build is needed.

## Compatibility & limits / 版本与限制

- **DeepSeek Harness:** `>=0.2.0-rc.2 <0.3.0-0 || >=0.3.0-rc.1 <0.3.1-0 || >=0.4.0-rc.1 <0.4.1-0`. Core features run on `0.2.0-rc.2`, `0.2.2-rc.5`, `0.3.0-rc.1` / `0.3.0-rc.2` through `0.3.0`, and `0.4.0-rc.1` through `0.4.0`. `0.3.0-rc.0`, `0.3.1`, `0.4.0-alpha.x`, and `0.4.1+` are outside this range. Optional `mcp_register` host MCP registration requires `0.2.2-rc.5+` and is skipped with a warning on older hosts. Cordis peers are `~4.0.4 || ~4.1.0 || ~4.2.0 || ~4.3.0` (`~4.2.0` is the 0.3.0 line, `~4.3.0` the 0.4.0 line).
- **Node.js:** `^22.19.0 || >=24.11.0` (package manifest minimum `^22.19.0 || >=24.9.0`).
- **dsh-personal (optional):** `>=0.2.8 <0.3.0` (`0.2.9+` recommended); otherwise Slides appears in the main navigation.
- **Model context window:** `>=64k` required for full-deck generation (`<60k` models fail pre-flight with a clear prompt to switch models).

## Before generating

Configure a `>=64k` model in **DSH Settings → Models**. Page rendering uses a pinned **Playwright 1.61.1 / Chromium Headless Shell 1228** runtime. The plugin finds one automatically — a `SLIDESTUDIO_PLAYWRIGHT_RUNTIME` override, a repo or managed copy under the DSH data dir, a healthy `~/.codex` seed, or a Playwright already installed on the machine — and downloads the pinned runtime in the background when the machine has none. See the [runtime and migration guide](https://github.com/aa2246740/dsh-slidestudio/blob/main/INSTALL-DSH.md).

Generation checks for this rendering runtime before starting. Model visual review additionally
requires image input in the Harness-resolved model capabilities. Text-only models can complete
deterministic page and deck checks, then compose and export; they do not perform model visual review.
If a model stops early, the conversation shows which checks remain and how to continue.

## Features

- Multi-format attachment parsing (PPTX, DOCX, XLSX, PDF, images, text) with multi-level OOXML chart extraction and provenance tracking
- Live AI generation with progress, stop, continue, disconnect guards, and recovery cards
- Direct canvas editing for text, images, shapes, tables, and charts, plus Master / Layout Mode
- Scoped element annotations for AI revisions with automatic pre-edit snapshots and one-click restore
- Hybrid native editable PPTX export with embedded Excel chart workbooks for PowerPoint / WPS
- Multi-model catalog inherited from DSH plus standalone `slides-mcp` server support
- Personal sidebar or standalone navigation

New installations keep projects under `$DSH_HOME/data/dsh-slidestudio/workspace`, outside the package. Linked source workspaces keep their existing project location. Follow the migration guide before uninstalling a 0.2.0 or old-name installation.

[Repository (English)](https://github.com/aa2246740/dsh-slidestudio) · [简体中文文档](https://github.com/aa2246740/dsh-slidestudio/blob/main/README.zh-CN.md) · [Releases](https://github.com/aa2246740/dsh-slidestudio/releases) · [Changelog](https://github.com/aa2246740/dsh-slidestudio/blob/main/CHANGELOG.md) · [Issues](https://github.com/aa2246740/dsh-slidestudio/issues)

Apache-2.0.

生成会话不出现在工作侧栏。升级前的生成会话在启动时归档，「演示文稿 · SlideStudio」工作区登记会被删除，会话日志和文稿保留。从归档列表打开旧记录时，通过「在演示文稿中继续」回到对应 PPT，工作区输入框不接受编辑指令。
