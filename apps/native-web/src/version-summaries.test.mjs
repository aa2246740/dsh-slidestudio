import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  createEmptyProject,
  listComposedPage,
  saveProject,
  titleOnlyCoverPage,
} from "../../../packages/pptd-v2/dist/index.js";
import { openSession, renderAllPages, renderCoverPage } from "../../../packages/canvas-session/dist/index.js";
import {
  listVersions,
  projectDiskRevision,
  snapshotVersion,
  versionDir,
} from "../../../packages/project-store/dist/index.js";
import { buildVersionSummaries, createVersionCoverCache } from "./version-summaries.mjs";
import { httpEndpoint } from "./review-test-fixtures.mjs";

/**
 * @param {string} dir
 * @param {number} slideCount
 * @param {string} coverTitle
 */
function writeMultiSlideDeck(dir, slideCount, coverTitle) {
  const project = createEmptyProject(dir, { title: coverTitle });
  for (let i = 0; i < slideCount; i++) {
    const label = i === 0 ? coverTitle : `Slide ${i + 1}`;
    listComposedPage(project, `pages/${String(i + 1).padStart(2, "0")}_slide.page`, titleOnlyCoverPage(label));
  }
  saveProject(project);
  return project;
}

describe("cover-only version summaries", () => {
  it("never calls renderAllPages, parses only page 0 on cache misses, and hashes only the latest snapshot when revisions are persisted", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "version-summaries-unit-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const project = writeMultiSlideDeck(dir, 5, "Cover V1");
    snapshotVersion(dir, { label: "V1" });
    /** @type {{ content: { text: string } }} */ (project.pages[0].page.elements[0]).content.text = "Cover V2";
    saveProject(project);
    snapshotVersion(dir, { label: "V2" });

    let openCalls = 0;
    let parsedPagesTotal = 0;
    let diskHashCalls = 0;
    const coverCache = createVersionCoverCache(16);

    const spyNative = {
      store: { listVersions, versionDir },
      canvas: {
        /** @param {string} source @param {{ allowedControlIds?: string[], maxPages?: number }} [opts] */
        openSession(source, opts) {
          openCalls += 1;
          assert.equal(opts?.maxPages, 1, "GET /api/versions must open snapshots with maxPages: 1");
          const session = openSession(source, opts);
          parsedPagesTotal += session.project.pages.length;
          return session;
        },
        renderCoverPage,
        renderAllPages() {
          throw new Error("renderAllPages must not be called during GET /api/versions");
        },
      },
    };

    const liveRevision = projectDiskRevision(dir);
    const cold = buildVersionSummaries({
      native: spyNative,
      projectRoot: dir,
      liveRevision,
      coverCache,
      computeDiskRevision(root) {
        diskHashCalls += 1;
        return projectDiskRevision(root);
      },
    });

    assert.equal(cold.versions.length, 2);
    assert.equal(cold.currentVersionId, "v2");
    assert.equal(openCalls, 2);
    assert.equal(parsedPagesTotal, 2, "must parse at most 1 page per uncached snapshot");
    assert.equal(diskHashCalls, 1, "only the latest snapshot is checked against the disk");
    for (const v of cold.versions) {
      assert.ok(Array.isArray(v.thumbs));
      assert.equal(v.thumbs.length, 1);
    }

    // Warm call hits cache: 0 opens, 0 parsed pages.
    const warm = buildVersionSummaries({
      native: spyNative,
      projectRoot: dir,
      liveRevision,
      coverCache,
      computeDiskRevision(root) {
        diskHashCalls += 1;
        return projectDiskRevision(root);
      },
    });
    assert.equal(warm.currentVersionId, "v2");
    assert.equal(openCalls, 2, "warm call must not re-open cached snapshots");
    assert.equal(diskHashCalls, 2);

    // Strip revision from all manifest entries to simulate legacy snapshots.
    const manifestPath = path.join(dir, ".versions", "manifest.json");
    const legacyManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")).map(
      (/** @type {Record<string, unknown>} */ entry) => {
        const copy = { ...entry };
        delete copy.revision;
        return copy;
      },
    );
    fs.writeFileSync(manifestPath, JSON.stringify(legacyManifest, null, 2), "utf8");

    const legacyCache = createVersionCoverCache(16);
    const legacyRun = () =>
      buildVersionSummaries({
        native: spyNative,
        projectRoot: dir,
        liveRevision,
        coverCache: legacyCache,
        computeDiskRevision(root) {
          diskHashCalls += 1;
          return projectDiskRevision(root);
        },
      });
    const legacy = legacyRun();
    assert.equal(legacy.currentVersionId, "v2");
    assert.deepEqual(
      legacy.versions.map((v) => v.revision),
      cold.versions.map((v) => v.revision),
      "legacy snapshots still report their revision",
    );
    diskHashCalls = 0;
    legacyRun();
    assert.equal(diskHashCalls, 1, "a legacy revision is hashed once, then only the latest is checked");
  });

  it("bounds the in-memory cover cache with LRU eviction", () => {
    const cache = createVersionCoverCache(2);
    /** @param {string} id */
    const entry = (id) => ({ files: [], stamp: "", cover: { id }, revision: id });
    cache.set("/proj/v1", entry("c1"));
    cache.set("/proj/v2", entry("c2"));
    // Touch v1 so v2 becomes the LRU entry.
    assert.ok(cache.get("/proj/v1"));
    cache.set("/proj/v3", entry("c3"));
    assert.equal(cache.size, 2);
    assert.equal(cache.get("/proj/v2"), undefined);
    assert.ok(cache.get("/proj/v1"));
    assert.ok(cache.get("/proj/v3"));
  });

  it("matches the full render and follows snapshots edited, deleted or linked by hand", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "version-summaries-disk-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "version-summaries-outside-"));
    t.after(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    });
    const project = writeMultiSlideDeck(dir, 4, "Original");
    project.pages[0].page.elements.push({
      elementId: "number",
      elementType: "text",
      bounds: [10, 500, 100, 20],
      content: { text: "{page} / {pages}", field: "pageNumber" },
    });
    saveProject(project);
    fs.renameSync(path.join(dir, "deck.pptd"), path.join(dir, "presentation.pptd"));
    for (const label of ["V1", "V2", "V3"]) snapshotVersion(dir, { label });

    const coverCache = createVersionCoverCache();
    const list = () =>
      buildVersionSummaries({
        native: { store: { listVersions, versionDir }, canvas: { openSession, renderCoverPage } },
        projectRoot: dir,
        liveRevision: projectDiskRevision(dir),
        coverCache,
        computeDiskRevision: projectDiskRevision,
      });
    const first = list();
    assert.equal(first.currentVersionId, "v3");
    assert.deepEqual(first.versions[0].thumbs, [renderAllPages(openSession(versionDir(dir, "v1")))[0]]);

    const cover = path.join(versionDir(dir, "v1"), "pages", "01_slide.page");
    fs.writeFileSync(cover, fs.readFileSync(cover, "utf8").replace("Original", "Modified"));
    fs.rmSync(versionDir(dir, "v2"), { recursive: true });
    // A page the cover never reads still decides whether the live deck is saved.
    const lastPage = path.join(versionDir(dir, "v3"), "pages", "04_slide.page");
    fs.writeFileSync(lastPage, fs.readFileSync(lastPage, "utf8").replace("Slide 4", "Changed"));

    const second = list();
    assert.match(JSON.stringify(second.versions[0].thumbs), /Modified/);
    assert.equal(second.versions[1].thumbs, undefined);
    assert.equal(second.currentVersionId, undefined);

    const moved = path.join(outside, "v3");
    fs.renameSync(versionDir(dir, "v3"), moved);
    fs.symlinkSync(moved, versionDir(dir, "v3"));
    assert.equal(list().versions[2].thumbs, undefined);
  });

  it("lists versions of a deck without pages", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "version-summaries-empty-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    createEmptyProject(dir, { title: "Empty" });
    snapshotVersion(dir, { label: "V1" });
    const { versions, currentVersionId } = buildVersionSummaries({
      native: { store: { listVersions, versionDir }, canvas: { openSession, renderCoverPage } },
      projectRoot: dir,
      liveRevision: projectDiskRevision(dir),
      coverCache: createVersionCoverCache(),
      computeDiskRevision: projectDiskRevision,
    });
    assert.deepEqual(versions[0].thumbs, []);
    assert.equal(currentVersionId, "v1");
  });

  it("GET /api/versions returns cover-only thumbs and accurate currentVersionId while GET /api/versions/:id returns all slides", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "version-summaries-http-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    writeMultiSlideDeck(dir, 4, "HTTP Cover V1");
    const base = await httpEndpoint();
    const opened = await fetch(`${base}/api/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: dir, page: 0 }),
    });
    assert.equal(opened.status, 200);

    const snap1 = await fetch(`${base}/api/versions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: dir, label: "V1", note: "baseline:original" }),
    });
    assert.equal(snap1.status, 200);

    // Before edits: currentVersionId matches v1 and thumbs has only the cover.
    const beforeEdit = await fetch(`${base}/api/versions?project=${encodeURIComponent(dir)}`).then((r) => r.json());
    assert.equal(beforeEdit.currentVersionId, "v1");
    assert.equal(beforeEdit.versions.length, 1);
    assert.equal(beforeEdit.versions[0].thumbs.length, 1);
    assert.equal(
      beforeEdit.versions[0].thumbs[0].elements.find((/** @type {{ id: string }} */ e) => e.id === "title")?.text,
      "HTTP Cover V1",
    );

    // Edit slide 0 via /api/command: currentVersionId becomes undefined.
    const edited = await fetch(`${base}/api/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: dir, cmd: "setBackground", color: "#F0F4FF" }),
    });
    assert.equal(edited.status, 200);

    const afterEdit = await fetch(`${base}/api/versions?project=${encodeURIComponent(dir)}`).then((r) => r.json());
    assert.equal(afterEdit.currentVersionId, undefined);
    assert.equal(afterEdit.versions[0].thumbs.length, 1);

    // Snapshot again: currentVersionId matches v2, every version still has <= 1 thumb.
    const snap2 = await fetch(`${base}/api/versions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: dir, label: "V2" }),
    });
    assert.equal(snap2.status, 200);

    const afterSnap2 = await fetch(`${base}/api/versions?project=${encodeURIComponent(dir)}`).then((r) => r.json());
    assert.equal(afterSnap2.currentVersionId, "v2");
    assert.equal(afterSnap2.versions.length, 2);
    for (const v of afterSnap2.versions) {
      assert.ok(v.thumbs.length <= 1);
    }

    // GET /api/versions/:id still returns full model + all 4 slide thumbs.
    const preview = await fetch(`${base}/api/versions/v1?project=${encodeURIComponent(dir)}`).then((r) => r.json());
    assert.equal(preview.version.id, "v1");
    assert.ok(preview.model);
    assert.equal(preview.thumbs.length, 4);
  });
});
