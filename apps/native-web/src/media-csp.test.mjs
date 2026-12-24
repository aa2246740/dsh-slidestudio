import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const EXPECTED_CSP = "sandbox; default-src 'none'";

/** @returns {Promise<number>} */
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
      // Wait for server startup
    }
    await delay(100);
  }
  throw new Error("server health timeout");
}

test("GET /media/* unconditionally applies sandbox Content-Security-Policy across case variants, active documents, rasters, and versioned lookups", async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "nw-media-csp-"));
  const project = path.join(scratch, "project");
  const mediaDir = path.join(project, "media");
  const versionMediaDir = path.join(project, ".versions", "v1", "media");

  fs.mkdirSync(path.join(project, "pages"), { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(versionMediaDir, { recursive: true });

  fs.writeFileSync(
    path.join(project, "deck.pptd"),
    "version: v2\ntitle: Media CSP\nsize: [960, 540]\npages:\n  - pages/1_cover.pptd\n",
  );
  fs.writeFileSync(
    path.join(project, "pages", "1_cover.pptd"),
    'pageType: cover\nbackground:\n  type: solid\n  color: "#FFFFFF"\nelements: []\n',
  );

  const inertSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>';
  const versionedSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2"/></svg>';
  const inertHtml = "<!doctype html><html><body>inert</body></html>";
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6p8AAAAASUVORK5CYII=",
    "base64",
  );

  fs.writeFileSync(path.join(mediaDir, "marker.svg"), inertSvg);
  fs.writeFileSync(path.join(mediaDir, "marker.SVG"), inertSvg);
  fs.writeFileSync(path.join(mediaDir, "marker.Svg"), inertSvg);
  fs.writeFileSync(path.join(mediaDir, "doc.html"), inertHtml);
  fs.writeFileSync(path.join(mediaDir, "pixel.png"), tinyPng);
  fs.writeFileSync(path.join(versionMediaDir, "marker.SVG"), versionedSvg);

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const serverEntry = path.resolve(import.meta.dirname, "server.mjs");
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      PORT: String(port),
      OPEN_SLIDESTUDIO_PROJECT: project,
      SLIDESTUDIO_RETENTION_DAYS: "0",
    },
    stdio: "ignore",
  });
  t.after(() => {
    child.kill("SIGTERM");
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  await waitHealth(base, child);

  const cases = [
    { path: "/media/marker.svg", expectedType: "image/svg+xml", expectedBody: inertSvg },
    { path: "/media/marker.SVG", expectedType: "image/svg+xml", expectedBody: inertSvg },
    { path: "/media/marker.Svg", expectedType: "image/svg+xml", expectedBody: inertSvg },
    {
      path: "/media/media/marker.SVG?version=v1",
      expectedType: "image/svg+xml",
      expectedBody: versionedSvg,
    },
    {
      path: "/media/doc.html",
      expectedType: "text/html; charset=utf-8",
      expectedBody: inertHtml,
    },
    { path: "/media/pixel.png", expectedType: "image/png", expectedBuffer: tinyPng },
  ];

  for (const item of cases) {
    const res = await fetch(`${base}${item.path}`);
    assert.equal(res.status, 200, `${item.path} should return HTTP 200`);
    assert.equal(res.headers.get("content-type"), item.expectedType, `${item.path} should preserve Content-Type`);
    assert.equal(
      res.headers.get("content-security-policy"),
      EXPECTED_CSP,
      `${item.path} must include sandbox Content-Security-Policy`,
    );
    assert.equal(res.headers.get("cache-control"), "no-store", `${item.path} should preserve Cache-Control`);
    assert.equal(
      res.headers.get("x-content-type-options"),
      "nosniff",
      `${item.path} should preserve X-Content-Type-Options`,
    );
    if (item.expectedBody !== undefined) {
      assert.equal(await res.text(), item.expectedBody, `${item.path} body mismatch`);
    } else if (item.expectedBuffer !== undefined) {
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), item.expectedBuffer, `${item.path} binary body mismatch`);
    }
  }
});
