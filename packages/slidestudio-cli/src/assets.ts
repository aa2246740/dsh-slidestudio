import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { AssetArgs } from "./args.js";
import { printJson, repoRoot } from "./paths.js";

export const CJK_FONTS = [
  "LXGWWenKaiLite-400.woff2",
  "NotoSansSC-400.woff2",
  "NotoSansSC-700.woff2",
  "NotoSansSC-Black-900.woff2",
  "NotoSerifSC-400.woff2",
  "NotoSerifSC-700.woff2",
  "SmileySans-400.woff2",
];

const execFileAsync = promisify(execFile);
const hashPattern = /^[a-f0-9]{64}$/i;
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9a-z]+(?:[.-][0-9a-z]+)*)?$/i;
const previewPath = /^themes\/[a-z0-9-]+\/[a-z0-9-]+\/preview-strip\.jpg$/;
const maximumArchiveBytes = 128 * 1024 * 1024;

export function assetDir(dataRoot: string): string {
  return path.join(dataRoot, "assets");
}

export function bundledFontsDir(root: string): string {
  return path.join(root, "apps", "native-web", "public", "fonts");
}

function hasCjk(dir: string): boolean {
  return CJK_FONTS.every((file) => statSync(path.join(dir, file), { throwIfNoEntry: false })?.isFile());
}

export function resolveFontsDir(root: string, dataRoot: string): string {
  const bundled = bundledFontsDir(root);
  if (hasCjk(bundled)) return bundled;
  const cached = path.join(assetDir(dataRoot), "fonts");
  return hasCjk(cached) ? cached : bundled;
}

export function resolveFontFile(root: string, dataRoot: string, file: string): string {
  const resolved = path.join(resolveFontsDir(root, dataRoot), file);
  return existsSync(resolved) ? resolved : path.join(bundledFontsDir(root), file);
}

export function warnMissingAssets(root: string, dataRoot: string): void {
  const dir = resolveFontsDir(root, dataRoot);
  if (existsSync(dir) && !hasCjk(dir)) process.stderr.write("Run: slidestudio assets install\n");
}

export function hasThemePreview(root: string, dataRoot: string, category: string, slug: string): boolean {
  const file = path.join(category, slug, "preview-strip.jpg");
  return Boolean(resolveThemePreviewRoot(root, [{ relativePath: file }], assetDir(dataRoot)));
}

export function resolveThemePreviewRoot(
  root: string,
  entries: readonly { relativePath: string }[],
  cache = process.env.SLIDESTUDIO_ASSETS_DIR,
): string | undefined {
  const candidates = [path.join(root, "themes"), cache ? path.join(cache, "themes") : undefined];
  return candidates.find((dir) => dir && entries.every(({ relativePath }) => existsSync(path.join(dir, relativePath))));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function releaseAssets(root: string): { version: string; sha256?: string } {
  const cliMetadata: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (isRecord(cliMetadata) && isRecord(cliMetadata.standaloneAssets)) {
    const { version, sha256 } = cliMetadata.standaloneAssets;
    if (typeof version === "string" && typeof sha256 === "string") return { version, sha256 };
  }
  const devManifest = readJson(path.join(root, "dsh-slidestudio", "package.json"));
  if (isRecord(devManifest) && typeof devManifest.version === "string") return { version: devManifest.version };
  throw new Error("Could not find the release version for SlideStudio assets");
}

function status(root: string, dataRoot: string) {
  const directory = assetDir(dataRoot);
  const bundled = hasCjk(bundledFontsDir(root));
  const hydrated = hasCjk(path.join(directory, "fonts"));
  const file = path.join(directory, "manifest.json");
  const manifest = existsSync(file) ? readJson(file) : undefined;
  const fontsDir = resolveFontsDir(root, dataRoot);
  return {
    directory,
    bundled,
    hydrated,
    fontsDir,
    cjkFontCount: CJK_FONTS.filter((font) => existsSync(path.join(fontsDir, font))).length,
    version: isRecord(manifest) && typeof manifest.version === "string" ? manifest.version : undefined,
    sha256: isRecord(manifest) && typeof manifest.sha256 === "string" ? manifest.sha256 : undefined,
  };
}

function writeStatus(root: string, options: AssetArgs): void {
  const result = status(root, options.dataRoot);
  if (options.json) printJson(result);
  else {
    const state = result.bundled ? "bundled" : result.hydrated ? "installed" : "missing";
    process.stdout.write(
      `Assets: ${state}${result.version ? ` (${result.version})` : ""}\nFonts: ${result.fontsDir}\n`,
    );
    warnMissingAssets(root, options.dataRoot);
  }
}

async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function archiveEntry(line: string): string {
  return line.replace(/^\.\//, "").replace(/\/$/, "");
}

function allowedDirectory(entry: string): boolean {
  return entry === "" || entry === "fonts" || /^themes(?:\/[a-z0-9-]+){0,2}$/.test(entry);
}

function expectedAssetFiles(root: string): Set<string> {
  const required = new Set(CJK_FONTS.map((file) => `fonts/${file}`));
  const themes = path.join(root, "themes");
  for (const category of readdirSync(themes, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    const categoryDir = path.join(themes, category.name);
    for (const slug of readdirSync(categoryDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
      const preview = `themes/${category.name}/${slug.name}/preview-strip.jpg`;
      if (previewPath.test(preview) && existsSync(path.join(categoryDir, slug.name, "design.md")))
        required.add(preview);
    }
  }
  return required;
}

async function runTar(args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C", COPYFILE_DISABLE: "1" };
  delete env.TAR_OPTIONS;
  const { stdout } = await execFileAsync("tar", args, { env, timeout: 60_000, windowsHide: true });
  return stdout.trimEnd().split("\n");
}

async function inspectArchive(archive: string, expected: Set<string>): Promise<Set<string>> {
  const [entries, modes] = await Promise.all([runTar(["-tzf", archive]), runTar(["-tvzf", archive])]);
  if (entries.length !== modes.length) throw new Error("Could not verify archive entry types");
  const files = new Set<string>();
  let totalBytes = 0;
  for (const [index, raw] of entries.entries()) {
    if (raw.startsWith("/")) throw new Error(`Unsafe absolute archive path: ${JSON.stringify(raw)}`);
    const entry = archiveEntry(raw);
    const mode = modes[index] ?? "";
    const kind = mode.charAt(0);
    if (kind === "d" && raw.endsWith("/") && allowedDirectory(entry)) continue;
    if (kind !== "-" || (entry !== "manifest.json" && !expected.has(entry)) || files.has(entry)) {
      throw new Error(`Unsafe or unexpected asset archive entry: ${JSON.stringify(raw)}`);
    }
    // GNU tar 与 bsdtar 的详细清单分别使用 owner/group 与 link-count owner group。
    const fields = mode.split(/\s+/);
    const size = Number(fields[fields[1]?.includes("/") ? 2 : 4]);
    totalBytes += size;
    if (!Number.isSafeInteger(size) || size < 1 || totalBytes > maximumArchiveBytes) {
      throw new Error("Asset archive has an invalid size or exceeds the unpacked size limit");
    }
    files.add(entry);
  }
  if (!files.delete("manifest.json")) throw new Error("Asset archive has no manifest.json");
  const missing = [...expected].find((entry) => !files.has(entry));
  if (missing) throw new Error(`Asset archive is missing ${missing}`);
  return files;
}

async function verifyExtracted(dir: string, files: Set<string>, version: string) {
  const manifest: unknown = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  if (!isRecord(manifest) || manifest.version !== version || !Array.isArray(manifest.files)) {
    throw new Error(`Invalid asset manifest or version mismatch (expected ${version})`);
  }
  for (const record of manifest.files) {
    if (!isRecord(record) || typeof record.path !== "string" || !files.delete(record.path)) {
      throw new Error("Asset manifest does not match the archive file list");
    }
    const file = path.join(dir, record.path);
    const info = await stat(file);
    if (!info.isFile() || info.size !== record.bytes || (await sha256(file)) !== record.sha256) {
      throw new Error(`Asset file size or SHA-256 mismatch: ${record.path}`);
    }
  }
  if (files.size > 0) throw new Error("Asset manifest does not cover every extracted file");
  return manifest;
}

function checksum(text: string): string {
  const [hash = ""] = text.trim().split(/\s+/, 1);
  if (!hashPattern.test(hash)) throw new Error("Expected a 64-digit hexadecimal SHA-256");
  return hash.toLowerCase();
}

async function fetchHttps(source: string) {
  const signal = AbortSignal.timeout(120_000);
  let url = new URL(source);
  for (let redirects = 0; redirects < 6; redirects += 1) {
    if (url.protocol !== "https:") throw new Error("Asset downloads require HTTPS");
    const response = await fetch(url, { redirect: "manual", signal });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`Asset download failed (HTTP ${response.status})`);
    }
    return response.body;
  }
  throw new Error("Too many redirects while downloading assets");
}

async function* boundedBody(body: ReadableStream<Uint8Array>, limit: number) {
  const reader = body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) throw new Error("Asset download exceeds the size limit");
      yield chunk.value;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

async function downloadChecksum(url: string): Promise<string> {
  const chunks = [];
  for await (const chunk of boundedBody(await fetchHttps(url), 4096)) chunks.push(chunk);
  return checksum(Buffer.concat(chunks).toString("utf8"));
}

async function copyLocalArchive(source: string, archive: string, expected?: string): Promise<string | undefined> {
  const sidecars = [source.replace(/\.tar\.gz$/, ".sha256"), `${source}.sha256`];
  const sidecar = sidecars.find((file) => file !== source && existsSync(file));
  const hash = expected ?? (sidecar ? checksum(await readFile(sidecar, "utf8")) : undefined);
  const info = await stat(source);
  if (!info.isFile() || info.size > maximumArchiveBytes)
    throw new Error("Expected a regular asset archive under 128 MiB");
  await copyFile(source, archive);
  return hash;
}

async function sourceArchive(options: AssetArgs, release: ReturnType<typeof releaseAssets>, archive: string) {
  const version = options.version ?? release.version;
  if (!versionPattern.test(version)) throw new Error("Expected an asset version in x.y.z format");
  const supplied = options.sha256 ?? (process.env.SLIDESTUDIO_ASSETS_SHA256?.trim() || undefined);
  let expected = supplied === undefined ? undefined : checksum(supplied);

  if (options.from) {
    expected = await copyLocalArchive(options.from, archive, expected);
  } else {
    const override = options.url ?? (process.env.SLIDESTUDIO_ASSETS_URL?.trim() || undefined);
    const base = `https://github.com/aa2246740/dsh-slidestudio/releases/download/v${version}/slidestudio-assets-v${version}`;
    if (!expected && !override) {
      expected =
        version === release.version && release.sha256
          ? checksum(release.sha256)
          : await downloadChecksum(`${base}.sha256`);
    }
    const body = await fetchHttps(override ?? `${base}.tar.gz`);
    await pipeline(boundedBody(body, maximumArchiveBytes), createWriteStream(archive));
  }

  if ((await stat(archive)).size > maximumArchiveBytes) throw new Error("Asset archive is too large");
  const actual = await sha256(archive);
  if (expected && actual !== expected)
    throw new Error(`Asset archive SHA-256 mismatch (expected ${expected}, got ${actual})`);
  return { version, sha256: actual };
}

async function publishCache(staging: string, directory: string): Promise<void> {
  const lock = `${directory}.installing`;
  await mkdir(lock);
  const previous = path.join(lock, "previous");
  try {
    if (existsSync(directory)) await rename(directory, previous);
    try {
      await rename(staging, directory);
    } catch (error) {
      if (existsSync(previous)) await rename(previous, directory);
      throw error;
    }
    await rm(previous, { recursive: true, force: true });
  } finally {
    // 如果恢复旧目录失败，保留旧缓存供恢复。
    if (!existsSync(previous)) await rm(lock, { recursive: true, force: true });
  }
}

export async function runAssets(options: AssetArgs): Promise<void> {
  const root = repoRoot();
  if (options.action === "install" && shouldInstall(root, options)) {
    await mkdir(options.dataRoot, { recursive: true });
    const work = await mkdtemp(path.join(options.dataRoot, ".assets-"));
    try {
      const archive = path.join(work, "pack.tar.gz");
      const staging = path.join(work, "verified");
      const receipt = await sourceArchive(options, releaseAssets(root), archive);
      const files = await inspectArchive(archive, expectedAssetFiles(root));
      await mkdir(staging);
      await runTar(["-xzf", archive, "-C", staging, "--no-same-owner", "--no-same-permissions"]);
      const manifest = await verifyExtracted(staging, files, receipt.version);
      await writeFile(path.join(staging, "manifest.json"), JSON.stringify({ ...manifest, ...receipt }, null, 2) + "\n");
      await publishCache(staging, assetDir(options.dataRoot));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  writeStatus(root, options);
}

function shouldInstall(root: string, options: AssetArgs): boolean {
  return Boolean(
    !hasCjk(bundledFontsDir(root)) ||
    options.from ||
    options.url ||
    options.version ||
    options.sha256 ||
    process.env.SLIDESTUDIO_ASSETS_URL ||
    process.env.SLIDESTUDIO_ASSETS_SHA256,
  );
}
