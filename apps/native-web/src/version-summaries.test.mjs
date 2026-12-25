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
import { openSession, renderCoverPage } from "../../../packages/canvas-session/dist/index.js";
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
  it("never calls renderAllPages, parses only page 0 on cache misses, and skips snapshot disk hashes when revision is persisted", (t) => {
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
    assert.equal(diskHashCalls, 0, "must perform 0 snapshot disk hashes when latest revision is persisted");
    for (const v of cold.versions) {
      assert.ok(Array.isArray(v.thumbs));
      assert.equal(v.thumbs.length, 1);
    }

    // Warm call hits cache: 0 opens, 0 parsed pages, 0 disk hashes.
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
    assert.equal(diskHashCalls, 0);

    // Strip revision from all manifest entries to simulate legacy snapshots:
    // only versionList.at(-1) should be hashed.
    const manifestPath = path.join(dir, ".versions", "manifest.json");
    const legacyManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")).map(
      (/** @type {Record<string, unknown>} */ entry) => {
        const copy = { ...entry };
        delete copy.revision;
        return copy;
      },
    );
    fs.writeFileSync(manifestPath, JSON.stringify(legacyManifest, null, 2), "utf8");

    const legacy = buildVersionSummaries({
      native: spyNative,
      projectRoot: dir,
      liveRevision,
      coverCache,
      computeDiskRevision(root) {
        diskHashCalls += 1;
        return projectDiskRevision(root);
      },
    });
    assert.equal(legacy.currentVersionId, "v2");
    assert.equal(diskHashCalls, 1, "legacy fallback must hash only versionList.at(-1)");
  });

  it("bounds the in-memory cover cache with LRU eviction", () => {
    const cache = createVersionCoverCache(2);
    cache.set("/proj", "v1", { createdAt: "t1", revision: "r1" }, { id: "c1" });
    cache.set("/proj", "v2", { createdAt: "t2", revision: "r2" }, { id: "c2" });
    // Touch v1 so v2 becomes the LRU entry.
    assert.equal(cache.get("/proj", "v1", { createdAt: "t1", revision: "r1" }).hit, true);
    cache.set("/proj", "v3", { createdAt: "t3", revision: "r3" }, { id: "c3" });
    assert.equal(cache.size, 2);
    assert.equal(cache.get("/proj", "v2", { createdAt: "t2", revision: "r2" }).hit, false);
    assert.equal(cache.get("/proj", "v1", { createdAt: "t1", revision: "r1" }).hit, true);
    assert.equal(cache.get("/proj", "v3", { createdAt: "t3", revision: "r3" }).hit, true);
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
