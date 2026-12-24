import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { server } from "./server.mjs";
import { tinyPng } from "./testlib/pptx-fixture.mjs";

const EXPECTED_CSP = "sandbox; default-src 'none'";

test("/media/* sandboxes live and versioned files, HEAD and error responses", async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "nw-media-csp-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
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
  const pixel = Buffer.from(tinyPng());

  fs.writeFileSync(path.join(mediaDir, "marker.svg"), inertSvg);
  fs.writeFileSync(path.join(mediaDir, "marker.SVG"), inertSvg);
  fs.writeFileSync(path.join(mediaDir, "marker.SvG"), inertSvg);
  fs.writeFileSync(path.join(mediaDir, "doc.html"), inertHtml);
  fs.writeFileSync(path.join(mediaDir, "pixel.png"), pixel);
  fs.writeFileSync(path.join(versionMediaDir, "marker.SVG"), versionedSvg);
  fs.writeFileSync(path.join(versionMediaDir, "..", "deck.pptd"), "snapshot");

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  const cases = [
    { path: "/media/marker.svg", expectedType: "image/svg+xml", expectedBody: inertSvg },
    { path: "/media/marker.SVG", expectedType: "image/svg+xml", expectedBody: inertSvg },
    { path: "/media/marker.SvG", expectedType: "image/svg+xml", expectedBody: inertSvg },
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
    { path: "/media/pixel.png", expectedType: "image/png", expectedBuffer: pixel },
    { path: "/media/marker.SVG?version=v1", expectedType: "image/svg+xml", expectedBody: versionedSvg },
    { path: "/media/marker.SVG?version=v1", method: "HEAD", expectedType: "image/svg+xml", expectedBody: "" },
    { path: "/media/pixel.png?version=v1", status: 404, expectedBody: "not found" },
    { path: "/media/pixel.png?version=v1", method: "HEAD", status: 404, expectedBody: "" },
    { path: "/media/pixel.png?version=", status: 400, expectedType: "application/json; charset=utf-8" },
    { path: "/media/marker.svg", method: "HEAD", expectedType: "image/svg+xml", expectedBody: "" },
    {
      path: "/media/pixel.png",
      headers: new Headers({ Range: "bytes=0-1" }),
      expectedType: "image/png",
      expectedBuffer: pixel,
    },
    {
      path: "/media/marker.svg",
      headers: new Headers({ "If-None-Match": "*" }),
      expectedType: "image/svg+xml",
      expectedBody: inertSvg,
    },
    { path: "/media/missing.jpg", status: 404, expectedBody: "not found" },
    { path: "/media/missing.jpg", method: "HEAD", status: 404, expectedBody: "" },
    { path: "/media/..%2Fdeck.pptd", status: 404 },
    { path: "/media/deck.pptd?version=v1", status: 404 },
    { path: "/media/marker.svg?version=invalid", status: 400, expectedType: "application/json; charset=utf-8" },
    { path: "/media/%", status: 400, expectedType: "application/json; charset=utf-8" },
    {
      path: "/media/marker.svg",
      method: "POST",
      headers: new Headers({ Origin: "https://example.invalid" }),
      status: 403,
    },
    { path: "/media/", status: 404 },
    { path: "/media/media/?version=v1", status: 404 },
    { path: "/media/marker.svg", method: "OPTIONS", status: 405 },
    { path: "/media/marker.svg", method: "POST", status: 405 },
    { path: "/media/marker.svg", project: scratch, status: 500, expectedType: "application/json; charset=utf-8" },
  ];

  for (const item of cases) {
    const url = new URL(item.path, base);
    url.searchParams.set("project", item.project ?? project);
    const res = await fetch(url, { method: item.method, headers: item.headers });
    if (item.status === 405) assert.equal(res.headers.get("allow"), "GET, HEAD");
    assert.equal(res.status, item.status ?? 200, `${item.method ?? "GET"} ${item.path} status`);
    if (item.expectedType) {
      assert.equal(res.headers.get("content-type"), item.expectedType, `${item.path} should preserve Content-Type`);
    }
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
  const editor = await fetch(`${base}/index.html`);
  assert.match(editor.headers.get("content-security-policy") ?? "", /script-src 'self'/);
});
