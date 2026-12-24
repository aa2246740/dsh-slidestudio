import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createEmptyProject } from "@open-slidestudio/pptd-v2";
import { exportEditablePptx } from "./export-deck.js";
import { listMedia, mediaExists, saveMediaFile } from "./domain/media-store.js";

const EXPORT_EPOCH = "export-snapshot-epoch";

/** A ledger whose only fact is a compose seal for the empty page set, so export may start. */
function writeComposedLedger(root: string): void {
  fs.mkdirSync(path.join(root, "_agent"), { recursive: true });
  const ledger = {
    schemaVersion: 1,
    runId: "export-snapshot",
    createdAt: "t",
    updatedAt: "t",
    sourcePack: { manifestSha256: "m", requirementsId: "r", requirements: [] },
    facts: [
      {
        type: "deck.composed",
        factId: "deck.composed:export-snapshot",
        at: "t",
        contextEpochId: EXPORT_EPOCH,
        commandId: "c",
        title: "快照",
        deckSha256: "d".repeat(64),
        pageRevisions: {},
      },
    ],
  };
  fs.writeFileSync(path.join(root, "_agent", "run-ledger.v1.json"), `${JSON.stringify(ledger, null, 2)}\n`);
}

test("media lookup, storage and export snapshots stay inside the project media directory", async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-media-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "deck");
  createEmptyProject(root, { title: "快照" });
  writeComposedLedger(root);
  const media = path.join(root, "media");
  const other = path.join(base, "other");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "image.png"), "outside");
  const original = saveMediaFile(root, "image", Buffer.from("original"));
  assert.equal(mediaExists(root, original.src), true);
  assert.equal(mediaExists(root, "media/../deck.pptd"), false);
  fs.symlinkSync(path.join(other, "image.png"), path.join(media, "alias.png"));
  assert.deepEqual(listMedia(root), [original.src]);
  assert.throws(() => saveMediaFile(root, "alias", Buffer.from("replacement")));
  fs.renameSync(media, `${media}-saved`);
  fs.symlinkSync(other, media, "dir");
  assert.deepEqual(listMedia(root), []);
  assert.equal(mediaExists(root, original.src), false);
  assert.throws(() => saveMediaFile(root, "new", Buffer.from("new")));
  await assert.rejects(exportEditablePptx(root, { contextEpochId: EXPORT_EPOCH }), /media directory/);
  assert.deepEqual(fs.readdirSync(other), ["image.png"]);
});

test("an export whose snapshot copy is refused leaves no snapshot directory in the temp root", async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "export-snapshot-temp-"));
  const savedTempDir = process.env.TMPDIR;
  process.env.TMPDIR = tempRoot;
  try {
    const root = path.join(tempRoot, "deck");
    createEmptyProject(root, { title: "快照" });
    writeComposedLedger(root);
    // The project still loads through a symlinked deck file, but the snapshot
    // copy refuses non-regular files, so the copy fails after the snapshot
    // directory exists. The real deck sits outside the project so that only
    // one .pptd is visible inside it.
    const realDeck = path.join(tempRoot, "real-deck.pptd");
    fs.renameSync(path.join(root, "deck.pptd"), realDeck);
    fs.symlinkSync(realDeck, path.join(root, "deck.pptd"));

    await assert.rejects(
      exportEditablePptx(root, { toolCallId: "snapshot-test", contextEpochId: EXPORT_EPOCH }),
      /refuses a non-regular file/,
    );
    assert.deepEqual(
      fs.readdirSync(tempRoot).filter((name) => name.startsWith("pptd-export-snap-")),
      [],
    );
  } finally {
    if (savedTempDir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = savedTempDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
