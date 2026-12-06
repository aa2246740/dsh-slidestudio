# 发布独立版 SlideStudio

在装好锁定依赖的仓库中构建。默认打出精简的 `slidestudio-<version>.tgz`、独立资源包及其 SHA-256。版本取自 `dsh-slidestudio/package.json`，可用 `--version` 覆盖。

```sh
npm run build:native
node scripts/release-standalone.mjs --out output/release-standalone
node scripts/release-standalone.mjs --bundle-assets --out output/release-standalone-offline
```

精简包附带拉丁字体和主题说明。全量离线包额外带上 7 个 CJK 字体和 16 张主题预览，装包后即可使用。浏览器栅格渲染仍使用单独安装的固定 Playwright runtime。各包的压缩大小、解包字节数、SHA-256 和仓库外验证结果记录在各自的 `standalone-release-manifest.json`。

本地验证的 0.4.0 产物按十进制 MB 计。

| 产物                       |     压缩大小 |      解包大小 |
| -------------------------- | -----------: | ------------: |
| 精简 npm 包                | 20.898304 MB |  77.116626 MB |
| 全量离线 npm 包            | 59.683852 MB | 119.508324 MB |
| 独立资源包                 | 38.794925 MB |               |
| `dsh-slidestudio` 对比基线 |      73.1 MB |               |

## 安装按需资源

```sh
slidestudio assets status
slidestudio assets install
slidestudio assets install --from slidestudio-assets-v0.4.0.tar.gz
```

在线安装从对应版本的 GitHub Release 下载资源包并校验 SHA-256。本地安装可将发布的 `.sha256` 文件放在归档旁，或传入 `--sha256 <hex>`。缓存写入 `~/.slidestudio/assets`，也可用 `--data-root` 指定位置。安装后，导出会使用缓存 CJK 字体，`themes --json` 会显示主题预览可用。

## 配置 npm Trusted Publishing

1. 用有权限的 npm 账户首次发布干跑中验证过的 `slidestudio` tarball，保留同一次构建的资源包和校验文件。包登记后在 npmjs.org 打开 `slidestudio` 的 **Settings → Trusted publishing**。
2. 选择 GitHub Actions，填写所有者 `aa2246740`、仓库 `dsh-slidestudio` 和工作流文件名 `publish-standalone.yml`。允许直接执行 `npm publish`，并在保存后两天内发出首个受信任版本。[npm 文档](https://docs.npmjs.com/trusted-publishers/)
3. 手动运行工作流时，`dry_run` 默认开启，只构建、验证并上传工作流产物。关闭 `dry_run` 或推送 `v<version>` / `cli-v<version>` 标签时，工作流会自动发布至 npm（跳过已发布版本），并默认上传配套资源包与 `.sha256` 到 `v<version>` GitHub Release。
4. 若 `v<version>` GitHub Release 尚不存在，工作流会自动创建再上传；若同名文件已存在，会按字节比对一致后跳过。精简包会按包内 SHA-256 验证下载。
