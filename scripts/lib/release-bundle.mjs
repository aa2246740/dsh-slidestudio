/**
 * 发布包（dsh-slidestudio）的运行时包清单与生产依赖闭包解析。
 * 由 dsh-slidestudio/scripts/release.mjs 与 scripts/quality/check-security.mjs 共同引用，
 * 保证实际打包产物与安全审计暴露面分级使用同一套单一事实来源。
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

export const RUNTIME_PACKAGES = [
  "pptd-v2",
  "canvas-session",
  "exporter-native",
  "project-store",
  "presentation-run",
  "slides-tools",
  "slides-mcp",
  "slides-runtime",
  "dsh-slides-host",
];

export const BUNDLED_NODE_MODULES = [
  "yaml",
  "zod",
  "fonteditor-core",
  "@xmldom/xmldom",
  "jszip",
  "lie",
  "pako",
  "readable-stream",
  "setimmediate",
  "https",
  "image-size",
  "pptxgenjs",
  // Pure-JS unzip & PDF extraction used by canonical slide tools and native-web materials; sharp/@napi-rs/canvas stay unbundled.
  "fflate",
  "unpdf",
  // Host-agnostic core agent loop dependencies (hoisted once to keep ESM identity and tarball size clean).
  "@earendil-works/pi-ai",
  "@earendil-works/pi-agent-core",
  ...RUNTIME_PACKAGES.map((pkg) => `@open-slidestudio/${pkg}`),
];

export function resolveBundledSource(repoRoot, name) {
  return name.startsWith("@open-slidestudio/")
    ? join(repoRoot, "packages", name.split("/")[1])
    : join(repoRoot, "node_modules", name);
}

/**
 * 解析某个包的直接生产依赖（与 release.mjs 打包规则一致：跳过 @deepseek-ai/* 与 @open-slidestudio/*）。
 */
export function resolveProductionChildren(packageDir, packageName) {
  const manifestPath = join(packageDir, "package.json");
  const metadata = JSON.parse(readFileSync(manifestPath, "utf8"));
  const requireFromPackage = createRequire(manifestPath);
  const children = [];
  for (const child of Object.keys(metadata.dependencies ?? {})) {
    if (child.startsWith("@deepseek-ai/") || child.startsWith("@open-slidestudio/")) continue;
    const childManifest = requireFromPackage.resolve
      .paths(`${child}/package.json`)
      ?.map((base) => join(base, child, "package.json"))
      .find((file) => existsSync(file));
    if (!childManifest) {
      throw new Error(`missing production dependency: ${child} from ${packageName}`);
    }
    const dir = dirname(childManifest);
    children.push({ name: child, dir, realDir: realpathSync(dir) });
  }
  return { metadata, children };
}

/**
 * 递归解析 dsh-slidestudio 发布 tarball 实际打包的全部包 realpath 闭包。
 */
export function resolveShippedDependencyClosure(repoRoot) {
  const realPaths = new Set();
  const packages = new Map();

  function visit(name, sourceDir) {
    if (!existsSync(sourceDir)) {
      throw new Error(`missing dependency: ${name}`);
    }
    const realDir = realpathSync(sourceDir);
    if (realPaths.has(realDir)) return;
    realPaths.add(realDir);

    const { metadata, children } = resolveProductionChildren(sourceDir, name);
    packages.set(realDir, {
      name: metadata.name ?? name,
      version: metadata.version ?? "unknown",
      realPath: realDir,
      repoRelPath: relative(repoRoot, realDir).split("\\").join("/"),
    });

    for (const child of children) {
      visit(child.name, child.dir);
    }
  }

  for (const name of BUNDLED_NODE_MODULES) {
    visit(name, resolveBundledSource(repoRoot, name));
  }

  return {
    realPaths,
    packages: [...packages.values()].sort((a, b) => a.repoRelPath.localeCompare(b.repoRelPath)),
  };
}
