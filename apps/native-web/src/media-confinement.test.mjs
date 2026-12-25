import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { resolveOutputProject, resolveStaticPublicFile } from "./server-files.mjs";

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DATA_PNG = `data:image/png;base64,${TINY_PNG.toString("base64")}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

test("native-web enforces canonical media confinement across /media/*, insert, setImageSrc, setBackground, and rebuildImage", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-media-confinement-"));
  const project = path.join(scratch, "project");
  const outside = path.join(scratch, "secret.png");
  fs.mkdirSync(path.join(project, "pages"), { recursive: true });
  fs.mkdirSync(path.join(project, "media"), { recursive: true });
  fs.writeFileSync(path.join(project, "media", "ok.png"), TINY_PNG);
  fs.writeFileSync(outside, TINY_PNG);
  fs.symlinkSync(outside, path.join(project, "media", "escape.png"));
  fs.writeFileSync(
    path.join(project, "deck.pptd"),
    JSON.stringify({
      version: "v2",
      title: "Media Confinement",
      size: [960, 540],
      theme: {},
      pages: ["pages/01.page"],
    }),
  );
  fs.writeFileSync(
    path.join(project, "pages/01.page"),
    JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: "img-ok",
          elementType: "image",
          bounds: [40, 40, 200, 120],
          src: "media/ok.png",
        },
        {
          elementId: "img-traversal",
          elementType: "image",
          bounds: [260, 40, 200, 120],
          src: "../secret.png",
        },
        {
          elementId: "img-symlink",
          elementType: "image",
          bounds: [480, 40, 200, 120],
          src: "media/escape.png",
        },
        {
          elementId: "img-remote",
          elementType: "image",
          bounds: [700, 40, 200, 120],
          src: "http://127.0.0.1:18080/ssrf.png",
        },
      ],
    }),
  );

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      OPEN_SLIDESTUDIO_PROJECT: project,
      SLIDESTUDIO_RETENTION_DAYS: "0",
    },
    stdio: "ignore",
  });

  try {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {
        if (i === 79) throw new Error("server did not start");
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    /** @param {Record<string, unknown>} body */
    const command = (body) =>
      fetch(`${base}/api/command`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    // 1. /media/* serves valid media and blocks symlink escapes & traversal
    const okMedia = await fetch(`${base}/media/ok.png`);
    assert.equal(okMedia.status, 200, "valid media/ok.png must be served");

    const symlinkMedia = await fetch(`${base}/media/escape.png`);
    assert.equal(symlinkMedia.status, 404, "symlink escaping media/ must be blocked");

    const traversalMedia = await fetch(`${base}/media/..%2Fdeck.pptd`);
    assert.equal(traversalMedia.status, 404, "traversal under /media/ must be blocked");

    const mediaDir = path.join(project, "media");
    const name = "折扣 50%.png";
    fs.writeFileSync(path.join(mediaDir, name), TINY_PNG);
    assert.equal((await fetch(`${base}/media/media/${encodeURIComponent(name)}`)).status, 200);
    const version = path.join(project, ".versions", "v9");
    fs.mkdirSync(path.join(version, "media"), { recursive: true });
    fs.writeFileSync(path.join(version, "media", "ok.png"), "snapshot");
    fs.symlinkSync(outside, path.join(version, "media", "escape.png"));
    fs.mkdirSync(path.join(mediaDir, "sub"));
    fs.symlinkSync(path.join(scratch, "missing.png"), path.join(mediaDir, "dangling.png"));
    assert.equal(await (await fetch(`${base}/media/media/ok.png?version=v9`)).text(), "snapshot");
    for (const [suffix, status] of /** @type {const} */ ([
      ["ok.png?version=invalid", 400],
      ["ok.png?version=v8", 404],
      ["escape.png?version=v9", 404],
      ["missing.png", 404],
      ["dangling.png", 404],
      ["", 404],
      ["sub", 404],
      ["%00.png", 404],
      ["%zz.png", 400],
      ["media%2Fok.png", 404],
      ["%252e%252e%252Fdeck.pptd", 404],
    ])) {
      assert.equal((await fetch(`${base}/media/${suffix}`)).status, status, suffix);
    }
    fs.unlinkSync(path.join(mediaDir, "dangling.png"));
    fs.symlinkSync(project, path.join(project, ".versions", "v8"), "dir");
    assert.equal((await fetch(`${base}/media/ok.png?version=v8`)).status, 404);
    fs.renameSync(path.join(version, "media"), path.join(version, "saved"));
    fs.symlinkSync(mediaDir, path.join(version, "media"), "dir");
    assert.equal((await fetch(`${base}/media/ok.png?version=v9`)).status, 404);
    fs.rmSync(path.join(project, ".versions"), { recursive: true, force: true });

    // 2. insert (image), setImageSrc, setBackground reject unsafe srcs with HTTP 400
    const badSrcs = ["../secret.png", outside, "media/escape.png", "http://127.0.0.1:18080/ssrf.png"];
    for (const bad of badSrcs) {
      const ins = await command({ cmd: "insert", kind: "image", src: bad });
      assert.equal(ins.status, 400, `insert image should return 400 for ${bad}`);

      await command({ cmd: "select", elementId: "img-ok" });
      const rep = await command({ cmd: "setImageSrc", src: bad });
      assert.equal(rep.status, 400, `setImageSrc should return 400 for ${bad}`);

      const bg = await command({ cmd: "setBackground", fill: { type: "image", src: bad } });
      assert.equal(bg.status, 400, `setBackground should return 400 for ${bad}`);
    }

    // 3. rebuildImage refuses pre-existing unsafe srcs loaded from disk with HTTP 400
    for (const unsafeId of ["img-traversal", "img-symlink", "img-remote"]) {
      const sel = await command({ cmd: "select", elementId: unsafeId });
      assert.equal(sel.status, 200);
      const reb = await command({ cmd: "rebuildImage", prompt: "test" });
      assert.equal(reb.status, 400, `rebuildImage should return 400 for ${unsafeId}`);
    }

    // Remove the test symlink so project-store's snapshot guard allows persisting valid mutations.
    fs.unlinkSync(path.join(project, "media", "escape.png"));

    // 4. Valid media/ and data:image URIs still succeed
    const validIns = await command({ cmd: "insert", kind: "image", src: DATA_PNG });
    assert.equal(validIns.status, 200, `valid data:image URI should be accepted: ${await validIns.text()}`);

    const validBg = await command({ cmd: "setBackground", fill: { type: "image", src: "media/ok.png" } });
    assert.equal(validBg.status, 200, `valid media/ok.png background should be accepted: ${await validBg.text()}`);

    const upload = () =>
      fetch(`${base}/api/media`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "upload.png", data: DATA_PNG }),
      });
    const saved = await upload();
    assert.equal(saved.status, 200);
    const { src } = await saved.json();
    const roundTrip = await fetch(`${base}/media/${src}`);
    assert.deepEqual(Buffer.from(await roundTrip.arrayBuffer()), TINY_PNG);
    fs.renameSync(mediaDir, `${mediaDir}-saved`);
    assert.equal((await fetch(`${base}/media/ok.png`)).status, 404);
    fs.symlinkSync(scratch, mediaDir, "dir");
    assert.equal((await fetch(`${base}/media/secret.png`)).status, 404);
    assert.equal((await upload()).status, 400);
    assert.equal(
      fs.readdirSync(scratch).some((file) => file.startsWith("upload-")),
      false,
    );
  } finally {
    server.kill("SIGTERM");
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("native-web blocks versioned snapshot files, media symlinks, and output/ project symlinks", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-output-confinement-"));
  const dataDir = path.join(scratch, "data");
  const demoProj = path.join(dataDir, "output", "demo-proj");
  const outsideFile = path.join(scratch, "canary-secret.txt");
  const outsideProj = path.join(scratch, "outside-proj");
  const outsideParent = path.join(scratch, "outside-parent");
  const outsideNested = path.join(outsideParent, "nested-proj");

  fs.mkdirSync(path.join(demoProj, "pages"), { recursive: true });
  fs.mkdirSync(path.join(demoProj, "media"), { recursive: true });
  fs.mkdirSync(path.join(demoProj, ".versions", "v1", "media"), { recursive: true });
  fs.mkdirSync(path.join(demoProj, "_agent", "rasters"), { recursive: true });
  fs.mkdirSync(path.join(outsideProj, "_agent", "rasters"), { recursive: true });
  fs.mkdirSync(outsideNested, { recursive: true });

  const deckJson = JSON.stringify({
    version: "v2",
    title: "Demo",
    size: [960, 540],
    theme: {},
    pages: ["pages/01.page"],
  });
  const pageJson = JSON.stringify({
    pageType: "content",
    background: { type: "solid", color: "#FFFFFF" },
    elements: [],
  });
  fs.writeFileSync(path.join(demoProj, "deck.pptd"), deckJson);
  fs.writeFileSync(path.join(demoProj, "pages", "01.page"), pageJson);
  fs.writeFileSync(path.join(demoProj, ".versions", "v1", "deck.pptd"), deckJson);
  fs.writeFileSync(path.join(demoProj, ".versions", "v1", "media", "ok.png"), TINY_PNG);
  fs.writeFileSync(path.join(demoProj, "media", "ok.png"), TINY_PNG);
  fs.writeFileSync(path.join(demoProj, "_agent", "rasters", "cover.png"), TINY_PNG);
  fs.writeFileSync(outsideFile, "TOP_SECRET_CANARY");
  fs.symlinkSync(outsideFile, path.join(demoProj, "media", "canary.txt"));

  fs.writeFileSync(path.join(outsideProj, "deck.pptd"), deckJson);
  fs.writeFileSync(path.join(outsideProj, "_agent", "rasters", "cover.png"), TINY_PNG);
  fs.symlinkSync(outsideProj, path.join(dataDir, "output", "link-proj"), "dir");

  fs.writeFileSync(path.join(outsideNested, "deck.pptd"), deckJson);
  fs.symlinkSync(outsideParent, path.join(dataDir, "output", "link-dir"), "dir");

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      SLIDESTUDIO_DATA_DIR: dataDir,
      OPEN_SLIDESTUDIO_PROJECT: demoProj,
      SLIDESTUDIO_RETENTION_DAYS: "0",
    },
    stdio: "ignore",
  });

  try {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {
        if (i === 79) throw new Error("server did not start");
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    const versionDeck = await fetch(`${base}/media/deck.pptd?project=output/demo-proj&version=v1`);
    assert.equal(versionDeck.status, 404, "versioned deck.pptd must not be served via /media/*");

    const versionMedia = await fetch(`${base}/media/ok.png?project=output/demo-proj&version=v1`);
    assert.equal(versionMedia.status, 200, "versioned media/ok.png must still be served");

    const canaryMedia = await fetch(`${base}/media/canary.txt?project=output/demo-proj`);
    assert.equal(canaryMedia.status, 404, "symlinked media/canary.txt must be blocked");

    const linkCover = await fetch(`${base}/api/cover-raster?path=output/link-proj`);
    assert.equal(linkCover.status, 400, "symlinked output/link-proj cover raster must be rejected");

    const realCover = await fetch(`${base}/api/cover-raster?path=output/demo-proj`);
    assert.equal(realCover.status, 200, "real output/demo-proj cover raster must still be served");

    const unreadable = path.join(demoProj, "_agent", "rasters", "cover.png");
    fs.chmodSync(unreadable, 0o000);
    await fetch(`${base}/api/cover-raster?path=output/demo-proj`)
      .then((response) => response.arrayBuffer())
      .catch(() => {});
    fs.chmodSync(unreadable, 0o600);
    assert.equal((await fetch(`${base}/api/health`)).status, 200, "a failed cover read must not stop the server");

    const delDirect = await fetch(`${base}/api/projects`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "output/link-proj" }),
    });
    assert.equal(delDirect.status, 400, "DELETE /api/projects must reject symlinked output/link-proj");
    assert.equal(fs.existsSync(outsideProj), true, "outside project must remain intact");

    const delNested = await fetch(`${base}/api/projects`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "output/link-dir/nested-proj" }),
    });
    assert.equal(delNested.status, 400, "DELETE /api/projects must reject nested path through symlink");
    assert.equal(fs.existsSync(outsideNested), true, "outside nested project must remain intact");

    const { deleteProject } = await import("./server.mjs");
    assert.throws(() => deleteProject(dataDir, "output/link-proj"), /output\//);
    assert.throws(() => deleteProject(dataDir, "output/link-dir/nested-proj"), /output\//);
  } finally {
    server.kill("SIGTERM");
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("resolveStaticPublicFile rejects sibling prefix collisions and symlink escapes", () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-public-confinement-"));
  const pubDir = path.join(scratch, "public");
  const siblingDir = path.join(scratch, "public-secret");
  const outsideFile = path.join(scratch, "outside.txt");

  fs.mkdirSync(pubDir, { recursive: true });
  fs.mkdirSync(siblingDir, { recursive: true });
  fs.writeFileSync(path.join(pubDir, "index.html"), "<html></html>");
  fs.writeFileSync(path.join(pubDir, "app.js"), "console.log('ok');");
  fs.writeFileSync(path.join(siblingDir, "leak.txt"), "LEAK");
  fs.writeFileSync(outsideFile, "OUTSIDE");
  fs.symlinkSync(outsideFile, path.join(pubDir, "escape.txt"));
  fs.symlinkSync(path.join(scratch, "missing.txt"), path.join(pubDir, "dangling.txt"));

  try {
    const realPub = fs.realpathSync(pubDir);
    assert.equal(resolveStaticPublicFile("/app.js", false, pubDir), path.join(realPub, "app.js"));
    assert.equal(resolveStaticPublicFile("/spa-route", false, pubDir), path.join(realPub, "index.html"));
    assert.equal(resolveStaticPublicFile("/../public-secret/leak.txt", false, pubDir), null);
    assert.equal(resolveStaticPublicFile("/escape.txt", false, pubDir), null);
    assert.equal(resolveStaticPublicFile("/dangling.txt", false, pubDir), null);

    fs.mkdirSync(path.join(pubDir, "fonts"));
    fs.symlinkSync(siblingDir, path.join(pubDir, "linked"), "dir");
    fs.symlinkSync("app.js", path.join(pubDir, "alias.js"));
    fs.symlinkSync(pubDir, path.join(scratch, "public-link"), "dir");
    assert.equal(resolveStaticPublicFile("/linked/leak.txt", false, pubDir), null);
    assert.equal(resolveStaticPublicFile("/linked", false, pubDir), null);
    assert.equal(resolveStaticPublicFile("/alias.js", false, pubDir), path.join(realPub, "app.js"));
    assert.equal(
      resolveStaticPublicFile("/app.js", false, path.join(scratch, "public-link")),
      path.join(realPub, "app.js"),
    );
    for (const route of ["/", "/fonts", "/app.js/child", `/${"a".repeat(300)}`]) {
      assert.equal(resolveStaticPublicFile(route, false, pubDir), path.join(realPub, "index.html"), route);
    }

    fs.rmSync(path.join(pubDir, "index.html"));
    fs.symlinkSync(outsideFile, path.join(pubDir, "index.html"));
    for (const route of ["/", "/spa-route", "/fonts"]) {
      assert.equal(resolveStaticPublicFile(route, false, pubDir), null, "fallback must stay inside public/");
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("output projects and covers stay inside output/ without rejecting legitimate layouts", async () => {
  const { coverRasterFile } = await import("./server.mjs");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-output-paths-"));
  const real = path.join(scratch, "real");
  const alias = path.join(scratch, "alias");
  const output = path.join(real, "output");
  const rasters = path.join(output, "deck", "_agent", "rasters");
  const outside = path.join(scratch, "outside.png");
  fs.mkdirSync(rasters, { recursive: true });
  fs.mkdirSync(path.join(real, "output-evil", "deck"), { recursive: true });
  fs.symlinkSync(real, alias, "dir");
  fs.writeFileSync(outside, TINY_PNG);
  fs.symlinkSync(path.join(scratch, "missing"), path.join(output, "dangling"));
  fs.symlinkSync("loop", path.join(output, "loop"));

  try {
    // A data directory reached through an alias (macOS /var, a linked disk) keeps the caller's spelling.
    assert.equal(resolveOutputProject(alias, "output/deck"), path.join(alias, "output", "deck"));
    assert.equal(resolveOutputProject(alias, path.join(alias, "output", "deck")), path.join(alias, "output", "deck"));
    for (const raw of ["output", "output/../output-evil/deck", "output-evil/deck", "output/loop", "output/a\0b"]) {
      assert.throws(() => resolveOutputProject(real, raw), /under output\//, raw);
    }
    for (const raw of ["output/dangling", "output/not-created-yet"]) {
      assert.throws(() => resolveOutputProject(real, raw), /没有可继续的生成进度/, raw);
    }

    const deck = path.join(output, "deck");
    const cover = path.join(rasters, "cover.png");
    assert.equal(coverRasterFile(deck), null, "no raster yet");
    fs.writeFileSync(path.join(rasters, "p1.png"), TINY_PNG);
    assert.equal(coverRasterFile(deck), fs.realpathSync(path.join(rasters, "p1.png")));
    fs.symlinkSync("p1.png", cover);
    assert.equal(coverRasterFile(deck), fs.realpathSync(path.join(rasters, "p1.png")));
    for (const target of [outside, path.join(scratch, "missing.png")]) {
      fs.rmSync(cover);
      fs.symlinkSync(target, cover);
      assert.equal(coverRasterFile(deck), null, target);
    }
    fs.rmSync(rasters, { recursive: true });
    fs.symlinkSync(scratch, rasters, "dir");
    assert.equal(coverRasterFile(deck), null, "a linked rasters directory must not expose outside images");
    fs.rmSync(rasters);
    fs.writeFileSync(rasters, "not a directory");
    assert.equal(coverRasterFile(deck), null);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
