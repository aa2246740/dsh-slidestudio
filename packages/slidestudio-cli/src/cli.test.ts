import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { promisify } from "node:util";
import { buildMcpArgs, parseCliArgs } from "./index.js";
import { repoRoot } from "./paths.js";

const execFileAsync = promisify(execFile);
const cli = fileURLToPath(new URL("./cli.js", import.meta.url));

function invoke(args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  return execFileAsync(process.execPath, [cli, ...args], { ...options, timeout: 12_000 });
}

function forwarded(...args: string[]) {
  const command = parseCliArgs(["mcp", ...args]);
  assert.equal(command.kind, "mcp");
  return buildMcpArgs(command.options);
}

test("parse CLI options, positional arguments, and invalid inputs", () => {
  assert.equal(parseCliArgs([]).kind, "help");
  assert.deepEqual(parseCliArgs(["--version"]), { kind: "version" });
  assert.deepEqual(parseCliArgs(["new", "Quarterly review", "--data-root=sample data", "--json"]), {
    kind: "new",
    title: "Quarterly review",
    dataRoot: path.resolve("sample data"),
    json: true,
  });
  assert.deepEqual(parseCliArgs(["serve", "--port", "55251", "--open"]), {
    kind: "serve",
    options: { port: 55251, dataRoot: path.join(homedir(), ".slidestudio"), open: true },
  });
  assert.deepEqual(parseCliArgs(["export", "cli-sample", "--out", "deck.pptx", "--no-embed-fonts"]), {
    kind: "export",
    options: {
      project: "cli-sample",
      out: path.resolve("deck.pptx"),
      dataRoot: path.join(homedir(), ".slidestudio"),
      embedFonts: false,
      json: false,
    },
  });
  assert.throws(() => parseCliArgs(["new"]), /expected one title/);
  assert.throws(() => parseCliArgs(["serve", "--port", "65536"]), /--port must be an integer/);
  assert.throws(() => parseCliArgs(["mcp", "--transport", "sse"]), /--transport must be stdio or http/);
  assert.throws(() => parseCliArgs(["status", "unexpected"]), /Unexpected argument/);
  assert.throws(() => parseCliArgs(["export", "cli-sample"]), /--out requires/);
  assert.throws(() => parseCliArgs(["unsupported"]), /unknown command/);
});

test("build MCP args using macro, automatic editor, and cwd defaults", () => {
  const root = path.join(homedir(), ".slidestudio");
  assert.deepEqual(forwarded(), ["--data-root", root, "--mode", "macro", "--auto-editor", "--allow-cwd"]);
  assert.deepEqual(forwarded("--full"), ["--data-root", root, "--mode", "full", "--auto-editor", "--allow-cwd"]);
  assert.deepEqual(forwarded("--no-auto-editor"), ["--data-root", root, "--mode", "macro", "--allow-cwd"]);
  assert.deepEqual(forwarded("--no-cwd"), ["--data-root", root, "--mode", "macro", "--auto-editor"]);
  assert.deepEqual(forwarded("--editor-url", "http://127.0.0.1:5000"), [
    "--data-root",
    root,
    "--mode",
    "macro",
    "--allow-cwd",
    "--editor-url",
    "http://127.0.0.1:5000",
  ]);
});

test("forward MCP transport, image, directory, and client options", () => {
  const root = path.resolve("slide data");
  const first = path.resolve("materials");
  const second = path.resolve("other materials");
  const out = path.resolve("deck exports");
  const args = forwarded(
    "--data-root",
    root,
    "--no-cwd",
    "--no-images",
    "--transport",
    "http",
    "--host",
    "::1",
    "--port",
    "0",
    "--allow-import-root",
    first,
    "--allow-import-root",
    second,
    "--export-root",
    out,
    "--client-label",
    "Test Client",
  );
  assert.deepEqual(args, [
    "--data-root",
    root,
    "--mode",
    "macro",
    "--auto-editor",
    "--no-images",
    "--transport",
    "http",
    "--port",
    "0",
    "--host",
    "::1",
    "--export-root",
    out,
    "--client-label",
    "Test Client",
    "--allow-import-root",
    first,
    "--allow-import-root",
    second,
  ]);
});

test("help and version do not resolve the checkout, and MCP help uses stderr", async () => {
  const env = { ...process.env, OPEN_SLIDESTUDIO_ROOT: path.join(tmpdir(), "slidestudio-test-missing-root") };
  const [help, version, mcpHelp] = await Promise.all([
    invoke(["--help"], { env }),
    invoke(["--version"], { env }),
    invoke(["mcp", "--help"], { env }),
  ]);
  assert.match(help.stdout, /^Usage: slidestudio/);
  assert.equal(version.stdout.trim(), "0.1.0");
  assert.equal(mcpHelp.stdout, "");
  assert.match(mcpHelp.stderr, /--no-auto-editor/);
});

test("MCP runs from the caller cwd, with only the child writing protocol stdout", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "slidestudio-cli-mcp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const app = path.join(dir, "checkout", "apps", "native-web", "src");
  const mcp = path.join(dir, "checkout", "packages", "slides-mcp", "dist");
  const cwd = path.join(dir, "host cwd");
  await Promise.all([mkdir(app, { recursive: true }), mkdir(mcp, { recursive: true }), mkdir(cwd)]);
  await writeFile(path.join(app, "server.mjs"), "");
  await writeFile(
    path.join(mcp, "cli.js"),
    "process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));",
  );
  const root = path.join(dir, "checkout");
  const env = { ...process.env, OPEN_SLIDESTUDIO_ROOT: root };
  const dataRoot = path.join(dir, "data");
  const result = await invoke(["mcp", "--data-root", dataRoot], { cwd, env });
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), {
    cwd: await realpath(cwd),
    args: ["--data-root", dataRoot, "--mode", "macro", "--auto-editor", "--allow-cwd"],
  });
});

test("themes lists all 16 clean-room themes from an external cwd", async () => {
  const result = await invoke(["themes", "--json"], { cwd: tmpdir() });
  const themes = JSON.parse(result.stdout);
  assert.equal(themes.length, 16);
  assert.equal(new Set(themes.map((theme: { id: string }) => theme.id)).size, 16);
  assert.deepEqual(
    themes.find((theme: { id: string }) => theme.id === "academic/mochi-bento-workshop"),
    {
      id: "academic/mochi-bento-workshop",
      category: "academic",
      slug: "mochi-bento-workshop",
      title: "Mochi Bento Workshop",
      hasPreview: true,
    },
  );
});

test("checkout assets are available without a cache or a download", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "slidestudio-cli-assets-status-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { ...process.env, SLIDESTUDIO_ASSETS_URL: "", SLIDESTUDIO_ASSETS_SHA256: "" };
  const { stdout, stderr } = await invoke(["assets", "install", "--data-root", dir, "--json"], { env });
  assert.equal(stderr, "");
  const result = JSON.parse(stdout);
  assert.equal(result.bundled, true);
  assert.equal(result.hydrated, false);
  assert.equal(result.cjkFontCount, 7);
});

test("assets rejects an archive checksum mismatch before reading its entries", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "slidestudio-cli-assets-checksum-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "invalid.tar.gz");
  await writeFile(archive, "invalid archive");
  await writeFile(path.join(dir, "invalid.sha256"), "0".repeat(64) + "  invalid.tar.gz\n");
  const env = { ...process.env };
  delete env.SLIDESTUDIO_ASSETS_SHA256;
  await assert.rejects(
    invoke(["assets", "install", "--from", archive, "--data-root", dir], { env }),
    /SHA-256 mismatch/,
  );
  await assert.rejects(readFile(path.join(dir, "assets", "manifest.json")), { code: "ENOENT" });
});

test("assets rejects link entries even with allowed names", { skip: process.platform === "win32" }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "slidestudio-cli-assets-link-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const archive = path.join(dir, "link.tar.gz");
  const env = { ...process.env };
  delete env.SLIDESTUDIO_ASSETS_SHA256;
  await symlink("elsewhere", path.join(dir, "manifest.json"));
  await execFileAsync("tar", ["-czf", archive, "-C", dir, "manifest.json"]);
  await assert.rejects(
    invoke(["assets", "install", "--from", archive, "--data-root", dir], { env }),
    /Unsafe or unexpected asset archive entry/,
  );
  await assert.rejects(readFile(path.join(dir, "assets", "manifest.json")), { code: "ENOENT" });
});

test("new creates an empty PPTD project that status finds and export turns into a PPTX", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "slidestudio-cli-project-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = ["--data-root", dir, "--json"];
  const empty = JSON.parse((await invoke(["status", ...data])).stdout);
  assert.deepEqual(empty.projects, []);
  const created = JSON.parse((await invoke(["new", "季度复盘", ...data])).stdout);
  assert.match(created.projectId, /^cli-[0-9a-f]+$/);
  assert.equal(created.projectRoot, path.join(dir, "output", "dsh-slices", created.projectId));
  const { loadProject, titleOnlyCoverPage, listComposedPage, saveProject } = await import("@open-slidestudio/pptd-v2");
  const project = loadProject(created.projectRoot);
  assert.equal(project.presentation.title, "季度复盘");
  assert.deepEqual(project.pages, []);

  const status = JSON.parse((await invoke(["status", ...data])).stdout);
  assert.deepEqual(status.projects, [created]);
  assert.equal(status.themeCount, 16);
  assert.ok(status.fontCount > 0);

  const emptyOut = path.join(dir, "empty.pptx");
  const emptyExport = JSON.parse((await invoke(["export", created.projectId, "--out", emptyOut, ...data])).stdout);
  assert.equal(emptyExport.report.slideCount, 0);

  project.presentation.theme = {
    ...project.presentation.theme,
    textStyles: {
      ...project.presentation.theme?.textStyles,
      title: { fontFamily: "Noto Sans SC", fontSize: 36 },
    },
  };
  listComposedPage(project, "pages/cover.pptd", titleOnlyCoverPage("季度复盘"));
  saveProject(project);
  const out = path.join(dir, "exports", "deck.pptx");
  const result = JSON.parse((await invoke(["export", created.projectId, "--out", out, ...data])).stdout);
  assert.equal(result.out, out);
  assert.equal(result.report.slideCount, 1);
  assert.equal(result.report.nativeCoverage, 1);
  assert.ok(result.report.embeddedFonts.some((face: { typeface: string }) => face.typeface === "Noto Sans SC"));
  assert.equal((await readFile(out)).subarray(0, 4).toString("hex"), "504b0304");

  const plain = JSON.parse(
    (await invoke(["export", path.join(created.projectRoot, "deck.pptd"), "--out", out, "--no-embed-fonts", "--json"]))
      .stdout,
  );
  assert.equal(plain.report.slideCount, 1);
  assert.equal(plain.report.embeddedFonts, undefined);
});

test("doctor returns versions and asset checks as JSON", async () => {
  const customRoot = await mkdtemp(path.join(tmpdir(), "slidestudio-doctor-"));
  try {
    const { stdout } = await invoke(["doctor", "--data-root", customRoot, "--json"]);
    const result = JSON.parse(stdout);
    assert.equal(result.node.version, process.versions.node);
    assert.equal(result.playwright.playwrightVersion, "1.61.1");
    assert.equal(result.playwright.chromiumRevision, "1228");
    assert.equal(typeof result.playwright.ready, "boolean");
    for (const check of ["soffice", "pdffonts", "pdftoppm", "dotnet"]) {
      assert.equal(typeof result[check].ok, "boolean", check);
    }
    assert.equal(result.themeCount, 16);
    assert.ok(result.fontCount > 0);
  } finally {
    await rm(customRoot, { recursive: true, force: true });
  }
});

test("all four host bundles use the canonical command and byte-identical skill", async () => {
  const root = repoRoot();
  const read = (file: string) => readFile(path.join(root, file));
  const json = async (file: string) => JSON.parse((await read(file)).toString("utf8"));
  const canonical = await read("skills/slidestudio/SKILL.md");
  for (const host of ["antigravity", "codex", "pi"]) {
    assert.deepEqual(await read(`plugins/${host}/skills/slidestudio/SKILL.md`), canonical, host);
  }
  const command = { command: "slidestudio", args: ["mcp"] };
  const claude = await json(".claude-plugin/plugin.json");
  assert.deepEqual(claude.skills, ["./skills/slidestudio"]);
  assert.deepEqual(claude.mcpServers.slidestudio, command);
  assert.equal((await json(".claude-plugin/marketplace.json")).plugins[0].name, claude.name);

  assert.equal((await json("plugins/antigravity/plugin.json")).name, "slidestudio");
  assert.deepEqual((await json("plugins/antigravity/mcp_config.json")).mcpServers.slidestudio, command);
  const codex = await json("plugins/codex/plugin.json");
  assert.deepEqual(await json("plugins/codex/.codex-plugin/plugin.json"), codex);
  assert.deepEqual((await json(`plugins/codex/${codex.mcpServers}`)).mcpServers.slidestudio, command);
  assert.equal((await json("plugins/.agents/plugins/marketplace.json")).plugins[0].source.path, "./codex");

  assert.deepEqual((await json("plugins/pi/package.json")).pi, { extensions: ["./extensions"], skills: ["./skills"] });
  const extensionFile = new URL("../../../plugins/pi/extensions/slidestudio.js", import.meta.url);
  const { default: extension } = await import(extensionFile.href);
  const commands = new Map<string, unknown>();
  const servers = new Map<string, unknown>();
  extension({
    registerCommand: (name: string, config: unknown) => commands.set(name, config),
    registerMcpServer: (name: string, config: unknown) => servers.set(name, config),
  });
  assert.ok(commands.has("slides"));
  assert.deepEqual(servers.get("slidestudio"), {
    ...command,
    exposure: "direct",
    description: "Editable PPTX slides (YAML PPTD v2) with live editor preview",
  });
});
