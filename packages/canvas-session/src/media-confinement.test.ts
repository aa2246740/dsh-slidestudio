import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEmptyProject, listComposedPage, saveProject, titleOnlyCoverPage } from "@open-slidestudio/pptd-v2";
import { shapeImageFillFields } from "./image-clip-model.js";
import {
  insertImage,
  insertShape,
  openSession,
  selectElement,
  setImageSrc,
  setPageBackground,
  setSelectedFill,
} from "./index.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DATA_PNG = `data:image/png;base64,${TINY_PNG.toString("base64")}`;

function setupSession() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-media-confinement-"));
  const root = path.join(base, "project");
  const outside = path.join(base, "secret.png");
  const project = createEmptyProject(root, { title: "Media Confinement" });
  listComposedPage(project, "pages/cover.page", titleOnlyCoverPage("Media Confinement"));
  saveProject(project);
  fs.mkdirSync(path.join(root, "media"), { recursive: true });
  fs.writeFileSync(path.join(root, "media", "valid.png"), TINY_PNG);
  fs.writeFileSync(outside, TINY_PNG);
  fs.symlinkSync(outside, path.join(root, "media", "escape.png"));
  const session = openSession(root, {
    allowedControlIds: [
      "insert.image",
      "insert.shape",
      "element.image.replace",
      "element.shape.fill.set",
      "theme.background.set",
    ],
  });
  return {
    root,
    outside,
    session,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("canvas-session media confinement", () => {
  it("does not probe an escaped tile or write placeholders through a redirected media directory", () => {
    const { root, outside, session, cleanup } = setupSession();
    try {
      const tile = (src: string) =>
        shapeImageFillFields(
          {
            elementId: "tile",
            elementType: "shape",
            shapeName: "rect",
            bounds: [0, 0, 100, 100],
            fill: { type: "image", src, mode: "tile" },
          },
          root,
        ).imageFill?.tile;
      assert.deepEqual(tile("media/valid.png"), [1, 1]);
      assert.equal(tile("media/escape.png"), undefined);
      const media = path.join(root, "media");
      fs.renameSync(media, `${media}-saved`);
      fs.symlinkSync(path.dirname(outside), media, "dir");
      assert.throws(() => insertImage(session, "insert.image"));
      assert.equal(fs.existsSync(path.join(path.dirname(outside), "insert-placeholder.png")), false);
    } finally {
      cleanup();
    }
  });

  it("rejects traversal, absolute paths, symlink escapes, and remote URLs in insertImage, setImageSrc, setPageBackground, and setSelectedFill", () => {
    const { outside, session, cleanup } = setupSession();
    try {
      const badSrcs = [
        "../secret.png",
        "media/../secret.png",
        "/etc/passwd",
        outside,
        "media/escape.png",
        "http://127.0.0.1:18080/ssrf.png",
        "https://example.com/remote.png",
        "file:///etc/passwd",
        "data:text/html,<svg onload=alert(1)>",
      ];

      const imageId = insertImage(session, "insert.image", "media/valid.png");
      const shapeId = insertShape(session, "insert.shape", "rect");

      for (const bad of badSrcs) {
        assert.throws(() => insertImage(session, "insert.image", bad), `insertImage should reject ${bad}`);

        selectElement(session, imageId);
        assert.throws(() => setImageSrc(session, "element.image.replace", bad), `setImageSrc should reject ${bad}`);

        assert.throws(
          () => setPageBackground(session, "theme.background.set", { type: "image", src: bad }),
          `setPageBackground should reject ${bad}`,
        );

        selectElement(session, shapeId);
        assert.throws(
          () => setSelectedFill(session, "element.shape.fill.set", { type: "image", src: bad }),
          `setSelectedFill should reject ${bad}`,
        );
      }
    } finally {
      cleanup();
    }
  });

  it("allows valid media/ relative paths and data:image URIs across image and background mutators", () => {
    const { session, cleanup } = setupSession();
    try {
      const id1 = insertImage(session, "insert.image", "media/valid.png");
      const id2 = insertImage(session, "insert.image", DATA_PNG);
      assert.ok(id1 && id2);

      selectElement(session, id1);
      setImageSrc(session, "element.image.replace", DATA_PNG);
      setImageSrc(session, "element.image.replace", "media/valid.png");

      setPageBackground(session, "theme.background.set", { type: "image", src: "media/valid.png" });
      setPageBackground(session, "theme.background.set", { type: "image", src: DATA_PNG });
    } finally {
      cleanup();
    }
  });
});
