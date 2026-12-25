import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it, mock } from "node:test";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.now();
const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-retention-"));

function writeProject(relativeRoot, manifest = "deck.pptd") {
  const projectRoot = path.join(workspaceRoot, relativeRoot);
  fs.mkdirSync(projectRoot, { recursive: true });
  const manifestPath = path.join(projectRoot, manifest);
  fs.writeFileSync(manifestPath, "version: v2\npages: []\n");
  fs.writeFileSync(path.join(projectRoot, "export.pptx"), "fake-pptx");
  return { projectRoot, manifestPath };
}

function ageAll(projectRoot, days) {
  const at = new Date(now - days * DAY_MS);
  for (const name of fs.readdirSync(projectRoot)) {
    fs.utimesSync(path.join(projectRoot, name), at, at);
  }
  fs.utimesSync(projectRoot, at, at);
}

/** @param {string} target @param {number} days */
function ageTree(target, days) {
  if (fs.lstatSync(target).isDirectory()) {
    for (const name of fs.readdirSync(target)) ageTree(path.join(target, name), days);
  }
  const at = new Date(now - days * DAY_MS);
  fs.utimesSync(target, at, at);
}

const oldGen = writeProject("output/old-deck");
const freshGen = writeProject("output/fresh-deck");
const oldSlice = writeProject("output/dsh-slices/old-slice");
const oldFixture = writeProject("fixtures/old-fixture");
const noManifest = path.join(workspaceRoot, "output", "no-manifest");
fs.mkdirSync(noManifest, { recursive: true });
ageAll(oldGen.projectRoot, 10);
ageAll(oldSlice.projectRoot, 30);
ageAll(oldFixture.projectRoot, 60);
ageAll(noManifest, 60);

const editedGen = writeProject("output/edited-deck");
fs.writeFileSync(editedGen.manifestPath, "version: v2\npages: [pages/01.page]\n");
ageAll(editedGen.projectRoot, 30);
fs.mkdirSync(path.join(editedGen.projectRoot, "pages"));
fs.writeFileSync(path.join(editedGen.projectRoot, "pages", "01.page"), "elements: []\n");
const versionedGen = writeProject("output/versioned-deck");
ageAll(versionedGen.projectRoot, 30);
fs.mkdirSync(path.join(versionedGen.projectRoot, ".versions"));
fs.writeFileSync(path.join(versionedGen.projectRoot, ".versions", "manifest.json"), "[]");

const outside = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-retention-outside-"));
fs.writeFileSync(path.join(outside, "deck.pptx"), "x");
const linked = path.join(workspaceRoot, "output", "linked-dir");
fs.symlinkSync(outside, linked);

const { clearProjectDiscoveryCache, discoverProjects, retentionDaysFromEnv, sweepStaleProjects } =
  await import("./server.mjs");

after(() => {
  fs.rmSync(workspaceRoot, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

describe("stale project retention", () => {
  it("parses the retention window from env", () => {
    assert.equal(retentionDaysFromEnv({}), 0);
    assert.equal(retentionDaysFromEnv({ SLIDESTUDIO_RETENTION_DAYS: "" }), 0);
    assert.equal(retentionDaysFromEnv({ SLIDESTUDIO_RETENTION_DAYS: "3" }), 3);
    assert.equal(retentionDaysFromEnv({ SLIDESTUDIO_RETENTION_DAYS: "0" }), 0);
    assert.throws(() => retentionDaysFromEnv({ SLIDESTUDIO_RETENTION_DAYS: "-1" }), /non-negative/);
    assert.throws(() => retentionDaysFromEnv({ SLIDESTUDIO_RETENTION_DAYS: "soon" }), /non-negative/);
  });

  it("deletes only stale generated projects without reading manifests or walking .versions trees", async () => {
    // Seed a .versions snapshot inside freshGen to confirm sweep never walks into it.
    const versionsDir = path.join(freshGen.projectRoot, ".versions", "v1", "pages");
    fs.mkdirSync(versionsDir, { recursive: true });
    fs.writeFileSync(path.join(versionsDir, "1.yaml"), "pageType: content\nelements: []\n");

    // Warm the discovery cache before sweeping to confirm sweep invalidates deleted entries.
    await discoverProjects(workspaceRoot);
    clearProjectDiscoveryCache();

    const readFileSpy = mock.method(fs.promises, "readFile");
    const readdirSpy = mock.method(fs.promises, "readdir");
    const readdirSyncSpy = mock.method(fs, "readdirSync");

    let result;
    try {
      result = await sweepStaleProjects(workspaceRoot, { days: 7, now });
    } finally {
      readFileSpy.mock.restore();
      readdirSpy.mock.restore();
      readdirSyncSpy.mock.restore();
    }

    assert.equal(result.skipped, false);
    assert.deepEqual([...result.deleted].sort(), ["old-deck", "old-slice"]);
    assert.deepEqual(result.errors, []);
    assert.equal(fs.existsSync(oldGen.projectRoot), false);
    assert.equal(fs.existsSync(oldSlice.projectRoot), false);
    assert.equal(fs.existsSync(freshGen.projectRoot), true);
    assert.equal(fs.existsSync(editedGen.projectRoot), true, "a page edit keeps the deck even if its manifest is old");
    assert.equal(fs.existsSync(versionedGen.projectRoot), true, "a saved version keeps the deck");
    assert.equal(fs.existsSync(oldFixture.projectRoot), true);
    assert.equal(fs.existsSync(noManifest), true);
    assert.equal(fs.existsSync(linked), true);

    // Zero YAML manifest reads and zero recursive .versions/ walks.
    assert.equal(readFileSpy.mock.callCount(), 0);
    const readdirPaths = [...readdirSpy.mock.calls, ...readdirSyncSpy.mock.calls].map((call) =>
      String(call.arguments[0]),
    );
    assert.equal(
      readdirPaths.some((p) => p.includes(".versions")),
      false,
      `sweepStaleProjects must not traverse .versions trees: ${readdirPaths.join(", ")}`,
    );

    const remaining = await discoverProjects(workspaceRoot);
    assert.equal(
      remaining.some((p) => p.id === "old-deck" || p.id === "old-slice"),
      false,
    );
  });

  it("keeps a project whose pages, media or notes changed after its deck file", async () => {
    for (const recent of ["pages/1.page", "media/photo.png", "_agent/notes/latest.json", ".versions/v2/deck.pptd"]) {
      const { projectRoot } = writeProject("output/edited-inside");
      const file = path.join(projectRoot, recent);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "x");
      ageTree(projectRoot, 30);
      // A new snapshot is noticed through the .versions directory, everything else through the file.
      const touched = recent.startsWith(".versions") ? path.join(projectRoot, ".versions") : file;
      fs.utimesSync(touched, new Date(now), new Date(now));

      const kept = await sweepStaleProjects(workspaceRoot, { days: 7, now });
      assert.deepEqual(kept, { deleted: [], errors: [], skipped: false }, recent);
      assert.equal(fs.existsSync(file), true, recent);

      ageTree(projectRoot, 30);
      assert.deepEqual((await sweepStaleProjects(workspaceRoot, { days: 7, now })).deleted, ["edited-inside"]);
    }
  });

  it("keeps a deck that is saved while the sweep is scanning", async () => {
    const { projectRoot, manifestPath } = writeProject("output/saved-mid-sweep");
    ageTree(projectRoot, 30);
    const original = fs.promises.lstat;
    let saved = false;
    const lstat = mock.method(fs.promises, "lstat", async (/** @type {any[]} */ ...args) => {
      const stat = await Reflect.apply(original, fs.promises, args);
      if (String(args[0]) === manifestPath) {
        fs.writeFileSync(manifestPath, "version: v2\ntitle: Just saved\npages: []\n");
        saved = true;
      }
      return stat;
    });
    try {
      const result = await sweepStaleProjects(workspaceRoot, { days: 7, now });
      assert.equal(saved, true);
      assert.deepEqual(result.deleted, []);
      assert.match(fs.readFileSync(manifestPath, "utf8"), /Just saved/);
    } finally {
      lstat.mock.restore();
      fs.rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it("does nothing when retention is disabled", async () => {
    const result = await sweepStaleProjects(workspaceRoot, { days: 0, now });
    assert.equal(result.skipped, true);
    assert.deepEqual(result.deleted, []);
    assert.equal(fs.existsSync(freshGen.projectRoot), true);
  });
});
