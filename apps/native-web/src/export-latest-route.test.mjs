import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close((err) => {
        if (err) reject(err);
        else if (addr && typeof addr !== "string") resolve(addr.port);
        else reject(new Error("no port"));
      });
    });
  });
}

/**
 * @param {string} base
 * @param {import("node:child_process").ChildProcess} child
 */
async function waitHealth(base, child) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      // 启动阶段继续等待
    }
    await delay(100);
  }
  throw new Error("server health timeout");
}

test("GET /api/export/latest streams exported PPTX attachment, blocks escapes, and /api/open reflects defaultWorkspaceClosed", async (t) => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nw-export-latest-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "nw-export-outside-"));
  const projRel = path.join("output", "dsh-slices", "mcp-latest");
  const projDir = path.join(dataRoot, projRel);
  fs.mkdirSync(path.join(projDir, "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(projDir, "deck.pptd"),
    "version: v2\ntitle: Test\nsize: [960, 540]\npages:\n  - pages/1_cover.pptd\n",
  );
  fs.writeFileSync(
    path.join(projDir, "pages", "1_cover.pptd"),
    'pageType: cover\nbackground:\n  type: solid\n  color: "#FFFFFF"\nelements: []\n',
  );
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const serverEntry = path.resolve(import.meta.dirname, "server.mjs");
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      PORT: String(port),
      SLIDESTUDIO_DATA_DIR: dataRoot,
      SLIDESTUDIO_DEFAULT_WORKSPACE_CLOSED: "1",
      SLIDESTUDIO_RETENTION_DAYS: "0",
    },
    stdio: "ignore",
  });
  t.after(() => {
    child.kill("SIGTERM");
    fs.rmSync(dataRoot, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });
  await waitHealth(base, child);

  const openRes = await fetch(`${base}/api/open`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: projRel }),
  });
  assert.equal(openRes.status, 200);
  const opened = /** @type {{ defaultWorkspaceClosed?: boolean }} */ (await openRes.json());
  assert.equal(opened.defaultWorkspaceClosed, true);

  const missing = await fetch(`${base}/api/export/latest?project=${encodeURIComponent(projRel)}`);
  assert.equal(missing.status, 404);

  const exportDir = path.join(projDir, "_agent", "export", "exp-1");
  fs.mkdirSync(exportDir, { recursive: true });
  const payload = Buffer.from("PK\x03\x04slidestudio-test");
  fs.writeFileSync(path.join(exportDir, "简报.pptx"), payload);
  fs.writeFileSync(
    path.join(projDir, "_agent", "export", "current.json"),
    JSON.stringify({ artifactPath: "_agent/export/exp-1/简报.pptx", slideCount: 1 }),
  );
  const ok = await fetch(`${base}/api/export/latest?project=${encodeURIComponent(projRel)}`);
  assert.equal(ok.status, 200);
  assert.match(String(ok.headers.get("content-disposition")), /^attachment;/);
  assert.match(String(ok.headers.get("content-type")), /presentationml\.presentation/);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), payload);

  // 软链逃逸必须被拒绝
  const secret = path.join(outside, "secret.pptx");
  fs.writeFileSync(secret, "SECRET");
  fs.symlinkSync(secret, path.join(exportDir, "escape.pptx"));
  fs.writeFileSync(
    path.join(projDir, "_agent", "export", "current.json"),
    JSON.stringify({ artifactPath: "_agent/export/exp-1/escape.pptx", slideCount: 1 }),
  );
  const escaped = await fetch(`${base}/api/export/latest?project=${encodeURIComponent(projRel)}`);
  assert.equal(escaped.status, 404);
});
