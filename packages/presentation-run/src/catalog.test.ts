import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { buildCatalogDto, EXPECTED_VISUAL_FILES, resolveCatalogPreviewFile, resolveRepoRoot } from "./catalog.js";

// These tests read the actual clean-room theme pack and its real JPEG preview strips.
test("catalog joins every real preview strip to its canonical clean-room design.md", () => {
  const root = resolveRepoRoot();
  const catalog = buildCatalogDto(root);
  assert.equal(catalog.styles.length, EXPECTED_VISUAL_FILES);
  assert.deepEqual(catalog.formats, [
    { kind: "Slides", layout: "16:9" },
    { kind: "Slides", layout: "4:3" },
  ]);
  assert.equal(new Set(catalog.styles.map((style) => style.id)).size, EXPECTED_VISUAL_FILES);
  for (const style of catalog.styles) {
    assert.equal(style.designSourceId, `openkimi:reference/design_system/${style.id}/design.md`);
    assert.ok(fs.existsSync(path.join(root, "themes", ...style.id.split("/"), "design.md")), style.id);
    assert.ok(fs.existsSync(path.join(root, "themes", ...style.id.split("/"), "preview-strip.jpg")), style.id);
    assert.equal(style.category, style.id.split("/")[0]);
    for (const preview of style.previews) {
      const file = resolveCatalogPreviewFile(preview.sourceId, root);
      assert.ok(file);
      assert.equal(file.sha256, preview.hash);
      assert.equal(crypto.createHash("sha256").update(file.bytes).digest("hex"), preview.hash);
      assert.equal(file.byteLength, file.bytes.length);
      assert.equal(preview.url, `/slides/catalog/previews/${encodeURIComponent(preview.sourceId)}`);
    }
  }
});

test("unknown preview identities cannot become arbitrary file reads", () => {
  assert.equal(resolveCatalogPreviewFile("../../private-file", resolveRepoRoot()), null);
});
