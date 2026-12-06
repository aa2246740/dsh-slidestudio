import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { createEmptyProject } from "@open-slidestudio/pptd-v2";
import { createSlidesMcpServer } from "./server.js";
import { EditorSidecar, type SidecarOptions } from "./sidecar.js";
import {
  INIT_PARAMS,
  PACKAGE_ROOT,
  rawRequest,
  rpcBody,
  SessionClient,
  StdioClient,
  tempDir,
  toolData,
} from "./testkit.js";
import { createHttpTransport } from "./transport-http.js";
import { serveStdio } from "./transport-stdio.js";

const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../..");
const CHILD = `
const http = require("node:http");
if (process.env.MCP_TEST_IGNORE_TERM) process.on("SIGTERM", () => {});
process.stdout.write("non-protocol child output");
http.createServer((req, res) => {
  if (req.url !== "/api/health") { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ ok: true, dataRoot: process.env.SLIDESTUDIO_DATA_DIR }));
}).listen(Number(process.env.PORT), "127.0.0.1");
`;

function fixture(t: { after: (callback: () => void | Promise<void>) => void }, ignoreTerm = false) {
  const dataRoot = tempDir("sidecar");
  const children: ChildProcess[] = [];
  const spawnEditor: NonNullable<SidecarOptions["spawnEditor"]> = (entry, env) => {
    assert.equal(entry, path.join(REPO_ROOT, "apps/native-web/src/server.mjs"));
    assert.equal(env.SLIDESTUDIO_DATA_DIR, dataRoot);
    assert.equal(env.SLIDESTUDIO_RETENTION_DAYS, "0");
    assert.match(env.PORT ?? "", /^\d+$/);
    const child = spawn(process.execPath, ["-e", CHILD], {
      env: { ...env, MCP_TEST_IGNORE_TERM: ignoreTerm ? "1" : "" },
      stdio: ["ignore", "ignore", "pipe"],
    });
    children.push(child);
    return child;
  };
  t.after(() => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  return { dataRoot, repoRoot: REPO_ROOT, children, spawnEditor, healthTimeoutMs: 5000 };
}

test("sidecar remains lazy, deduplicates concurrent starts and escalates a stubborn child to SIGKILL", async (t) => {
  const config = fixture(t, true);
  const sidecar = new EditorSidecar(config);
  t.after(() => sidecar.close());
  assert.equal(sidecar.origin, undefined);
  assert.equal(config.children.length, 0);
  const first = sidecar.ensureRunning();
  assert.equal(first, sidecar.ensureRunning());
  const origin = await first;
  assert.equal(await sidecar.ensureRunning(), origin);
  assert.equal(config.children.length, 1);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const close = sidecar.close();
  assert.equal(close, sidecar.close());
  await close;
  assert.equal(config.children[0]?.signalCode, "SIGKILL");
  await assert.rejects(sidecar.ensureRunning(), /closed/);
});

test("failed sidecar start reports bounded stderr and allows the next attempt", async (t) => {
  const config = fixture(t);
  let attempts = 0;
  const sidecar = new EditorSidecar({
    ...config,
    spawnEditor(entry, env) {
      attempts++;
      if (attempts > 1) return config.spawnEditor(entry, env);
      return spawn(
        process.execPath,
        ["-e", 'process.stderr.write("x".repeat(16000) + "last diagnostic"); process.exitCode = 8'],
        {
          stdio: ["ignore", "ignore", "pipe"],
        },
      );
    },
  });
  t.after(() => sidecar.close());
  await assert.rejects(sidecar.ensureRunning(), (error: Error) => {
    assert.match(error.message, /last diagnostic$/);
    assert.ok(Buffer.byteLength(error.message) < 8300);
    return true;
  });
  assert.match(await sidecar.ensureRunning(), /^http:\/\/127\.0\.0\.1:/);
  assert.equal(attempts, 2);
});

test("initialize and tools/list stay sidecar-free, then stdio EOF waits for the editor child", async (t) => {
  const config = fixture(t);
  const server = createSlidesMcpServer({ ...config, autoEditor: true, sidecarOptions: config });
  t.after(() => server.closeAll());
  const input = new PassThrough();
  const output = new PassThrough();
  const transport = serveStdio(server, input, output);
  const client = new SessionClient(transport.session);
  const before = performance.now();
  await client.request("initialize", INIT_PARAMS);
  const elapsed = performance.now() - before;
  t.diagnostic(`in-process initialize took ${elapsed.toFixed(2)} ms`);
  assert.ok(elapsed < 50);
  await client.request("tools/list");
  assert.equal(config.children.length, 0);
  const opened = toolData(await client.call("open_project", { title: "Lazy" }));
  assert.equal(config.children.length, 1);
  const origin = new URL(String(opened.editorUrl)).origin;
  assert.equal((await fetch(`${origin}/api/health`)).status, 200);
  input.end();
  await transport.closed;
  assert.equal(config.children[0]?.signalCode, "SIGTERM");
  assert.equal(server.sessionCount, 0);
});

test("HTTP DELETE closes its sidecar and transport close waits for remaining sidecars", async (t) => {
  const config = fixture(t);
  const server = createSlidesMcpServer({ ...config, autoEditor: true, sidecarOptions: config });
  const transport = createHttpTransport(server);
  t.after(() => transport.close());
  await transport.listen();
  async function open() {
    const init = await rawRequest(transport.url(), { body: rpcBody(1, "initialize", INIT_PARAMS) });
    const id = String(init.headers["mcp-session-id"]);
    const headers = { "mcp-session-id": id };
    const opened = await rawRequest(transport.url(), {
      headers,
      body: rpcBody(2, "tools/call", { name: "open_project" }),
    });
    assert.equal(toolData(JSON.parse(opened.body).result).outcome, "created");
    return headers;
  }
  const removed = await open();
  await open();
  assert.equal(config.children.length, 2);
  assert.equal((await rawRequest(transport.url(), { method: "DELETE", headers: removed })).status, 204);
  assert.equal(config.children[0]?.signalCode, "SIGTERM");
  assert.equal(config.children[1]?.signalCode, null);
  await transport.close();
  assert.equal(config.children[1]?.signalCode, "SIGTERM");
});

test("an explicit editor URL wins over --auto-editor", async (t) => {
  const config = fixture(t);
  const server = createSlidesMcpServer({
    ...config,
    autoEditor: true,
    sidecarOptions: config,
    editorBaseUrl: "http://127.0.0.1:9",
  });
  t.after(() => server.closeAll());
  const c = new SessionClient(server.createSession());
  const opened = toolData(await c.call("open_project"));
  assert.equal(new URL(String(opened.editorUrl)).origin, "http://127.0.0.1:9");
  assert.equal(config.children.length, 0);
});

function smallPdf(): string {
  const stream = "BT /F1 14 Tf 72 740 Td (Quarterly results and product evidence) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const xref = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    xref.push(`${String(Buffer.byteLength(pdf)).padStart(10, "0")} 00000 n `);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const offset = Buffer.byteLength(pdf);
  return `${pdf}xref\n0 ${xref.length}\n${xref.join("\n")}\ntrailer\n<< /Size ${xref.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
}

test("stdio --auto-editor uses the real native editor to parse a PDF and stops it on SIGTERM", async (t) => {
  const dataRoot = tempDir("real-sidecar");
  const defaultProject = path.join(dataRoot, "health-project");
  createEmptyProject(defaultProject, { title: "Temporary health project" });
  const file = path.join(dataRoot, "Quarterly results.pdf");
  fs.writeFileSync(file, smallPdf());
  const c = new StdioClient(
    ["--data-root", dataRoot, "--auto-editor", "--mode", "macro", "--allow-import-root", dataRoot],
    {
      OPEN_SLIDESTUDIO_PROJECT: defaultProject,
      SLIDESTUDIO_PLAYWRIGHT_RUNTIME: "/nonexistent/slides-mcp-test/runtime.mjs",
    },
    { cwd: dataRoot },
  );
  t.after(async () => {
    if (c.child.exitCode === null && c.child.signalCode === null) c.child.kill("SIGTERM");
    await c.exited;
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  assert.equal((await c.request("initialize", INIT_PARAMS)).error, undefined);
  const started = await c.call("slides_start", { title: "Native sidecar import" });
  assert.equal(started.isError, undefined, JSON.stringify(started) + c.stderr);
  const editor = new URL(String(toolData(started).editorUrl));
  const health = new URL("/api/health", editor);
  const ready = await fetch(health);
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).dataRoot, dataRoot);
  const importResult = await c.call("slides_import", { path: file });
  assert.equal(importResult.isError, undefined, JSON.stringify(importResult) + c.stderr);
  const material = toolData(importResult);
  assert.equal(material.kind, "document");
  const read = await c.call("slides_plan", { action: "read_material", materialId: material.materialId });
  assert.match(JSON.stringify(read), /Quarterly results and product evidence/);
  c.child.kill("SIGTERM");
  assert.equal(await c.exited, 0);
  await assert.rejects(fetch(health), /fetch failed/);
});
