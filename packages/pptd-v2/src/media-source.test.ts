import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertValidMediaSource, isSafeImageDataUrl, resolveMediaSource } from "./media-source.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DATA_PNG = `data:image/png;base64,${TINY_PNG.toString("base64")}`;

function makeProject(): { root: string; media: string; outside: string; cleanup: () => void } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pptd-media-src-"));
  const root = path.join(base, "project");
  const media = path.join(root, "media");
  const outside = path.join(base, "secret.png");
  fs.mkdirSync(media, { recursive: true });
  fs.writeFileSync(path.join(media, "photo.png"), TINY_PNG);
  fs.mkdirSync(path.join(media, "nested"), { recursive: true });
  fs.writeFileSync(path.join(media, "nested", "card.jpg"), TINY_PNG);
  fs.writeFileSync(outside, TINY_PNG);
  return {
    root,
    media,
    outside,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("resolveMediaSource", () => {
  it("accepts valid media/ relative paths, bare filenames, nested paths, and data:image URIs", () => {
    const { root, media, cleanup } = makeProject();
    try {
      const realMedia = fs.realpathSync(media);
      const r1 = resolveMediaSource(root, "media/photo.png");
      assert.deepEqual(r1, { ok: true, kind: "file", path: path.join(realMedia, "photo.png"), exists: true });

      const r2 = resolveMediaSource(root, "photo.png");
      assert.deepEqual(r2, { ok: true, kind: "file", path: path.join(realMedia, "photo.png"), exists: true });

      const r3 = resolveMediaSource(root, "media/nested/card.jpg");
      assert.deepEqual(r3, { ok: true, kind: "file", path: path.join(realMedia, "nested", "card.jpg"), exists: true });

      const r4 = resolveMediaSource(root, DATA_PNG);
      assert.deepEqual(r4, { ok: true, kind: "data", data: DATA_PNG });
      assert.equal(isSafeImageDataUrl(DATA_PNG), true);
    } finally {
      cleanup();
    }
  });

  it("handles missing media/ directory gracefully without throwing ENOENT", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "pptd-no-media-"));
    try {
      const missingRes = resolveMediaSource(base, "media/photo.png", { requireExists: true });
      assert.equal(missingRes.ok, false);
      if (!missingRes.ok) assert.equal(missingRes.reason, "missing");

      const ingestionRes = resolveMediaSource(base, "media/photo.png", { requireExists: false });
      assert.equal(ingestionRes.ok, true);
      if (ingestionRes.ok && ingestionRes.kind === "file") {
        assert.equal(ingestionRes.exists, false);
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("rejects traversal sequences, absolute paths, null bytes, and remote URL schemes", () => {
    const { root, outside, cleanup } = makeProject();
    try {
      const unsafeInputs = [
        "../secret.png",
        "media/../secret.png",
        "media/nested/../../secret.png",
        "media/nested/..",
        ".",
        "media/.",
        "media/nested",
        "C:\\temp\\photo.png",
        "C:/temp/photo.png",
        "media/C:/temp/photo.png",
        "media/%2e%2e/secret.png",
        "media/%252e%252E/secret.png",
        "media/.%2E/secret.png",
        "nested%2Fphoto.png",
        "nested%255cphoto.png",
        "photo%00.png",
        "/etc/passwd",
        outside,
        "media//photo.png",
        "media/",
        "photo.png\0.jpg",
        "media\\photo.png",
        "http://127.0.0.1:8080/ssrf.png",
        "https://example.com/image.png",
        " HTTP://example.com/image.png",
        " https://example.com/image.png",
        "ftp://example.com/photo.png",
        "javascript:void(0)",
        "file:///etc/passwd",
        "//127.0.0.1/share/a.png",
        "data:text/html,<script>alert(1)</script>",
        "",
        "   ",
      ];
      for (const bad of unsafeInputs) {
        const res = resolveMediaSource(root, bad, { requireExists: false });
        assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
        if (!res.ok) assert.equal(res.reason, "unsafe", `expected unsafe reason for ${JSON.stringify(bad)}`);
        assert.throws(() => assertValidMediaSource(root, bad, { requireExists: false }));
      }
    } finally {
      cleanup();
    }
  });

  it("keeps literal filename spelling and accepts inline images without treating SVG as a path", () => {
    const { root, media, cleanup } = makeProject();
    try {
      for (const name of ["折扣 50%.png", "100%完工.png", "a%zz.png", "a%20b.png", " 空格.png"]) {
        fs.writeFileSync(path.join(media, name), TINY_PNG);
        const file = resolveMediaSource(root, name);
        assert.deepEqual(file, { ok: true, kind: "file", path: fs.realpathSync(path.join(media, name)), exists: true });
      }
      for (const type of ["png", "jpeg", "webp", "svg+xml"]) {
        const data = `data:image/${type};base64,AAAA`;
        assert.deepEqual(resolveMediaSource(root, data), { ok: true, kind: "data", data });
      }
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
      const data = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
      assert.deepEqual(resolveMediaSource(root, `DATA:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`), {
        ok: true,
        kind: "data",
        data,
      });
    } finally {
      cleanup();
    }
  });

  it("anchors the media directory to the project even when the project path itself has an alias", () => {
    const { root, media, outside, cleanup } = makeProject();
    try {
      const alias = `${root}-alias`;
      fs.symlinkSync(root, alias, "dir");
      assert.equal(resolveMediaSource(alias, "media/photo.png").ok, true);
      fs.renameSync(media, `${media}-saved`);
      fs.symlinkSync(path.dirname(outside), media, "dir");
      for (const src of ["secret.png", "missing.png"]) {
        for (const requireExists of [true, false]) {
          const result = resolveMediaSource(alias, src, { requireExists });
          assert.equal(!result.ok && result.reason, "unsafe");
        }
      }
      fs.unlinkSync(media);
      fs.symlinkSync(`${root}-missing`, media, "dir");
      assert.equal(resolveMediaSource(root, "future.png", { requireExists: false }).ok, false);
    } finally {
      cleanup();
    }
  });

  it("blocks file symlinks, directory symlinks, and dangling symlinks escaping media/", () => {
    const { root, media, outside, cleanup } = makeProject();
    try {
      const outsideDir = path.dirname(outside);
      fs.symlinkSync(outside, path.join(media, "escape.png"));
      fs.symlinkSync(outsideDir, path.join(media, "escape-dir"));
      fs.symlinkSync(path.join(outsideDir, "nonexistent.png"), path.join(media, "dangling.png"));
      fs.symlinkSync(path.join(media, "nonexistent.png"), path.join(media, "dangling-local.png"));
      fs.symlinkSync(path.join(outsideDir, "missing"), path.join(media, "dangling-dir"), "dir");
      // Symlink staying strictly inside media/ is allowed.
      fs.symlinkSync(path.join(media, "photo.png"), path.join(media, "alias.png"));

      for (const bad of [
        "media/escape.png",
        "media/escape-dir/secret.png",
        "media/escape-dir/future.png",
        "media/dangling.png",
        "media/dangling-local.png",
        "media/dangling-dir/future.png",
      ]) {
        const res = resolveMediaSource(root, bad, { requireExists: false });
        assert.equal(res.ok, false, `expected symlink rejection for ${bad}`);
        if (!res.ok) assert.equal(res.reason, "unsafe", `expected unsafe reason for ${bad}`);
      }

      const okAlias = resolveMediaSource(root, "media/alias.png", { requireExists: true });
      assert.equal(okAlias.ok, true);
      if (okAlias.ok && okAlias.kind === "file") {
        assert.equal(okAlias.path, path.join(fs.realpathSync(media), "photo.png"));
      }
    } finally {
      cleanup();
    }
  });

  it("rejects data URLs when allowDataUrl is false", () => {
    const { root, cleanup } = makeProject();
    try {
      const res = resolveMediaSource(root, DATA_PNG, { allowDataUrl: false });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.reason, "unsafe");
    } finally {
      cleanup();
    }
  });
});
