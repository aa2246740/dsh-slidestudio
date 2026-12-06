# 在其他宿主使用 SlideStudio

## 安装 CLI

需要 Node.js `^22.19.0 || >=24.11.0`。推荐直接从 npm 安装独立版（约 21 MB，需要中文字体和主题预览时再拉取按需资源包）：

```sh
npm install -g slidestudio
slidestudio assets install
slidestudio --version
slidestudio doctor
```

如需从源码开发链接，在 SlideStudio 源码根目录运行：

```sh
npm ci
npm run build:native
npm run build -w @open-slidestudio/cli
npm link -w @open-slidestudio/cli --ignore-scripts
```

源码链接从安装位置找到已构建的 checkout，读取其中的 MCP 服务、编辑器、主题和字体，请保留 checkout。如果单独移动了 CLI，用 `OPEN_SLIDESTUDIO_ROOT` 指定已构建 checkout 的绝对路径。若 GUI 启动的宿主找不到命令，在其 MCP 配置中用 `command -v slidestudio` 返回的绝对路径。

需要预览渲染时，在连接宿主前准备固定版本的 Playwright 1.61.1 和 Chromium Headless
Shell 1228。已有兼容运行时可通过 `SLIDESTUDIO_PLAYWRIGHT_RUNTIME` 指定其
`runtime.mjs`。需要准备运行时则执行：

```sh
slidestudio setup-browser
slidestudio doctor
```

## Claude Code

在 SlideStudio 源码根目录注册市场并安装插件：

```sh
claude plugin marketplace add "$PWD"
claude plugin install slidestudio@slidestudio
```

在 Claude Code 2.1.275 及以上版本中，也可以在会话里一步安装：`/plugin install slidestudio --marketplace aa2246740/dsh-slidestudio`。

只需接入 MCP 时，可以直接运行：

```sh
claude mcp add slidestudio -- slidestudio mcp
```

## Codex

在 SlideStudio 源码根目录运行：

```sh
codex plugin marketplace add "$PWD/plugins"
codex plugin add slidestudio@slidestudio
```

只需接入 MCP 时，可以直接运行：

```sh
codex mcp add slidestudio -- slidestudio mcp
```

## Antigravity

在 SlideStudio 源码根目录安装原生插件：

```sh
agy plugin install "$PWD/plugins/antigravity"
```

请直接安装 `plugins/antigravity` 原生包（会一并注册 `skills`、`rules` 和 `mcpServers`），不要对仓库根目录运行 `agy plugin install "$PWD"`（转换模式会拷贝整个仓库目录并跳过内联 `mcpServers`）。

## Pi

在 SlideStudio 源码根目录运行：

```sh
pi install "$PWD/plugins/pi"
```

启动 Pi，使用 `/mcp` 查看连接，使用 `/slides` 查看编辑器启动方式。支持
`registerMcpServer` 的 Pi 会从此扩展登记 MCP 服务。也可以直接用 Pi 的命令登记：

```sh
pi mcp add slidestudio -- slidestudio mcp
```

<a id="mcp-clients"></a>

## T3 Code、Cursor 与 VS Code

在 T3 Code 的 MCP 配置中添加 stdio 服务，命令填 `slidestudio`，参数填
`mcp`。Cursor 项目可用 `.cursor/mcp.json`：

```json
{
  "mcpServers": {
    "slidestudio": {
      "command": "slidestudio",
      "args": ["mcp"]
    }
  }
}
```

VS Code 项目用 `.vscode/mcp.json`：

```json
{
  "servers": {
    "slidestudio": {
      "type": "stdio",
      "command": "slidestudio",
      "args": ["mcp"]
    }
  }
}
```

支持 Streamable HTTP 的宿主也可以连接 `http://127.0.0.1:8765/mcp`：

```sh
slidestudio mcp --transport http --port 8765
```

## 独立编辑器与 CLI

```sh
slidestudio new "Quarterly review" --json
slidestudio themes
slidestudio status
slidestudio serve --open
```

打开 `http://127.0.0.1:55200/`，从项目列表选择刚创建的文稿。可用 `--port` 指定其他端口。
项目默认保存在 `~/.slidestudio/output/dsh-slices/`。为 `new`、`serve`、`status`、
`export` 和 `mcp` 传入同一个 `--data-root`，即可让这些命令使用同一组项目。

在画布中编排页面后，把 `new` 返回的 `projectId` 传给导出命令：

```sh
slidestudio export PROJECT_ID --out review.pptx
```

也可以传 PPTD 项目目录或 `.pptd` 文件路径。默认从编辑器的 `fonts.css` 读取
SIL OFL 1.1 字体配置，并将文稿用到的可嵌入字形写入 PPTX。`--no-embed-fonts`
跳过这一步。

## DeepSeek Harness

在桌面端的插件管理器中添加 `dsh-slidestudio`，或用已发布的 npm 插件：

```sh
dsh plugin --profile web add dsh-slidestudio
```

桌面端安装、模型设置和迁移步骤见 [INSTALL-DSH.md](../INSTALL-DSH.md)。

## MCP 工具、预览与启动

`slidestudio mcp` 默认使用 macro 模式，提供七个工具。熟悉完整工具集的宿主可传
`--full`。默认允许在 MCP 进程的工作目录内导入和导出。用 `--no-cwd` 关闭该授权，
用 `--allow-import-root` 和 `--export-root` 指定其他目录。

支持 MCP Apps 的宿主可以内嵌 `ui://slidestudio/deck-card`。只支持常规 MCP 工具
结果的宿主可打开返回的 `editorUrl`。CLI 也可以单独新建、编辑和导出文稿。

已发布的包若提供 `npm i -g`，全局安装应在接入宿主前做一次。当前源码版通过
`npm link` 提供相同的常驻命令。避开每次握手都要解析或安装包的 `npx` 启动方式，
以免耗尽某些宿主仅有 10–30 秒的 stdio `initialize` 等待时间。
`~/.slidestudio/` 存放默认项目和按需生成的项目资产。主题和字体随 checkout 提供，
编辑器在工具需要时才启动，stdio 握手期间不会安装浏览器或下载资产。
