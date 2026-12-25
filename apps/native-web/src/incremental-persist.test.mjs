import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const { server, projectDiskRevision } = await import("./server.mjs");
const { loadProject } = await import("../../../packages/pptd-v2/dist/index.js");

/** @type {string[]} */
const roots = [];

function createFixtureDeck() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-inc-persist-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "deck.pptd"),
    `${JSON.stringify({
      version: "v2",
      title: "Incremental Persist Deck",
      size: [960, 540],
      masters: [
        {
          id: "m1",
          name: "Master",
          background: { type: "solid", color: "#FFFFFF" },
          elements: [],
        },
      ],
      layouts: [
        {
          id: "l1",
          masterId: "m1",
          name: "Shared Layout",
          background: { type: "solid", color: "#F1F5F9" },
          elements: [
            {
              elementId: "brand",
              elementType: "text",
              bounds: [24, 24, 240, 32],
              content: { text: "Brand V1", fontSize: 16 },
            },
          ],
        },
      ],
      pages: ["pages/01_page.page", "pages/02_page.page", "pages/03_page.page"],
    })}\n`,
  );
  fs.writeFileSync(
    path.join(root, "pages", "01_page.page"),
    `${JSON.stringify({
      pageType: "content",
      layoutId: "l1",
      elements: [
        {
          elementId: "title-1",
          elementType: "text",
          bounds: [80, 80, 800, 60],
          content: { text: "Alpha", fontSize: 32 },
        },
      ],
    })}\n`,
  );
  fs.writeFileSync(
    path.join(root, "pages", "02_page.page"),
    `${JSON.stringify({
      pageType: "content",
      layoutId: "l1",
      elements: [
        {
          elementId: "title-2",
          elementType: "text",
          bounds: [80, 80, 800, 60],
          content: { text: "Second", fontSize: 32 },
        },
      ],
    })}\n`,
  );
  fs.writeFileSync(
    path.join(root, "pages", "03_page.page"),
    `${JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: "title-3",
          elementType: "text",
          bounds: [80, 80, 800, 60],
          content: { text: "Third", fontSize: 32 },
        },
      ],
    })}\n`,
  );
  return root;
}

async function endpoint() {
  if (!server.listening) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  }
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("expected TCP server address");
  return `http://127.0.0.1:${addr.port}`;
}

/**
 * @param {string} base
 * @param {string} urlPath
 * @param {Record<string, unknown>} body
 */
async function post(base, urlPath, body) {
  const res = await fetch(`${base}${urlPath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/**
 * @param {string} base
 * @param {string} urlPath
 */
async function getJson(base, urlPath) {
  const res = await fetch(`${base}${urlPath}`);
  return { status: res.status, body: await res.json() };
}

/**
 * @param {import("../../../packages/pptd-v2/dist/index.js").PptdElement | undefined} element
 */
function textOf(element) {
  if (!element || element.elementType !== "text") return undefined;
  const content = /** @type {{ text?: string } | undefined} */ (element.content);
  return content?.text;
}

after(async () => {
  if (server.listening) await new Promise((resolve) => server.close(() => resolve(undefined)));
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe("incremental persistence, conflict detection, and revision parity", { concurrency: false }, () => {
  it("keeps cached incremental diskRevision identical to full-disk hash across edits, page ops, and layout updates", async () => {
    const base = await endpoint();
    const root = createFixtureDeck();
    const q = `project=${encodeURIComponent(root)}`;

    const opened = await post(base, "/api/open", { path: root, page: 0 });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.revision, projectDiskRevision(root, { bypassCache: true }));

    // Single-slide text & bounds edits
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "select", elementId: "title-1" })).status, 200);
    const editText = await post(base, `/api/command?${q}`, { cmd: "setText", text: "Alpha Updated" });
    assert.equal(editText.status, 200);
    assert.equal(editText.body.revision, projectDiskRevision(root, { bypassCache: true }));

    const editBounds = await post(base, `/api/command?${q}`, { cmd: "setBounds", bounds: [100, 90, 760, 64] });
    assert.equal(editBounds.status, 200);
    assert.equal(editBounds.body.revision, projectDiskRevision(root, { bypassCache: true }));

    // Page addition
    const added = await post(base, `/api/command?${q}`, { cmd: "addPage" });
    assert.equal(added.status, 200);
    assert.equal(added.body.revision, projectDiskRevision(root, { bypassCache: true }));

    // Page reorder
    const reordered = await post(base, `/api/command?${q}`, { cmd: "reorderPage", fromIndex: 0, toIndex: 1 });
    assert.equal(reordered.status, 200);
    assert.equal(reordered.body.revision, projectDiskRevision(root, { bypassCache: true }));

    // Page deletion
    const deleted = await post(base, `/api/command?${q}`, { cmd: "deletePage", index: 3 });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.revision, projectDiskRevision(root, { bypassCache: true }));

    // Layout update + undo + redo propagation
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "layoutEnter", layoutId: "l1" })).status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "select", elementId: "brand" })).status, 200);
    const layoutEdit = await post(base, `/api/command?${q}`, { cmd: "setText", text: "Brand V2" });
    assert.equal(layoutEdit.status, 200);
    assert.equal(layoutEdit.body.revision, projectDiskRevision(root, { bypassCache: true }));

    const diskAfterLayout = loadProject(root);
    const layoutBackedPages = diskAfterLayout.pages.filter((p) => p.page.layoutId === "l1");
    assert.equal(layoutBackedPages.length, 2);
    for (const p of layoutBackedPages) {
      const inherited = p.page.elements.find((el) => el.elementId === "lyt-l1-brand");
      assert.equal(textOf(inherited), "Brand V2");
    }

    const undone = await post(base, `/api/command?${q}`, { cmd: "undo" });
    assert.equal(undone.status, 200);
    assert.equal(undone.body.revision, projectDiskRevision(root, { bypassCache: true }));
    for (const p of loadProject(root).pages.filter((entry) => entry.page.layoutId === "l1")) {
      const inherited = p.page.elements.find((el) => el.elementId === "lyt-l1-brand");
      assert.equal(textOf(inherited), "Brand V1");
    }

    const redone = await post(base, `/api/command?${q}`, { cmd: "redo" });
    assert.equal(redone.status, 200);
    assert.equal(redone.body.revision, projectDiskRevision(root, { bypassCache: true }));
    for (const p of loadProject(root).pages.filter((entry) => entry.page.layoutId === "l1")) {
      const inherited = p.page.elements.find((el) => el.elementId === "lyt-l1-brand");
      assert.equal(textOf(inherited), "Brand V2");
    }
  });

  it("returns HTTP 409 and refreshes live session after external atomic rename and in-place same-size overwrite", async () => {
    const base = await endpoint();
    const root = createFixtureDeck();
    const q = `project=${encodeURIComponent(root)}`;
    const page1 = path.join(root, "pages", "01_page.page");

    const opened = await post(base, "/api/open", { path: root, page: 0 });
    assert.equal(opened.status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "select", elementId: "title-1" })).status, 200);
    const initialEdit = await post(base, `/api/command?${q}`, { cmd: "setText", text: "Alpha" });
    assert.equal(initialEdit.status, 200);
    const revBeforeAtomic = initialEdit.body.revision;

    // Wait past 50ms guard window so inode change is the primary signal for atomic rename.
    await new Promise((resolve) => setTimeout(resolve, 65));

    // Case 1: External atomic rename (new inode)
    const tmpFile = path.join(root, "pages", ".ext-rename.tmp");
    const currentYaml = fs.readFileSync(page1, "utf8");
    fs.writeFileSync(tmpFile, currentYaml.replace("Alpha", "Bravo"), "utf8");
    fs.renameSync(tmpFile, page1);

    const atomicConflict = await post(base, `/api/command?${q}`, {
      cmd: "setText",
      text: "Stale Editor Write",
      baseRevision: revBeforeAtomic,
    });
    assert.equal(atomicConflict.status, 409);
    assert.equal(atomicConflict.body.revision, projectDiskRevision(root, { bypassCache: true }));

    const modelAfterAtomic = await getJson(base, `/api/model?${q}`);
    assert.equal(modelAfterAtomic.status, 200);
    assert.equal(
      modelAfterAtomic.body.model.elements.find(
        (/** @type {{ id: string, text?: string }} */ el) => el.id === "title-1",
      )?.text,
      "Bravo",
    );

    // Case 2: External in-place same-size overwrite within the same tick
    const revBeforeInPlace = atomicConflict.body.revision;
    const beforeStat = fs.lstatSync(page1);
    const bravoYaml = fs.readFileSync(page1, "utf8");
    const charlieYaml = bravoYaml.replace("Bravo", "Delta");
    assert.equal(Buffer.byteLength(charlieYaml, "utf8"), Buffer.byteLength(bravoYaml, "utf8"));
    fs.writeFileSync(page1, charlieYaml, "utf8");
    fs.utimesSync(page1, beforeStat.atime, beforeStat.mtime);

    const inPlaceConflict = await post(base, `/api/command?${q}`, {
      cmd: "setText",
      text: "Stale InPlace Write",
      baseRevision: revBeforeInPlace,
    });
    assert.equal(inPlaceConflict.status, 409);
    assert.equal(inPlaceConflict.body.revision, projectDiskRevision(root, { bypassCache: true }));

    const modelAfterInPlace = await getJson(base, `/api/model?${q}`);
    assert.equal(modelAfterInPlace.status, 200);
    assert.equal(
      modelAfterInPlace.body.model.elements.find(
        (/** @type {{ id: string, text?: string }} */ el) => el.id === "title-1",
      )?.text,
      "Delta",
    );
    assert.equal(textOf(loadProject(root).pages[0]?.page.elements.find((el) => el.elementId === "title-1")), "Delta");
  });

  it("detects a same-size external overwrite that shares the last write's timestamps", async (t) => {
    const root = createFixtureDeck();
    const page = path.join(root, "pages", "01_page.page");
    const lstat = fs.lstatSync;
    const first = lstat(page);
    t.mock.method(fs, "lstatSync", (/** @type {string} */ target, /** @type {any} */ options) => {
      const st = lstat(target, options);
      if (st && target === page) Object.assign(st, { mtimeMs: first.mtimeMs, ctimeMs: first.ctimeMs });
      return st;
    });
    const before = projectDiskRevision(root);
    fs.writeFileSync(page, fs.readFileSync(page, "utf8").replace("Alpha", "Omega"));
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.notEqual(projectDiskRevision(root), before);
    assert.equal(projectDiskRevision(root), projectDiskRevision(root, { bypassCache: true }));
  });

  it("does not report conflicts for page files the revision walk skips or names differently", async () => {
    const base = await endpoint();
    const cases = [["pages/01_page.yaml", "pages/01_page.yaml"]];
    const probe = createFixtureDeck();
    // Case-insensitive volumes open the same file under either spelling.
    if (fs.existsSync(path.join(probe, "PAGES", "01_page.page")))
      cases.push(["PAGES/01_page.page", "pages/01_page.page"]);
    for (const [listed, stored] of cases) {
      const root = createFixtureDeck();
      const manifest = path.join(root, "deck.pptd");
      fs.renameSync(path.join(root, "pages", "01_page.page"), path.join(root, stored));
      fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace("pages/01_page.page", listed));
      const q = `project=${encodeURIComponent(root)}`;
      assert.equal((await post(base, "/api/open", { path: root, page: 0 })).status, 200);
      let revision = (await post(base, `/api/command?${q}`, { cmd: "select", elementId: "title-1" })).body.revision;
      for (const text of ["One", "Two"]) {
        const edited = await post(base, `/api/command?${q}`, { cmd: "setText", text, baseRevision: revision });
        assert.equal(edited.status, 200, `${listed}: ${edited.body.error}`);
        revision = edited.body.revision;
        assert.equal(revision, projectDiskRevision(root, { bypassCache: true }));
      }
    }
  });

  it("snapshots and restores the edited pages of every version", async () => {
    const base = await endpoint();
    const root = createFixtureDeck();
    const q = `project=${encodeURIComponent(root)}`;
    assert.equal((await post(base, "/api/open", { path: root, page: 0 })).status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "select", elementId: "title-1" })).status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "setText", text: "Saved text" })).status, 200);
    const version = await post(base, `/api/versions?${q}`, { label: "Edited" });
    assert.equal(version.status, 200);
    const saved = projectDiskRevision(root, { bypassCache: true });
    const versionRoot = path.join(root, ".versions", version.body.version.id);
    assert.equal(projectDiskRevision(versionRoot, { bypassCache: true }), saved);

    assert.equal((await post(base, `/api/command?${q}`, { cmd: "deletePage", index: 1 })).status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "goToPage", index: 0 })).status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "select", elementId: "title-1" })).status, 200);
    assert.equal((await post(base, `/api/command?${q}`, { cmd: "setText", text: "Later" })).status, 200);
    const restored = await post(base, `/api/versions/restore?${q}`, { id: version.body.version.id });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.revision, saved);
    assert.equal(projectDiskRevision(root, { bypassCache: true }), saved);

    assert.equal((await post(base, `/api/command?${q}`, { cmd: "select", elementId: "title-1" })).status, 200);
    const edited = await post(base, `/api/command?${q}`, { cmd: "setText", text: "After", baseRevision: saved });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.revision, projectDiskRevision(root, { bypassCache: true }));
    assert.equal(loadProject(root).pages.length, 3);
  });
});
