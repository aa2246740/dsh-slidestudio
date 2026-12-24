import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listMedia, mediaExists, saveMediaFile } from "./media-store.js";
import { evidencePagesFromReference, maybePlaceImage, parseMarkdownTables } from "./host-media.js";

describe("host media", () => {
  it("writes only regular project media and never follows linked storage", (t) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "host-media-"));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const root = path.join(base, "project");
    const saved = saveMediaFile(root, "picture", Buffer.from("first"));
    assert.equal(mediaExists(root, saved.src), true);
    assert.throws(() => saveMediaFile(root, "picture", Buffer.from("bad"), "bad/file"));
    fs.renameSync(path.join(root, "media"), path.join(base, "saved"));
    fs.symlinkSync(path.join(base, "saved"), path.join(root, "media"), "dir");
    assert.deepEqual(listMedia(root), []);
    assert.throws(() => saveMediaFile(root, "picture", Buffer.from("second")));
    assert.equal(fs.readFileSync(path.join(base, "saved", "picture.png"), "utf8"), "first");
  });

  it("returns no image when no ports are configured", async () => {
    const src = await maybePlaceImage("东京 浅草", {});
    assert.equal(src, undefined);
  });

  it("turns a markdown table into an evidence page", () => {
    const md = `
| 区域 | 营收 | 同店 |
| --- | --- | --- |
| 华东 | 4,887 | +7.2% |
| 华北 | 2,315 | -2.1% |
`;
    const tables = parseMarkdownTables(md);
    assert.equal(tables.length, 1);
    assert.equal(tables[0]!.rows.length, 2);
    const pages = evidencePagesFromReference(md);
    assert.equal(pages.length, 1);
    assert.equal(pages[0]!.exhibit, "table");
    assert.match(pages[0]!.lines.join(" "), /4,887/);
  });
});
