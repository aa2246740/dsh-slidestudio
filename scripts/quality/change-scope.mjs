#!/usr/bin/env node
/**
 * 共享变更范围分类器（供 .husky/pre-commit 与 .github/workflows/quality.yml 共用）。
 * 采用严格白名单 + fail-closed 策略：仅当全部变更路径均属于纯展示文档/媒体时返回 `docs`，
 * 其余任何情况（空列表、测试输入 CONTEXT.md、docs/editor-oracle/**、docs/api/**、代码或配置）一律返回 `full`。
 */
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DOC_RE = /^(?:README(?:\.[\w-]+)?\.md|INSTALL-DSH\.md|AGENTS\.md|LEGACY\.md)$/;
const PLUGIN_DOC_RE = /^dsh-slidestudio\/README\.md$/;
const SAFE_DOCS_MD_RE = /^docs\/.+\.md$/;
const SAFE_DOCS_MEDIA_RE = /^docs\/media\/.+\.(?:png|jpe?g|webp|gif|svg)$/i;

export function normalizeRepoPath(rawPath) {
  if (typeof rawPath !== "string") return "";
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) return "";
  return normalized;
}

export function isDocsOnlyPath(rawPath) {
  const file = normalizeRepoPath(rawPath);
  if (!file) return false;
  if (ROOT_DOC_RE.test(file) || PLUGIN_DOC_RE.test(file)) return true;
  if (file.startsWith("docs/editor-oracle/") || file.startsWith("docs/api/")) return false;
  return SAFE_DOCS_MD_RE.test(file) || SAFE_DOCS_MEDIA_RE.test(file);
}

export function classifyChangeScope(paths) {
  if (!Array.isArray(paths) || paths.length === 0) return "full";
  return paths.every(isDocsOnlyPath) ? "docs" : "full";
}

function runCli() {
  try {
    const raw = readFileSync(0, "utf8");
    const paths = raw.split("\0").filter((entry) => entry.length > 0);
    process.stdout.write(`${classifyChangeScope(paths)}\n`);
  } catch {
    process.stdout.write("full\n");
  }
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isDirectExecution()) runCli();
