#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Script } from "node:vm";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLI = path.join(ROOT, "packages/slidestudio-cli/dist/cli.js");
const MCP = path.join(ROOT, "packages/slides-mcp/dist/cli.js");
const CARD_URI = "ui://slidestudio/deck-card";
const CARD_MIME = "text/html;profile=mcp-app";
const TITLE = "Cross-Host Smoke";
const MACRO_TOOLS = [
  "slides_start",
  "slides_import",
  "slides_themes",
  "slides_plan",
  "slides_page",
  "slides_preview",
  "slides_export",
];
const MCP_COMMAND = { command: "slidestudio", args: ["mcp"] };

function isolatedEnv(temp) {
  const dirs = Object.fromEntries(
    Object.entries({
      HOME: "home",
      USERPROFILE: "home",
      XDG_CONFIG_HOME: "config",
      XDG_DATA_HOME: "data",
      XDG_CACHE_HOME: "cache",
      XDG_STATE_HOME: "state",
      TMPDIR: "tmp",
      TMP: "tmp",
      TEMP: "tmp",
      CLAUDE_CONFIG_DIR: "claude",
      CODEX_HOME: "codex",
      PI_CODING_AGENT_DIR: "pi",
    }).map(([key, dir]) => [key, path.join(temp, dir)]),
  );
  for (const dir of new Set(Object.values(dirs))) mkdirSync(dir, { recursive: true });
  return { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NO_COLOR: "1", ...dirs };
}

function bounded(promise, ms, label) {
  const timer = new AbortController();
  const expired = delay(ms, undefined, { signal: timer.signal, ref: false }).then(() => {
    throw new Error(`${label} timed out after ${ms} ms`);
  });
  return Promise.race([promise, expired]).finally(() => timer.abort());
}

async function readRpcReply(lines, id, method) {
  const line = await lines.next();
  assert.ok(!line.done, `${method}: MCP stdout closed`);
  const reply = JSON.parse(line.value);
  assert.equal(reply.jsonrpc, "2.0");
  assert.equal(reply.id, id);
  assert.equal(reply.error, undefined, `${method}: ${JSON.stringify(reply.error)}`);
  assert.ok(reply.result, `${method}: no result`);
  return reply.result;
}

function rpcClient(child, lines) {
  let id = 0;
  const send = (message) =>
    new Promise((resolve, reject) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  return {
    async request(method, params, timeout = 15_000) {
      const requestId = ++id;
      await send({ id: requestId, method, params });
      return bounded(readRpcReply(lines, requestId, method), timeout, method);
    },
    notify: send,
  };
}

function readJson(relative) {
  return JSON.parse(readFileSync(path.join(ROOT, relative), "utf8"));
}

function toolData(result) {
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

async function callTool(rpc, name, args, expectedError) {
  const result = await rpc.request("tools/call", { name, arguments: args });
  const data = toolData(result);
  if (expectedError) {
    assert.equal(result.isError, true, name);
    assert.equal(data.error, expectedError, name);
  } else {
    assert.notEqual(result.isError, true, `${name}: ${JSON.stringify(data)}`);
    assert.notEqual(data.ok, false, `${name}: ${JSON.stringify(data)}`);
  }
  return data;
}

function checkCardHtml(html) {
  assert.ok(typeof html === "string" && html.length > 0);
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1];
  assert.ok(csp);
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(html, /<(?:script|link)\b[^>]*\b(?:src|href)\s*=/i);
  for (const [tag, directive] of [
    ["script", "script-src"],
    ["style", "style-src"],
  ]) {
    const block = html.match(new RegExp(`<${tag}>([\\s\\S]+?)</${tag}>`))?.[1];
    assert.ok(block, `missing inline ${tag}`);
    if (tag === "script") new Script(block);
    const hash = createHash("sha256").update(block).digest("base64");
    assert.ok(csp.split(";").some((rule) => rule.trim() === `${directive} 'sha256-${hash}'`));
  }
}

async function checkDiscovery(rpc, report) {
  const started = performance.now();
  const init = await rpc.request(
    "initialize",
    {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "cross-host-smoke", version: "1.0.0" },
    },
    2_000,
  );
  report.initializeMs = Math.round(performance.now() - started);
  assert.equal(init.protocolVersion, "2025-03-26");
  assert.ok(init.capabilities?.resources);
  await rpc.notify({ method: "notifications/initialized" });

  const listing = await rpc.request("tools/list");
  assert.deepEqual(listing.tools.map((tool) => tool.name).sort(), [...MACRO_TOOLS].sort());
  report.toolsListBytes = Buffer.byteLength(JSON.stringify(listing));
  assert.ok(report.toolsListBytes < 5_000, `tools/list: ${report.toolsListBytes} bytes`);
  report.tools = MACRO_TOOLS;
  const preview = listing.tools.find((tool) => tool.name === "slides_preview");
  assert.equal(preview?._meta?.ui?.resourceUri, CARD_URI);

  const { resources } = await rpc.request("resources/list");
  assert.equal(resources.find((resource) => resource.uri === CARD_URI)?.mimeType, CARD_MIME);
  const { contents } = await rpc.request("resources/read", { uri: CARD_URI });
  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, CARD_URI);
  assert.equal(contents[0].mimeType, CARD_MIME);
  checkCardHtml(contents[0].text);
  report.resource = { uri: CARD_URI, mimeType: CARD_MIME, cspHashesVerified: true };
}

async function checkDeck(rpc, cwd, editor, report) {
  const deck = await callTool(rpc, "slides_start", { title: TITLE });
  assert.ok(typeof deck.projectId === "string" && deck.projectId.length > 0);
  const url = new URL(deck.editorUrl);
  assert.equal(url.protocol, "http:");
  assert.equal(url.hostname, "127.0.0.1");
  assert.ok(url.port);
  editor.url = url;
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5_000) });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title[^>]*>[^<]*SlideStudio/i);
  report.editor = { status: res.status, port: Number(url.port) };

  const { themes } = await callTool(rpc, "slides_themes", { action: "list" });
  assert.equal(themes.length, 16);
  const ids = themes.map((theme) => theme.id);
  assert.ok(ids.every((id) => typeof id === "string" && id.length > 0));
  assert.equal(new Set(ids).size, 16);
  report.themes = themes.length;

  const imported = await callTool(rpc, "slides_import", { path: path.join(cwd, "notes.md") });
  assert.equal(imported.ok, true);
  await callTool(rpc, "slides_import", { path: "../outside.md" }, "import_path_not_absolute");
  // 保留 ..，验证真实存在的文件通过规范化后仍会被根目录检查拒绝。
  await callTool(rpc, "slides_import", { path: `${cwd}/../outside.md` }, "import_path_outside_roots");
  report.import = { cwdFileAccepted: true, relativeTraversalRejected: true, absoluteTraversalRejected: true };

  const preview = await callTool(rpc, "slides_preview", { mode: "card" });
  assert.equal(preview.toolMode, "macro");
  assert.equal(preview.projectId, deck.projectId);
  assert.equal(preview.title, TITLE);
  assert.equal(preview.editorUrl, deck.editorUrl);
  assert.ok(Array.isArray(preview.pages));
  assert.equal(preview.pageCount, preview.pages.length);
  report.preview = { title: preview.title, pages: preview.pageCount, toolResourceUri: CARD_URI };
}

function acceptsConnection(url) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: url.hostname, port: Number(url.port) });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", (error) => {
      if (error.code === "ECONNREFUSED") resolve(false);
      else reject(error);
    });
    socket.setTimeout(500, () => socket.destroy(new Error("editor port probe timed out")));
  });
}

async function stopMacro(child, closed, url, report) {
  const started = performance.now();
  try {
    child.kill("SIGTERM");
    const [code, signal] = await bounded(closed, 5_000, "MCP SIGTERM");
    assert.equal(code, 0, `MCP exit: ${code ?? signal}`);
    if (url) {
      while (await acceptsConnection(url)) {
        assert.ok(performance.now() - started < 5_000, "editor port still open after SIGTERM");
        await delay(50);
      }
    }
    report.shutdown = { exitCode: code, portClosed: Boolean(url), elapsedMs: Math.round(performance.now() - started) };
  } catch (error) {
    // 只清理由本脚本单独创建的进程组。
    if (child.pid && process.platform !== "win32") {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (cleanupError) {
        if (cleanupError.code !== "ESRCH") throw new Error("MCP process group cleanup failed", { cause: cleanupError });
      }
    } else {
      child.kill("SIGKILL");
    }
    await bounded(
      closed.catch(() => {}),
      2_000,
      "MCP fallback cleanup",
    );
    throw error;
  }
}

async function smokeMacro(temp, cwd, env, report) {
  for (const entry of [CLI, MCP]) accessSync(entry, constants.R_OK);
  const child = spawn(process.execPath, [CLI, "mcp", "--data-root", path.join(temp, "deck-data")], {
    cwd,
    env,
    detached: process.platform !== "win32",
    stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  void closed.catch(() => {});
  child.stdin.on("error", () => {});
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4096);
  });
  const output = createInterface({ input: child.stdout });
  const rpc = rpcClient(child, output[Symbol.asyncIterator]());
  const editor = {};
  let failure;
  try {
    await checkDiscovery(rpc, report);
    await checkDeck(rpc, cwd, editor, report);
  } catch (error) {
    failure = error;
    if (stderr.trim()) report.stderr = stderr.trim();
  }
  try {
    await stopMacro(child, closed, editor.url, report);
  } catch (error) {
    if (!failure) throw error;
    report.shutdownError = error.message;
  } finally {
    output.close();
  }
  if (failure) throw failure;
}

function executableOnPath(name) {
  const names =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").map((ext) => name + ext)
      : [name];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const filename of names) {
      const candidate = path.resolve(dir, filename);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // 继续按 PATH 顺序查找。
      }
    }
  }
}

function probe(binary, args, cwd, env) {
  const result = spawnSync(binary, args, { cwd, env, encoding: "utf8", timeout: 10_000, maxBuffer: 1024 * 1024 });
  if (result.error) throw result.error;
  return { status: result.status, text: `${result.stdout}\n${result.stderr}`.trim() };
}

function pluginManifest(relative, name = "slidestudio") {
  const manifest = readJson(relative);
  assert.equal(manifest.name, name, relative);
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  return manifest;
}

function checkMcpConfig(relative) {
  assert.deepEqual(readJson(relative).mcpServers.slidestudio, MCP_COMMAND, relative);
}

function checkSkill(host) {
  const skill = (relative) => readFileSync(path.join(ROOT, relative, "skills/slidestudio/SKILL.md"));
  assert.deepEqual(skill(`plugins/${host}`), skill("."), `${host} skill differs from canonical copy`);
}

function claudeBundle() {
  const plugin = pluginManifest(".claude-plugin/plugin.json");
  assert.deepEqual(plugin.skills, ["./skills/slidestudio"]);
  assert.deepEqual(plugin.mcpServers.slidestudio, MCP_COMMAND);
  const market = readJson(".claude-plugin/marketplace.json");
  assert.equal(market.name, plugin.name);
  const entry = market.plugins.find((item) => item.name === plugin.name);
  assert.equal(entry?.version, plugin.version);
  assert.equal(entry.source, "./");
}

function agyBundle() {
  assert.equal(pluginManifest("plugins/antigravity/plugin.json").displayName, "SlideStudio");
  checkMcpConfig("plugins/antigravity/mcp_config.json");
  assert.match(readFileSync(path.join(ROOT, "plugins/antigravity/rules/AGENTS.md"), "utf8"), /^# SlideStudio\b/);
  checkSkill("antigravity");
}

function codexBundle() {
  const manifest = pluginManifest("plugins/codex/plugin.json");
  assert.deepEqual(pluginManifest("plugins/codex/.codex-plugin/plugin.json"), manifest);
  assert.equal(manifest.skills, "./skills");
  assert.equal(manifest.mcpServers, "./mcp.json");
  checkMcpConfig("plugins/codex/mcp.json");
  const market = readJson("plugins/.agents/plugins/marketplace.json");
  assert.equal(market.name, manifest.name);
  assert.deepEqual(market.plugins.find((item) => item.name === manifest.name)?.source, {
    source: "local",
    path: "./codex",
  });
  checkSkill("codex");
}

function piBundle() {
  const manifest = pluginManifest("plugins/pi/package.json", "slidestudio-pi");
  assert.deepEqual(manifest.pi.extensions, ["./extensions"]);
  assert.deepEqual(manifest.pi.skills, ["./skills"]);
  accessSync(path.join(ROOT, "plugins/pi/extensions/slidestudio.js"), constants.R_OK);
  checkSkill("pi");
}

function claudeProbe(binary, cwd, env) {
  const help = probe(binary, ["plugin", "--help"], cwd, env);
  assert.equal(help.status, 0, help.text);
  if (!/^\s+validate\b/m.test(help.text)) return { helpExit: help.status, validate: "unavailable" };
  const validated = probe(binary, ["plugin", "validate", "."], ROOT, env);
  assert.equal(validated.status, 0, validated.text);
  return { helpExit: help.status, validateExit: validated.status };
}

function pluginHelp(binary, cwd, env) {
  const help = probe(binary, ["plugin", "--help"], cwd, env);
  if (help.status === 0) return { pluginHelpExit: help.status };
  assert.match(help.text, /unknown|unrecognized|invalid (?:command|argument)|unexpected argument/i);
  const fallback = probe(binary, ["--help"], cwd, env);
  assert.equal(fallback.status, 0, fallback.text);
  return { pluginHelp: "unavailable", helpExit: fallback.status };
}

function piProbe(binary, cwd, env) {
  const help = probe(binary, ["--help"], cwd, env);
  assert.equal(help.status, 0, help.text);
  assert.match(help.text, /--extension\b/);
  const entry = realpathSync(binary);
  const installedSdk = path.resolve(path.dirname(entry), entry.endsWith("/bundle/cli.js") ? "../index.js" : "index.js");
  const source = `
    import assert from "node:assert/strict";
    const [sdk, bundle, dir, agentDir] = process.argv.slice(1);
    const { DefaultPackageManager, SettingsManager, discoverAndLoadExtensions } = await import(sdk);
    const settingsManager = SettingsManager.inMemory({ packages: [bundle] });
    const manager = new DefaultPackageManager({ cwd: dir, agentDir, settingsManager });
    const resources = await manager.resolve(async () => "error");
    const paths = resources.extensions.filter((entry) => entry.enabled).map((entry) => entry.path);
    const loaded = await discoverAndLoadExtensions(paths, dir, agentDir);
    assert.deepEqual(loaded.errors, []);
    assert.equal(loaded.extensions.length, 1);
    const extension = loaded.extensions[0];
    assert.match(extension.path, /[\\\\/]slidestudio\\.js$/);
    assert.ok(extension.commands.has("slides"));
  `;
  const discovered = probe(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      source,
      pathToFileURL(installedSdk).href,
      path.join(ROOT, "plugins/pi"),
      cwd,
      env.PI_CODING_AGENT_DIR,
    ],
    cwd,
    env,
  );
  assert.equal(discovered.status, 0, discovered.text);
  return { helpExit: help.status, extensionDiscovered: "slidestudio.js", commandRegistered: "slides" };
}

function verifyHost(name, checkBundle, checkCli, cwd, env) {
  const report = {};
  try {
    checkBundle();
    report.bundle = "passed";
    const binary = executableOnPath(name);
    if (!binary) return { ...report, status: "skipped", reason: "binary not on PATH" };
    report.binary = binary;
    return { ...report, ...checkCli(binary, cwd, env), status: "passed" };
  } catch (error) {
    return { ...report, status: "failed", error: error.message };
  }
}

function reportFile(out) {
  const destination = path.join(realpathSync(path.dirname(path.resolve(out))), path.basename(out));
  const protectedDirs = [".claude", ".codex", ".pi", ".gemini", ".config"].map((dir) => path.join(homedir(), dir));
  for (const dir of protectedDirs) {
    const protectedPath = (() => {
      try {
        return realpathSync(dir);
      } catch {
        return dir;
      }
    })();
    assert.ok(!destination.startsWith(protectedPath + path.sep), "report cannot write into a host config directory");
  }
  return destination;
}

const {
  values: { out },
} = parseArgs({ options: { out: { type: "string" } } });
const destination = out === undefined ? undefined : reportFile(out);
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), "slidestudio-cross-host-")));
const report = { macro: {}, hosts: {} };
try {
  const cwd = path.join(temp, "work");
  mkdirSync(cwd);
  const env = isolatedEnv(temp);
  writeFileSync(
    path.join(cwd, "notes.md"),
    "# Cross-host smoke\n\nLocal material import from the host working directory.\n",
  );
  writeFileSync(path.join(temp, "outside.md"), "# Outside the import root\n");
  try {
    await smokeMacro(temp, cwd, env, report.macro);
    report.macro.status = "passed";
  } catch (error) {
    report.macro.status = "failed";
    report.macro.error = error.message;
  }
  report.hosts.claude = verifyHost("claude", claudeBundle, claudeProbe, cwd, env);
  report.hosts.antigravity = verifyHost("agy", agyBundle, pluginHelp, cwd, env);
  report.hosts.codex = verifyHost("codex", codexBundle, pluginHelp, cwd, env);
  report.hosts.pi = verifyHost("pi", piBundle, piProbe, cwd, env);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
const failed = [report.macro, ...Object.values(report.hosts)].some((entry) => entry.status === "failed");
const output = JSON.stringify({ status: failed ? "failed" : "passed", ...report });
console.log(output);
if (destination) writeFileSync(destination, `${JSON.stringify(JSON.parse(output), null, 2)}\n`, { flag: "wx" });
process.exitCode = failed ? 1 : 0;
