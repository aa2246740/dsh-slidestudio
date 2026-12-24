#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { npmInvocation } from "./lib/npm-command.mjs";
import { resolveBundledSource, resolveProductionChildren } from "./lib/release-bundle.mjs";

const root = fs.realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const moduleRoot = path.join(root, "node_modules");
const cliPath = "packages/slidestudio-cli";
const mcpPath = "packages/slides-mcp";
const publicPath = "apps/native-web/public";
const codecNames = new Set(["sharp", "@napi-rs/canvas", "bufferutil", "utf-8-validate", "kerberos"]);
const forbidden = (name) =>
  /^@deepseek-ai\/|^@img\/|^@open-slidestudio\/dsh-slides-/.test(name) || codecNames.has(name);

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 60_000, ...options });
}

function invokeTar(args, cwd) {
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  delete env.TAR_OPTIONS;
  run("tar", args, { cwd, env });
}

function options() {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      "bundle-assets": { type: "boolean", default: false },
      "skip-smoke": { type: "boolean", default: false },
      version: { type: "string" },
    },
  });
  const manifest = readJson(path.join(root, "dsh-slidestudio/package.json"));
  const version = values.version ?? manifest.version;
  if (!/^\d+\.\d+\.\d+(?:-[0-9a-z]+(?:[.-][0-9a-z]+)*)?$/i.test(version)) {
    throw new Error("Expected a release version in x.y.z format");
  }
  const defaultOut = path.join(root, "output/release-standalone");
  const out = path.resolve(values.out ?? process.env.SLIDES_STANDALONE_OUTPUT ?? defaultOut);
  return { out, version, bundleAssets: values["bundle-assets"], skipSmoke: values["skip-smoke"] };
}

function isRuntimeFile(file) {
  const excluded = /(?:^|[\\/])(?:\.git|node_modules|fixtures|testlib|test-fixtures)(?:[\\/]|$)/;
  const excludedFile = /(?:\.test\.|\.spec\.|testkit\.|-test-fixtures\.|\.tsbuildinfo$|\.map$|^\.DS_Store$)/;
  return !excluded.test(file) && !excludedFile.test(path.basename(file));
}

function copyRuntime(rel, destination, filter = isRuntimeFile) {
  fs.cpSync(path.join(root, rel), destination, { recursive: true, dereference: true, filter });
}

function walk(dir, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) return walk(path.join(dir, entry.name), rel);
    if (!entry.isFile()) throw new Error(`Unexpected non-regular entry: ${rel}`);
    return [rel];
  });
}

function makeAssetPack(stage, version, cjkFonts) {
  const files = cjkFonts.map((name) => [`${publicPath}/fonts/${name}`, `fonts/${name}`]);
  for (const file of walk(path.join(root, "themes")).sort()) {
    if (/^[a-z0-9-]+\/[a-z0-9-]+\/preview-strip\.jpg$/.test(file)) files.push([`themes/${file}`, `themes/${file}`]);
  }
  assert.equal(files.length - cjkFonts.length, 16, "theme previews");
  const assets = path.join(stage, "assets");
  const entries = files.map(([rel, file]) => {
    const dest = path.join(assets, file);
    copyRuntime(rel, dest);
    return { path: file, sha256: sha256(dest), bytes: fs.statSync(dest).size };
  });
  writeJson(path.join(assets, "manifest.json"), { version, files: entries });
  const name = `slidestudio-assets-v${version}`;
  const tar = path.join(stage, `${name}.tar`);
  // 固定归档内的时间戳和权限。
  for (const entry of [...entries.map(({ path }) => path), "manifest.json"]) {
    const asset = path.join(assets, entry);
    fs.chmodSync(asset, 0o644);
    fs.utimesSync(asset, 0, 0);
  }
  invokeTar(["--format", "ustar", "-cf", tar, "manifest.json", ...entries.map((entry) => entry.path)], assets);
  const file = `${tar}.gz`;
  fs.writeFileSync(file, gzipSync(fs.readFileSync(tar)));
  const digest = sha256(file);
  fs.writeFileSync(path.join(stage, `${name}.sha256`), `${digest}  ${path.basename(file)}\n`);
  return { name, filename: path.basename(file), sha256: digest, bytes: fs.statSync(file).size };
}

function packageSource(name) {
  return name === "@open-slidestudio/cli" ? path.join(root, cliPath) : resolveBundledSource(root, name);
}

function productionGraph() {
  const editor = readJson(path.join(root, "apps/native-web/package.json"));
  const seeds = [
    "@open-slidestudio/cli",
    "@open-slidestudio/slides-mcp",
    "@open-slidestudio/slides-runtime",
    ...Object.keys(editor.dependencies),
  ];
  const queue = seeds.map((name) => ({ name, dir: packageSource(name) }));
  const graph = new Map();
  for (const { name, dir } of queue) {
    if (forbidden(name)) throw new Error(`Forbidden standalone dependency: ${name}`);
    const source = fs.realpathSync(dir);
    if (graph.has(source)) continue;
    const { metadata, children } = resolveProductionChildren(source, name);
    for (const child of Object.keys(metadata.dependencies ?? {})) {
      if (forbidden(child)) throw new Error(`Forbidden production dependency: ${child} from ${name}`);
      if (child.startsWith("@open-slidestudio/")) {
        children.push({ name: child, dir: packageSource(child), realDir: fs.realpathSync(packageSource(child)) });
      }
    }
    // npm ci 已解析冲突版本。沿用 node_modules 嵌套关系，每个实际目录只拷贝一次。
    const location = name.startsWith("@open-slidestudio/") ? name : path.relative(moduleRoot, source);
    assert.ok(location && !location.startsWith(".."), `Dependency outside npm node_modules: ${name}`);
    graph.set(source, { name, source, location, metadata, children });
    queue.push(...children);
  }
  return graph;
}

function copyDependency(pkg, entry) {
  const destination = path.join(pkg, "node_modules", entry.location);
  const metadata = { ...entry.metadata };
  if (entry.name.startsWith("@open-slidestudio/")) {
    const rel = path.relative(root, entry.source);
    copyRuntime(`${rel}/dist`, path.join(destination, "dist"));
    const files = ["dist"];
    if (entry.name === "@open-slidestudio/pptd-v2") {
      copyRuntime(`${rel}/src/data`, path.join(destination, "src/data"));
      files.push("src/data");
    }
    if (entry.name === "@open-slidestudio/exporter-native") {
      copyRuntime(`${rel}/assets/fa`, path.join(destination, "dist/icon-fonts"));
      replaceOnce(path.join(destination, "dist/icon-outline.js"), '"../assets/fa/"', '"./icon-fonts/"');
    }
    if (entry.name === "@open-slidestudio/slides-tools") {
      replaceOnce(
        path.join(destination, "dist/image-codec.js"),
        'const CODEC_MODULE = "sharp";\nconst defaultLoader = () => import(CODEC_MODULE);',
        'const defaultLoader = () => Promise.reject(new Error("native image codec unavailable"));',
      );
    }
    metadata.files = files;
    delete metadata.bin;
  } else {
    const pdf = entry.name === "unpdf";
    const pdfOnly = /(?:\.d\.[cm]?ts|README\.md)$/;
    fs.cpSync(entry.source, destination, {
      recursive: true,
      dereference: true,
      filter: (file) => isRuntimeFile(path.relative(entry.source, file)) && !(pdf && pdfOnly.test(file)),
    });
    if (pdf) {
      delete metadata.types;
      delete metadata.typesVersions;
      metadata.exports = {
        ".": { import: "./dist/index.mjs", require: "./dist/index.cjs" },
        "./pdfjs": "./dist/pdfjs.mjs",
      };
      for (const name of ["index.cjs", "index.mjs", "pdfjs.mjs"]) {
        const file = path.join(destination, "dist", name);
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("@napi-rs/canvas", "native canvas add-on"));
      }
    }
  }
  delete metadata.devDependencies;
  delete metadata.scripts;
  delete metadata.optionalDependencies;
  for (const peer of Object.keys(metadata.peerDependencies ?? {})) {
    if (!forbidden(peer)) continue;
    delete metadata.peerDependencies[peer];
    if (metadata.peerDependenciesMeta) delete metadata.peerDependenciesMeta[peer];
  }
  writeJson(path.join(destination, "package.json"), metadata);
}

function verifyResolution(pkg, graph) {
  for (const entry of graph.values()) {
    const from = path.join(pkg, "node_modules", entry.location, "package.json");
    const require = createRequire(from);
    for (const child of entry.children) {
      const candidate = require.resolve
        .paths(`${child.name}/package.json`)
        ?.map((base) => path.join(base, child.name, "package.json"))
        .find((file) => fs.existsSync(file));
      const target = path.join(pkg, "node_modules", graph.get(child.realDir).location, "package.json");
      assert.equal(candidate, target, `Dependency resolution: ${entry.name} -> ${child.name}`);
    }
  }
}

function stageDependencies(pkg, graph) {
  const hoisted = {};
  for (const entry of graph.values()) {
    copyDependency(pkg, entry);
    if (!entry.location.includes(`${path.sep}node_modules${path.sep}`)) hoisted[entry.name] = entry.metadata.version;
  }
  return hoisted;
}

function replaceOnce(file, before, after) {
  const source = fs.readFileSync(file, "utf8");
  assert.equal(source.split(before).length, 2, `Standalone adaptation source changed: ${file}`);
  const replaced = source.replace(before, () => after);
  fs.writeFileSync(file, replaced);
}

function adaptStandalone(pkg) {
  const app = path.join(pkg, "apps/native-web/src");
  const server = path.join(app, "server.mjs");
  // 独立包使用项目活动记录，Harness 会话日志只在插件中可读。
  const trace = "export async function readProjectSessionTrace() { return []; }\n";
  const optional =
    "export async function loadOptionalNative() { return null; }\nexport async function optionalNativeAvailable() { return false; }\n";
  fs.writeFileSync(path.join(app, "session-trace-journal.mjs"), trace);
  fs.writeFileSync(path.join(app, "optional-native.mjs"), optional);
  const pdfWorker = path.join(app, "materials/pdf-render-child.mjs");
  fs.writeFileSync(pdfWorker, fs.readFileSync(pdfWorker, "utf8").replaceAll("@napi-rs/canvas", "native canvas add-on"));
  const appImport = 'import path from "node:path";';
  replaceOnce(server, appImport, `${appImport}\nimport { resolveFontFile } from "../../../${cliPath}/dist/assets.js";`);
  const fontFile = "const file = path.resolve(path.dirname(FONTS_CSS), src[1].trim());";
  replaceOnce(
    server,
    fontFile,
    `const source = src[1].trim();
    const file = source.startsWith("./fonts/") ? resolveFontFile(ROOT, DATA_ROOT, path.basename(source)) : path.resolve(PUBLIC, source);`,
  );
  const staticCheck = "if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {";
  replaceOnce(
    server,
    staticCheck,
    `const font = /^\\/fonts\\/([\\w-]+\\.woff2)$/.exec(url.pathname)?.[1];
    if (font) {
      filePath = resolveFontFile(ROOT, DATA_ROOT, font);
      if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end(); }
    }
    ${staticCheck}`,
  );

  const catalog = path.join(pkg, "node_modules/@open-slidestudio/presentation-run/dist/catalog.js");
  const catalogImports = "resolveOpenKimiVisualRoot, verifyOpenKimiVisualPack";
  replaceOnce(catalog, catalogImports, "loadOpenKimiVisualManifest, verifyOpenKimiVisualPack");
  replaceOnce(
    catalog,
    appImport,
    `${appImport}\nimport { resolveThemePreviewRoot } from "../../../../${cliPath}/dist/assets.js";`,
  );
  const visualPack = "const visualPack = verifyOpenKimiVisualPack(repoRoot);";
  replaceOnce(
    catalog,
    visualPack,
    `const manifest = loadOpenKimiVisualManifest(visualManifestPath(repoRoot));
    const sourceRoot = resolveThemePreviewRoot(repoRoot, manifest.files);
    if (sourceRoot) verifyOpenKimiVisualPack(repoRoot, { sourceRoot });`,
  );
  replaceOnce(catalog, "visualPack.manifest.files.map", "manifest.files.map");
  const findPreview = "const root = resolveOpenKimiVisualRoot(repoRoot);";
  replaceOnce(
    catalog,
    findPreview,
    "const root = resolveThemePreviewRoot(repoRoot, visualRaw.files);\n    if (!root) return null;",
  );
  const bind = "    bindResourceRoot(options);";
  replaceOnce(
    path.join(pkg, mcpPath, "dist/cli.js"),
    bind,
    `${bind}\n    process.env.SLIDESTUDIO_ASSETS_DIR ??= path.join(options.dataRoot, "assets");`,
  );
}

function stageRuntime(pkg, { version, bundleAssets }, fonts, assetPack) {
  const copy = (rel, filter) => copyRuntime(rel, path.join(pkg, rel), filter);
  copy("apps/native-web/src", (file) => isRuntimeFile(file) && !/-fixtures\.mjs$/.test(file));
  copy(publicPath, (file) => isRuntimeFile(file) && (bundleAssets || !fonts.has(path.basename(file))));
  const references = "packages/agent-harness/reference";
  const libs = [
    "root-env",
    "feature-flags",
    "observability",
    "playwright-pin",
    "playwright-runtime-path",
    "npm-command",
  ];
  for (const rel of [
    `${references}/openkimi-source-manifest.v1.json`,
    `${references}/openkimi-visual-manifest.v1.json`,
    "LICENSE",
    "playbook",
    "config/feature-flags.json",
    "scripts/setup-browser-runtime.mjs",
    ...libs.map((name) => `scripts/lib/${name}.mjs`),
  ])
    copy(rel);
  for (const rel of walk(path.join(root, "themes"))) {
    if (/^[^/]+\/[^/]+\/design\.md$/.test(rel) || (bundleAssets && /^[^/]+\/[^/]+\/preview-strip\.jpg$/.test(rel))) {
      copy(`themes/${rel}`);
    }
  }
  for (const rel of [cliPath, mcpPath]) {
    copy(`${rel}/dist`);
    const standaloneAssets = { version, sha256: assetPack.sha256 };
    writeJson(path.join(pkg, rel, "package.json"), { type: "module", version, standaloneAssets });
  }
  adaptStandalone(pkg);
}

const toolNames = "slides_start slides_import slides_plan slides_page slides_preview slides_export slides_themes".split(
  " ",
);
const resourceMime = "text/html;profile=mcp-app";
const excludedPath =
  /(?:^|\/)(?:@deepseek-ai|@napi-rs|@img|sharp|fixtures|assets|slices(?:-zh)?|preview-strip-zh\.jpg|dsh-slides-[^/]+)(?:\/|$)/;

function assertPackContents(pkg) {
  for (const rel of walk(pkg)) {
    assert.ok(!excludedPath.test(rel) && !rel.endsWith(".node"), `Unexpected bundled path: ${rel}`);
    if (/\.(?:[cm]?[jt]s|json|md)$/.test(rel)) {
      const source = fs.readFileSync(path.join(pkg, rel), "utf8");
      assert.ok(!/@deepseek-ai\/|@napi-rs\/canvas/.test(source), `Excluded dependency reference in ${rel}`);
    }
  }
}

async function verifyMcp(cli, dataRoot, context) {
  const started = performance.now();
  const child = spawn(process.execPath, [cli, "mcp", "--data-root", dataRoot], { ...context, stdio: "pipe" });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  const closed = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const responses = [];
  const request = (method, params, id) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  const watchdog = setTimeout(() => child.kill("SIGKILL"), 30_000);
  let initializeMs;
  let toolsBytes;
  try {
    const clientInfo = { name: "release-smoke", version: "1" };
    request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo }, 1);
    for await (const line of lines) {
      const message = JSON.parse(line);
      responses.push(message.id);
      assert.equal(message.jsonrpc, "2.0");
      assert.equal(message.id, responses.length, "unexpected MCP stdout line");
      assert.ok(message.result, JSON.stringify(message.error));
      if (message.id === 1) {
        initializeMs = Math.round(performance.now() - started);
        assert.ok(initializeMs < 3000, `initialize took ${initializeMs} ms`);
        request("notifications/initialized");
        request("tools/list", {}, 2);
      } else if (message.id === 2) {
        toolsBytes = Buffer.byteLength(line);
        assert.ok(toolsBytes < 5000, `tools/list returned ${toolsBytes} bytes`);
        assert.deepEqual(message.result.tools.map(({ name }) => name).sort(), [...toolNames].sort());
        request("resources/read", { uri: "ui://slidestudio/deck-card" }, 3);
      } else if (message.id === 3) {
        assert.equal(message.result.contents[0].mimeType, resourceMime);
        request("tools/call", { name: "slides_themes", arguments: { action: "list" } }, 4);
      } else if (message.id === 4) {
        const { text } = message.result.content[0];
        assert.ok(!message.result.isError, text);
        assert.equal(JSON.parse(text).themes.length, 16);
        request("tools/call", { name: "slides_start", arguments: { title: "Editor Smoke" } }, 5);
      } else if (message.id === 5) {
        const { editorUrl } = JSON.parse(message.result.content[0].text);
        const origin = new URL(editorUrl).origin;
        for (const p of [
          "/runtime/chart-categorical-labels.js",
          "/runtime/chart-chrome.js",
          "/runtime/chart-columns.js",
          "/runtime/chart-format.js",
          "/runtime/chart-frame.js",
          "/runtime/chart-label-plan.js",
          "/runtime/chart-layout.js",
          "/runtime/chart-plan.js",
          "/runtime/chart-scale.js",
          "/runtime/chart-scatter.js",
          "/runtime/chart-semantics.js",
          "/runtime/chart-waterfall.js",
          "/fonts/IBMPlexSans-Latin-400.woff2",
          "/fonts/NotoSansSC-400.woff2",
        ]) {
          const res = await fetch(`${origin}${p}`);
          assert.equal(res.status, 200, `standalone editor GET ${p} failed`);
          assert.ok((await res.arrayBuffer()).byteLength > 0, `standalone editor GET ${p} empty`);
        }
        child.kill("SIGTERM");
      }
    }
    assert.deepEqual(await closed, { code: 0, signal: null }, stderr);
    assert.deepEqual(responses, [1, 2, 3, 4, 5]);
    return { initializeMs, toolsBytes, toolCount: toolNames.length, resourceMime, exitCode: 0 };
  } finally {
    clearTimeout(watchdog);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }
}

async function smoke(archive, graph, options, assetPack, cjkCount) {
  const temp = fs.mkdtempSync(path.join(tmpdir(), "slidestudio-release-smoke-"));
  try {
    const pkg = path.join(temp, "package");
    const cwd = path.join(temp, "work");
    fs.mkdirSync(cwd);
    const { PATH, SystemRoot } = process.env;
    const context = { cwd, env: { PATH, SystemRoot, HOME: temp, USERPROFILE: temp } };
    invokeTar(["-xzf", archive, "-C", temp], cwd);
    assertPackContents(pkg);
    verifyResolution(pkg, graph);
    const cli = path.join(pkg, cliPath, "dist/cli.js");
    const dataRoot = path.join(temp, "data");
    const json = (...args) =>
      JSON.parse(run(process.execPath, [cli, ...args, "--data-root", dataRoot, "--json"], context));
    assert.equal(run(process.execPath, [cli, "--version"], context).trim(), options.version);
    const themes = json("themes");
    assert.equal(themes.length, 16);
    assert.ok(themes.every(({ hasPreview }) => hasPreview === options.bundleAssets));
    assert.equal(json("assets").cjkFontCount, options.bundleAssets ? cjkCount : 0);
    const { projectRoot, projectId } = json("new", "Smoke Deck");
    assert.deepEqual(json("status").projects, [{ projectRoot, projectId }]);
    const from = path.join(path.dirname(archive), assetPack.filename);
    const hydrated = json("assets", "install", "--from", from, "--sha256", assetPack.sha256);
    assert.equal(hydrated.sha256, assetPack.sha256);
    assert.equal(hydrated.cjkFontCount, cjkCount);
    assert.ok(hydrated.hydrated);
    assert.ok(json("themes").every(({ hasPreview }) => hasPreview));
    const mcp = await verifyMcp(cli, dataRoot, context);
    const entry = pathToFileURL(path.join(pkg, "node_modules/@open-slidestudio/pptd-v2/dist/index.js")).href;
    const { loadProject, titleOnlyCoverPage, listComposedPage, saveProject } = await import(entry);
    const project = loadProject(projectRoot);
    project.presentation.theme = { textStyles: { title: { fontFamily: "Noto Sans SC", fontSize: 36 } } };
    listComposedPage(project, "pages/cover.pptd", titleOnlyCoverPage("季度复盘"));
    saveProject(project);
    const out = path.join(cwd, "out.pptx");
    const { report } = json("export", projectId, "--out", out);
    assert.equal(report.slideCount, 1);
    assert.ok(report.embeddedFonts.some(({ typeface }) => typeface === "Noto Sans SC"));
    const pptxBytes = fs.statSync(out).size;
    assert.ok(pptxBytes > 0);
    return { passed: true, themes: themes.length, cjkFonts: cjkCount, pptxBytes, mcp };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function main() {
  const config = options();
  const { out, version } = config;
  fs.mkdirSync(out, { recursive: true });
  const stage = fs.mkdtempSync(path.join(out, ".standalone-"));
  try {
    const pkg = path.join(stage, "package");
    const { CJK_FONTS } = await import(pathToFileURL(path.join(root, cliPath, "dist/assets.js")).href);
    const assetPack = makeAssetPack(stage, version, CJK_FONTS);
    const graph = productionGraph();
    const dependencies = stageDependencies(pkg, graph);
    stageRuntime(pkg, config, new Set(CJK_FONTS), assetPack);
    writeJson(path.join(pkg, "package.json"), {
      name: "slidestudio",
      version,
      type: "module",
      description: "Standalone SlideStudio CLI and MCP server",
      license: "Apache-2.0",
      engines: { node: "^22.19.0 || >=24.11.0" },
      repository: { type: "git", url: "git+https://github.com/aa2246740/dsh-slidestudio.git" },
      bin: { slidestudio: `./${cliPath}/dist/cli.js`, "slides-mcp": `./${mcpPath}/dist/cli.js` },
      files: ["apps", "packages", "themes", "playbook", "scripts", "config", "LICENSE"],
      dependencies,
      bundledDependencies: Object.keys(dependencies),
      publishConfig: { access: "public", registry: "https://registry.npmjs.org/" },
    });
    const npm = npmInvocation(["pack", "--offline", "--ignore-scripts", "--json", "--pack-destination", stage]);
    const [packed] = JSON.parse(run(npm.command, npm.args, { cwd: pkg }));
    const archive = path.join(stage, packed.filename);
    const manifest = {
      version,
      bundleAssets: config.bundleAssets,
      tarball: {
        filename: packed.filename,
        bytes: packed.size,
        unpackedBytes: packed.unpackedSize,
        sha256: sha256(archive),
      },
      assetPack,
      dependencyCount: graph.size,
      hoistedDependencyCount: Object.keys(dependencies).length,
      smoke: config.skipSmoke ? { skipped: true } : await smoke(archive, graph, config, assetPack, CJK_FONTS.length),
    };
    for (const file of [packed.filename, assetPack.filename, `${assetPack.name}.sha256`]) {
      fs.renameSync(path.join(stage, file), path.join(out, file));
    }
    writeJson(path.join(out, "standalone-release-manifest.json"), manifest);
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

await main();
