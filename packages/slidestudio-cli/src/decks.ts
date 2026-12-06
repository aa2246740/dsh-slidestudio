import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FontEmbedOptions, FontFaceSource } from "@open-slidestudio/exporter-native";
import { resolveFontFile, resolveFontsDir, warnMissingAssets } from "./assets.js";
import { printJson, projectsDir, repoRoot } from "./paths.js";

export async function newDeck({ title, dataRoot, json }: { title: string; dataRoot: string; json: boolean }) {
  const { createEmptyProject } = await import("@open-slidestudio/pptd-v2");
  const projectId = `cli-${randomBytes(12).toString("hex")}`;
  const projectRoot = path.join(projectsDir(dataRoot), projectId);
  await mkdir(path.dirname(projectRoot), { recursive: true });
  await mkdir(projectRoot);
  try {
    createEmptyProject(projectRoot, { title });
  } catch (error) {
    await rm(projectRoot, { recursive: true, force: true });
    throw error;
  }

  if (json) printJson({ projectId, projectRoot });
  else process.stdout.write(`${projectId}\t${projectRoot}\n`);
}

async function bundledFonts(dataRoot: string): Promise<FontEmbedOptions> {
  const root = repoRoot();
  const publicDir = path.join(root, "apps", "native-web", "public");
  warnMissingAssets(root, dataRoot);
  const css = (await readFile(path.join(publicDir, "fonts.css"), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  const families = new Map<string, FontFaceSource[]>();
  for (const [, block = ""] of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
    const family = /font-family:\s*([^;]+);/
      .exec(block)?.[1]
      ?.trim()
      .replace(/^["']|["']$/g, "");
    const src = /src:\s*url\(\s*["']?([^"')]+)["']?\s*\)/.exec(block)?.[1]?.trim();
    if (!family || !src) continue;
    const weight = Number(/font-weight:\s*(\d+)/.exec(block)?.[1] ?? 400);
    const style = /font-style:\s*italic\s*;/.test(block) ? "italic" : "normal";
    const faces = families.get(family) ?? [];
    const file = src.startsWith("./fonts/")
      ? resolveFontFile(root, dataRoot, path.basename(src))
      : path.resolve(publicDir, src);
    if (!existsSync(file)) continue;
    faces.push({ weight, style, file });
    families.set(family, faces);
  }
  if (families.size === 0) throw new Error("No bundled font faces found in fonts.css");
  return { fontsDir: resolveFontsDir(root, dataRoot), families };
}

function resolveProject(project: string, dataRoot: string): string {
  if (project === path.basename(project)) {
    const managed = path.join(projectsDir(dataRoot), project);
    if (project !== "." && project !== ".." && existsSync(managed)) return managed;
  }
  return path.resolve(project);
}

export async function exportDeck(options: {
  project: string;
  dataRoot: string;
  out: string;
  embedFonts: boolean;
  json: boolean;
}) {
  const { exportProjectToPptx } = await import("@open-slidestudio/exporter-native");
  const project = resolveProject(options.project, options.dataRoot);
  const embedFonts = options.embedFonts ? await bundledFonts(options.dataRoot) : undefined;
  const { data, report } = await exportProjectToPptx(project, { embedFonts });

  const parent = path.dirname(options.out);
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(path.join(parent, ".slidestudio-"));
  try {
    const staged = path.join(temporary, "deck.pptx");
    await writeFile(staged, data);
    await rename(staged, options.out);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  if (options.json) printJson({ out: options.out, report });
  else process.stdout.write(`${options.out}\n`);
}
