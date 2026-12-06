import { execFile } from "node:child_process";
import { constants, existsSync } from "node:fs";
import { access, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { bundledFontsDir, hasThemePreview, resolveFontsDir } from "./assets.js";
import { printJson, projectsDir, repoRoot } from "./paths.js";

const execFileAsync = promisify(execFile);
const playwrightVersion = "1.61.1";
const chromiumRevision = "1228";
const expectedThemes = 16;

async function directories(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function listThemes(root: string, dataRoot: string) {
  const themesRoot = path.join(root, "themes");
  const entries = [];
  for (const category of await directories(themesRoot)) {
    for (const slug of await directories(path.join(themesRoot, category))) {
      const folder = path.join(themesRoot, category, slug);
      const design = path.join(folder, "design.md");
      if (!existsSync(design)) continue;
      const markdown = await readFile(design, "utf8");
      const heading = /^# (.+)$/m.exec(markdown)?.[1];
      const title =
        heading
          ?.replace(/^SlideStudio Design System: /, "")
          .replace(/\s+\(`[^`]+`\)$/, "")
          .replace(/\s+— Design System$/, "")
          .trim() || slug;
      entries.push({
        id: `${category}/${slug}`,
        category,
        slug,
        title,
        hasPreview: hasThemePreview(root, dataRoot, category, slug),
      });
    }
  }
  return entries;
}

async function queryProjects(dataRoot: string) {
  const projectsRoot = projectsDir(dataRoot);
  const projects = [];
  let dirs;
  try {
    dirs = await directories(projectsRoot);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  for (const projectId of dirs) {
    const projectRoot = path.join(projectsRoot, projectId);
    const manifests = await readdir(projectRoot, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    if (manifests.some((file) => file.isFile() && file.name.endsWith(".pptd"))) {
      projects.push({ projectId, projectRoot });
    }
  }
  return projects;
}

async function inspectBrowserRuntime(root: string) {
  const explicit = process.env.SLIDESTUDIO_PLAYWRIGHT_RUNTIME?.trim();
  const local = path.join(root, ".runtime", "playwright", "runtime.mjs");
  const managed = path.resolve(
    process.env.DSH_HOME || path.join(homedir(), ".dsh"),
    "data",
    "dsh-slidestudio",
    "playwright-runtime",
    "runtime.mjs",
  );
  const global = path.join(homedir(), ".codex", "playwright-runtime", "runtime.mjs");
  const file = explicit ? path.resolve(explicit) : ([local, managed, global].find(existsSync) ?? local);
  try {
    await access(file, constants.R_OK);
    const runtime: unknown = await import(pathToFileURL(file).href);
    if (
      !runtime ||
      typeof runtime !== "object" ||
      !("verifyPinnedRuntime" in runtime) ||
      typeof runtime.verifyPinnedRuntime !== "function"
    )
      throw new Error("verifyPinnedRuntime is missing");
    const pin: unknown = runtime.verifyPinnedRuntime();
    if (
      !pin ||
      typeof pin !== "object" ||
      !("playwrightVersion" in pin) ||
      !("chromiumRevision" in pin) ||
      !("executablePath" in pin) ||
      typeof pin.executablePath !== "string"
    ) {
      throw new Error("runtime did not report its Playwright version, Chromium revision and executable");
    }
    if (pin.playwrightVersion !== playwrightVersion || pin.chromiumRevision !== chromiumRevision) {
      throw new Error(
        `expected Playwright ${playwrightVersion} / Chromium ${chromiumRevision}, found ${String(pin.playwrightVersion)} / ${String(pin.chromiumRevision)}`,
      );
    }
    await access(pin.executablePath, constants.X_OK);
    return { ready: true, path: file, playwrightVersion, chromiumRevision };
  } catch (error) {
    return { ready: false, path: file, playwrightVersion, chromiumRevision, error: errorMessage(error) };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function fontCount(root: string, dataRoot: string) {
  const dirs = new Set([bundledFontsDir(root), resolveFontsDir(root, dataRoot)]);
  const entries = (await Promise.all([...dirs].map((dir) => readdir(dir, { withFileTypes: true })))).flat();
  return new Set(entries.filter((entry) => entry.isFile() && entry.name.endsWith(".woff2")).map((entry) => entry.name))
    .size;
}

async function inventory(root: string, dataRoot: string) {
  const [themes, fonts, playwright] = await Promise.all([
    listThemes(root, dataRoot),
    fontCount(root, dataRoot),
    inspectBrowserRuntime(root),
  ]);
  return { themeCount: themes.length, fontCount: fonts, playwright };
}

export async function themes(dataRoot: string, json: boolean) {
  const entries = await listThemes(repoRoot(), dataRoot);
  if (json) printJson(entries);
  else for (const entry of entries) process.stdout.write(`${entry.id}\t${entry.title}\n`);
}

export async function status(dataRoot: string, json: boolean) {
  const [projects, assets] = await Promise.all([queryProjects(dataRoot), inventory(repoRoot(), dataRoot)]);
  if (json) printJson({ dataRoot, projects, ...assets });
  else {
    process.stdout.write(`Data root: ${dataRoot}\nProjects: ${projects.length}\n`);
    for (const project of projects) process.stdout.write(`${project.projectId}\t${project.projectRoot}\n`);
    process.stdout.write(
      `Themes: ${assets.themeCount}\nWOFF2 fonts: ${assets.fontCount}\nPlaywright: ${playwrightStatus(assets.playwright)}\n`,
    );
  }
}

async function checkBinary(command: string, flag: string) {
  try {
    const { stdout, stderr } = await execFileAsync(command, [flag], { timeout: 3000, windowsHide: true });
    return { ok: true, version: (stdout.trim() || stderr.trim()).split(/\r?\n/)[0] ?? "" };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

function nodeSupported(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return (major === 22 && minor >= 19) || (major === 24 && minor >= 11) || major > 24;
}

function playwrightStatus(runtime: Awaited<ReturnType<typeof inspectBrowserRuntime>>): string {
  return runtime.ready ? `ready (${runtime.path})` : `unavailable (${runtime.error})`;
}

export async function doctor(json: boolean) {
  const [assets, soffice, pdffonts, pdftoppm, dotnet] = await Promise.all([
    inventory(repoRoot(), path.join(homedir(), ".slidestudio")),
    checkBinary("soffice", "--version"),
    checkBinary("pdffonts", "-v"),
    checkBinary("pdftoppm", "-v"),
    checkBinary("dotnet", "--version"),
  ]);
  const checks = {
    node: {
      ok: nodeSupported(process.versions.node),
      version: process.versions.node,
      required: "^22.19.0 || >=24.11.0",
    },
    soffice,
    pdffonts,
    pdftoppm,
    dotnet,
  };
  if (json) printJson({ ...checks, ...assets, expectedThemeCount: expectedThemes });
  else {
    for (const [name, result] of Object.entries(checks)) {
      const detail = result.ok
        ? result.version
        : ("error" in result && result.error) || `unsupported ${result.version}`;
      process.stdout.write(`${name}: ${detail}\n`);
    }
    process.stdout.write(
      `Themes: ${assets.themeCount}/${expectedThemes}\nWOFF2 fonts: ${assets.fontCount}\nPlaywright: ${playwrightStatus(assets.playwright)}\n`,
    );
  }
}
