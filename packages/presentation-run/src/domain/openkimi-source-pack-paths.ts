import fs from "node:fs";
import path from "node:path";

export class OpenKimiSourcePackError extends Error {
  override readonly name = "OpenKimiSourcePackError";
}

export function assertSamePaths(expected: readonly string[], actual: readonly string[], sourceRoot: string): void {
  const missing = expected.filter((candidate) => !actual.includes(candidate));
  const added = actual.filter((candidate) => !expected.includes(candidate));
  if (missing.length > 0 || added.length > 0) {
    const chunks: string[] = [];
    if (missing.length > 0) chunks.push(`missing ${missing.join(", ")}`);
    if (added.length > 0) chunks.push(`added ${added.join(", ")}`);
    throw new OpenKimiSourcePackError(`source pack file set mismatch at ${sourceRoot}: ${chunks.join("; ")}`);
  }
}

export function assertSafeRelativePath(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\\") || value.includes("\0")) {
    throw new OpenKimiSourcePackError(`invalid source relative path: ${String(value)}`);
  }
  if (path.posix.isAbsolute(value)) {
    throw new OpenKimiSourcePackError(`absolute source path is forbidden: ${value}`);
  }
  const parts = value.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw new OpenKimiSourcePackError(`unsafe source relative path: ${value}`);
  }
  return value;
}

export function resolveSourceFile(sourceRoot: string, relativePath: string): string {
  const safePath = assertSafeRelativePath(relativePath);
  const absoluteRoot = path.resolve(sourceRoot);
  const candidate = path.resolve(absoluteRoot, ...safePath.split("/"));
  if (candidate === absoluteRoot || !candidate.startsWith(`${absoluteRoot}${path.sep}`)) {
    throw new OpenKimiSourcePackError(`source path escapes root: ${relativePath}`);
  }
  return candidate;
}

export function safeLstat(filePath: string, label: string): fs.Stats {
  try {
    return fs.lstatSync(filePath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new OpenKimiSourcePackError(`cannot stat ${label}: ${detail}`);
  }
}

export function listThemeDesignPaths(themesRoot: string): string[] {
  const absoluteRoot = path.resolve(themesRoot);
  const rootStat = safeLstat(absoluteRoot, "themes root");
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new OpenKimiSourcePackError(`themes root is not a regular directory: ${absoluteRoot}`);
  }
  const found: string[] = [];
  for (const group of fs
    .readdirSync(absoluteRoot, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const groupPath = resolveSourceFile(absoluteRoot, group.name);
    const groupStat = safeLstat(groupPath, `themes/${group.name}`);
    if (groupStat.isSymbolicLink()) {
      throw new OpenKimiSourcePackError(`symbolic links are forbidden in themes root: ${group.name}`);
    }
    if (!groupStat.isDirectory()) continue;
    for (const slug of fs
      .readdirSync(groupPath, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const slugRel = `${group.name}/${slug.name}`;
      const slugPath = resolveSourceFile(absoluteRoot, slugRel);
      const slugStat = safeLstat(slugPath, `themes/${slugRel}`);
      if (slugStat.isSymbolicLink()) {
        throw new OpenKimiSourcePackError(`symbolic links are forbidden in themes root: ${slugRel}`);
      }
      if (!slugStat.isDirectory()) continue;
      const designRel = `${slugRel}/design.md`;
      const designPath = resolveSourceFile(absoluteRoot, designRel);
      if (!fs.existsSync(designPath)) continue;
      const designStat = safeLstat(designPath, `themes/${designRel}`);
      if (designStat.isSymbolicLink() || !designStat.isFile()) {
        throw new OpenKimiSourcePackError(`theme design entry must be a regular file: ${designRel}`);
      }
      found.push(assertSafeRelativePath(`reference/design_system/${designRel}`));
    }
  }
  return found.sort();
}
