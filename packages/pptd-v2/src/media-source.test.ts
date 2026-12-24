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
        "/etc/passwd",
        outside,
        "media//photo.png",
        "media/",
        "photo.png\0.jpg",
        "media\\photo.png",
        "http://127.0.0.1:8080/ssrf.png",
        "https://example.com/image.png",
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

  it("blocks file symlinks, directory symlinks, and dangling symlinks escaping media/", () => {
    const { root, media, outside, cleanup } = makeProject();
    try {
      const outsideDir = path.dirname(outside);
      fs.symlinkSync(outside, path.join(media, "escape.png"));
      fs.symlinkSync(outsideDir, path.join(media, "escape-dir"));
      fs.symlinkSync(path.join(outsideDir, "nonexistent.png"), path.join(media, "dangling.png"));
      // Symlink staying strictly inside media/ is allowed.
      fs.symlinkSync(path.join(media, "photo.png"), path.join(media, "alias.png"));

      for (const bad of [
        "media/escape.png",
        "media/escape-dir/secret.png",
        "media/escape-dir/future.png",
        "media/dangling.png",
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
