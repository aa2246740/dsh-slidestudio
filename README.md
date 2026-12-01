# DSH SlideStudio

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的原生可编辑演示文稿插件：导入真实资料生成文稿，在画布与版式模式中精细修改，再导出原生可编辑 PPTX。

**DSH SlideStudio — turn real files into presentations you can actually edit inside DeepSeek Harness.**

## 产品宣传片 / Launch Videos

点击下方封面即可打开或下载 [v0.3.5 Release](https://github.com/aa2246740/dsh-slidestudio/releases/tag/v0.3.5) 中的 1080p MP4 成片：

|                                                                          中文完整版（中文配音 + 电子 BGM · 01:14）                                                                          |                                                                          English Edition（User Story + Voiceover · 01:10）                                                                           |
| :-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| [![DSH SlideStudio v0.3.5 中文配音宣传片](docs/media/launch-video-zh-poster.jpg)](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-zh.mp4) | [![DSH SlideStudio v0.3.5 English Launching Video](docs/media/launch-video-en-poster.jpg)](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-en.mp4) |
|                       [直接下载 / 观看中文版 MP4 (17.1 MB)](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-zh.mp4)                       |                          [Download / Watch English MP4 (11.8 MB)](https://github.com/aa2246740/dsh-slidestudio/releases/download/v0.3.5/dsh-slidestudio-v035-launch-en.mp4)                          |

## 版本与环境限制

当前发布版本为 **0.3.5**（纯 JS 预编译包，无原生二进制编译依赖），完整变更见 [CHANGELOG.md](CHANGELOG.md)。

| 组件 / 条件            | 支持范围与限制                                              | 说明                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| DeepSeek Harness (DSH) | `>=0.2.0-rc.2 <0.3.0-0`（**推荐并实装验证 `0.2.2-rc.5`**）  | 主功能兼容 `0.2.0-rc.2` 至 `0.2.x`；开启可选 `mcp_register` 自动向宿主注册 MCP 需 `0.2.2-rc.5+`（旧版自动跳过并提示告警）；不支持 `0.3.0+` |
| Node.js                | `^22.19.0 \|\| >=24.11.0`                                   | 插件运行最低接受 `^22.19.0 \|\| >=24.9.0`，源码开发与推荐环境统一为 `^22.19.0 \|\| >=24.11.0`                                              |
| `dsh-personal`（可选） | `>=0.2.8 <0.3.0`（推荐 `0.2.9+`）                           | 安装后从 Personal 侧栏进入；未安装时自动出现在工作空间主导航                                                                               |
| 模型上下文窗口         | 全稿生成要求 **`>=64k`**                                    | `<60k` 模型在发起生成前会被预检拦截并提示切换模型；支持 `64k–96k` / `128k` / `>=180k` 自适应上下文预算                                     |
| 模型视觉能力           | 可选（由 DSH 模型目录声明）                                 | 支持图片输入的模型额外启用页面视觉复核；纯文本模型仍可完成确定性排版检查、合稿与导出                                                       |
| 浏览器渲染运行时       | Pinned **Playwright 1.61.1 / Chromium Headless Shell 1228** | 插件自动探测并可在后台下载至 `$DSH_HOME/data/dsh-slidestudio/playwright-runtime`；离线环境需预先配置 `SLIDESTUDIO_PLAYWRIGHT_RUNTIME`      |

> 注：仓库根目录 `package.json` 的开发启动器依赖仍锁定 `@deepseek-ai/dsh@0.2.0-rc.2`（仅影响仓库内 `npm start` 开发模式），不影响已发布的 `dsh-slidestudio@0.3.5` 插件安装运行于 `0.2.2-rc.5` 宿主。

## 安装

### 桌面端：输入一个名字

打开 **插件 → 添加插件**，输入：

```text
dsh-slidestudio
```

点击安装，再点击 **立即启用**。安装了 Personal 时，入口在 Personal 侧栏；否则入口在工作空间主导航。Personal 为可选依赖，支持 **0.2.8 或更新的 0.2.x**，推荐升级到 [Personal 0.2.9](https://github.com/aa2246740/dsh-personal-entry/releases/tag/v0.2.9)，它修复了侧栏入口挤压，并支持直接回到对应 PPT。

升级后若安装器提示「下次启动后加载」，请先等正在运行的任务结束，再正常退出并重新打开 DSH，完成后台更新。

### 命令行：一条命令

安装到 Web profile：

```sh
dsh plugin --profile web add dsh-slidestudio
```

桌面端建议使用上面的插件管理器，确保安装到当前窗口使用的 profile。也可从 [Releases](https://github.com/aa2246740/dsh-slidestudio/releases) 下载 `.tgz`，在「添加插件」中输入其绝对路径。

采用官方支持的 **npm 包 + `dsh.bundle.patch`** 方式，包内已编译，安装时不需要克隆仓库或构建源码。约定见官方[插件发布指南](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)和[插件管理器说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-plugin-manager/README.zh.md)。

### 开始生成前

1. 在 **DSH 设置 → 模型** 中接入上下文窗口 `>=64k` 的模型，SlideStudio 复用同一份模型列表与凭据。
2. 渲染使用 pinned **Playwright 1.61.1 / Chromium Headless Shell 1228**。插件启用时自动按顺序查找（`SLIDESTUDIO_PLAYWRIGHT_RUNTIME` → 仓库 `.runtime/playwright` → 托管目录 `$DSH_HOME/data/dsh-slidestudio/playwright-runtime` → 健康的 `~/.codex` → 机器已有 Playwright），均缺失时在后台自动安装，不要求机器预装 `npm`。离线环境与手动检查方式见 [安装与运行说明](INSTALL-DSH.md#渲染运行时)。

## 核心功能

- **多格式参考资料解析**：在 Create Hub 直接上传 PPTX、DOCX、XLSX、PDF、图片和文本，自动提取真实表格与多级图表分类并追踪阅读溯源，拒绝凭空编造数据。
- **YAML PPTD v2 单一事实源**：文本、形状、表格与图表按确定性几何坐标保存，手改与 AI 修改读写同一份文稿，告别整页贴图。
- **真实浏览器光栅质检**：交付前基于真实 Chromium 渲染像素检查对比度、光晕与渐变遮挡，拦截文字重叠与排版异常。
- **画布直编与母版模式（Layout Mode）**：所见即所得调整文字、形状、表格与图表数据；独立母版/版式轨道统一全稿页眉、页脚与页码占位。
- **批注联动 AI 与一键回滚**：框选指定元素下发批量批注，AI 在授权范围内精修；动笔前自动快照，支持跨重启写锁保护与断线恢复。
- **混合原生可编辑 PPTX 导出**：文本、矢量形状与图表编译为原生 OOXML 对象并内嵌真实 Excel 工作簿，可在 PowerPoint / WPS 中继续编辑。
- **多模型自由与开放 MCP**：支持云端、本地与内网模型，中英双语跟随 DSH 语言设置，同时内置宿主无关核心与标准 `slides-mcp` 服务。

## 数据与升级

新安装的项目保存在 `$DSH_HOME/data/dsh-slidestudio/workspace`，不随插件卸载而删除。已连接的源码工作区继续使用原目录，位置记录在 `$DSH_HOME/data/dsh-slidestudio/workspace.json`。

官方插件管理器目前通过卸载后重新安装来升级。**从 0.2.0 或旧名 `dsh-openslides` 升级前，先按[迁移说明](INSTALL-DSH.md#旧版本迁移)保留项目**；旧版本尚未使用固定数据目录。

源码开发、运行时要求与数据位置见 [INSTALL-DSH.md](INSTALL-DSH.md)。

## 源码开发

要求 Node.js `^22.19.0 || >=24.11.0` 和 npm。在克隆后的仓库根目录运行：

```sh
npm run setup:dev
```

这一命令依次安装锁定依赖、构建原生包、准备固定浏览器并启动产品；
Ctrl+C 停止本次服务。已初始化的仓库用 `npm start`，不必重新安装。

打开 `http://127.0.0.1:13080`，编辑器在 `http://127.0.0.1:55200`。
安装需要联网；生成前在设置中配置模型。开发使用独立的 `.dsh/home`，
不会向桌面端的 Home 启动第二个 Host。
端口被占用时，通过 `SLIDES_DSH_PORT` 和 `SLIDES_EDITOR_PORT` 选择空闲端口，
保留其他正在运行的服务。

日常构建用 `npm run build:native`；完整构建（含旧版应用）用 `npm run build`。
完整构建后类型检查用 `npm run typecheck`，原生包测试用 `npm run test:native`，
编辑器测试用 `npm test -w @open-slidestudio/native-web`。
`npm run dev` 仅启动已归档的旧版 web/API，不是正常产品入口。
代理开发流程与测试边界见 [AGENTS.md](AGENTS.md)。

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。

## 生成会话与工作区

生成会话不出现在工作侧栏。新会话以子代理身份创建，分组、平铺和搜索都不列出。升级前留下的生成会话会在插件启动时归档，原来的「演示文稿 · SlideStudio」工作区登记一并删除，会话日志和文稿目录不动。旧文稿再次交给 AI 修改时，对应的旧会话会取消归档，重新出现在侧栏里。

从归档列表打开生成会话时，可以查看生成记录，输入框会显示「在演示文稿中继续」。点击会打开对应 PPT；内容修改、继续或停止生成都在编辑器完成。普通工作会话仍可正常输入。

升级会自动整理能识别的旧 PPT 会话。官方工作区以会话最初的工作目录为准，因此来自不同旧目录的记录可能分成几个组；已有工作区名称会保留。当前官方接口没有独立的插件会话隐藏开关，平铺视图和搜索仍能看到这些记录。
