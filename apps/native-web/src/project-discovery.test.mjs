import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { after, describe, it, mock } from "node:test";

const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-projects-"));

function writeProject(
  relativeRoot,
  manifest = "deck.pptd",
  content = "version: v2\ntitle: Demo\npages:\n  - pages/1.yaml\n",
) {
  const projectRoot = path.join(workspaceRoot, relativeRoot);
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, manifest), content);
  return projectRoot;
}

const fixture = writeProject("fixtures/fixture-one");
const legacy = writeProject("output/legacy-output");
const slice = writeProject("output/dsh-slices/generated-slice");
writeProject("output/dsh-slices/extra-level/too-deep");
fs.mkdirSync(path.join(workspaceRoot, "output", "dsh-slices", "missing-manifest"), { recursive: true });

const outside = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-projects-outside-"));
fs.writeFileSync(path.join(outside, "deck.pptd"), "version: v2\npages: []\n");
fs.writeFileSync(path.join(outside, "big.bin"), Buffer.alloc(64 * 1024, 97));
fs.symlinkSync(outside, path.join(workspaceRoot, "output", "dsh-slices", "linked-project"));
const linkedManifest = path.join(workspaceRoot, "output", "dsh-slices", "linked-manifest");
fs.mkdirSync(linkedManifest, { recursive: true });
fs.symlinkSync(path.join(outside, "deck.pptd"), path.join(linkedManifest, "deck.pptd"));
// Nested symlink inside a valid project must not be followed by dirSizeBytes.
fs.symlinkSync(path.join(outside, "big.bin"), path.join(slice, "linked-big.bin"));

const { clearProjectDiscoveryCache, deleteProject, discoverProjects } = await import("./server.mjs");
const { createConcurrencyLimiter, createProjectDiscovery, dirSizeBytes } = await import("./project-discovery.mjs");

after(() => {
  fs.rmSync(workspaceRoot, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

describe("native project discovery", () => {
  it("includes fixtures, legacy output, and one known dsh-slices level only", async () => {
    const rows = (await discoverProjects(workspaceRoot)).map(({ id, path, group, updatedAt }) => ({
      id,
      path,
      group,
      updatedAt,
    }));
    assert.deepEqual(
      rows.map(({ id, path, group }) => ({ id, path, group })),
      [
        { id: "fixture-one", path: fixture, group: "fixture" },
        { id: "legacy-output", path: legacy, group: "generated" },
        { id: "generated-slice", path: slice, group: "generated" },
      ],
    );
    for (const row of rows) {
      assert.equal(typeof row.updatedAt, "number");
      assert.ok(row.updatedAt > 0);
    }
  });

  it("reports each project's on-disk size without following nested symlinks", async () => {
    const rows = await discoverProjects(workspaceRoot);
    for (const row of rows) {
      assert.equal(typeof row.sizeBytes, "number");
      assert.ok(row.sizeBytes > 0);
    }
    const sliceRow = rows.find((row) => row.id === "generated-slice");
    assert.ok(sliceRow);
    // The 64 KiB symlinked file must not be counted.
    assert.ok(sliceRow.sizeBytes < 1024, `expected symlinked file to be excluded, got ${sliceRow.sizeBytes}`);
    assert.equal(await dirSizeBytes(slice), sliceRow.sizeBytes);
  });

  it("does not follow linked project directories or linked manifests", async () => {
    const ids = (await discoverProjects(workspaceRoot)).map((project) => project.id);
    assert.equal(ids.includes("linked-project"), false);
    assert.equal(ids.includes("linked-manifest"), false);
  });

  it("supports includeSize: false and includeManifestMetadata: false without reading manifests or sizes", async () => {
    clearProjectDiscoveryCache();
    const readFileSpy = mock.method(fs.promises, "readFile");
    try {
      const rows = await discoverProjects(workspaceRoot, {
        includeSize: false,
        includeManifestMetadata: false,
      });
      assert.equal(rows.length, 3);
      for (const row of rows) {
        assert.equal(row.sizeBytes, 0);
        assert.equal(row.title, "");
        assert.equal(row.pageCount, 0);
        assert.ok(row.updatedAt > 0);
      }
      assert.equal(readFileSpy.mock.callCount(), 0);
    } finally {
      readFileSpy.mock.restore();
    }
  });

  it("caches per-project metadata and refreshes when manifest or conversation mtime changes", async () => {
    const editable = writeProject(
      "output/dsh-slices/cache-refresh-deck",
      "deck.pptd",
      "version: v2\ntitle: Original Title\npages:\n  - pages/1.yaml\n",
    );
    try {
      clearProjectDiscoveryCache();
      const first = (await discoverProjects(workspaceRoot)).find((p) => p.id === "cache-refresh-deck");
      assert.equal(first?.title, "Original Title");
      assert.equal(first?.pageCount, 1);

      // Warm cache hit should not re-read manifest.
      const readFileSpy = mock.method(fs.promises, "readFile");
      try {
        const second = (await discoverProjects(workspaceRoot)).find((p) => p.id === "cache-refresh-deck");
        assert.equal(second?.title, "Original Title");
        assert.equal(
          readFileSpy.mock.calls.some((call) => String(call.arguments[0]).startsWith(editable)),
          false,
        );
      } finally {
        readFileSpy.mock.restore();
      }

      // Modify manifest with an explicitly newer mtime to force cache refresh.
      const manifestPath = path.join(editable, "deck.pptd");
      fs.writeFileSync(manifestPath, "version: v2\ntitle: Updated Title\npages:\n  - pages/1.yaml\n  - pages/2.yaml\n");
      const future = new Date(Date.now() + 5000);
      fs.utimesSync(manifestPath, future, future);

      const third = (await discoverProjects(workspaceRoot)).find((p) => p.id === "cache-refresh-deck");
      assert.equal(third?.title, "Updated Title");
      assert.equal(third?.pageCount, 2);

      // Updating _agent/assistant-conversation.v1.json updates updatedAt.
      const convPath = path.join(editable, "_agent", "assistant-conversation.v1.json");
      fs.mkdirSync(path.dirname(convPath), { recursive: true });
      fs.writeFileSync(convPath, JSON.stringify({ version: 1, messages: [] }));
      const newer = new Date(Date.now() + 10_000);
      fs.utimesSync(convPath, newer, newer);

      const fourth = (await discoverProjects(workspaceRoot)).find((p) => p.id === "cache-refresh-deck");
      assert.ok(fourth && fourth.updatedAt >= newer.getTime() - 1000);
    } finally {
      fs.rmSync(editable, { recursive: true, force: true });
    }
  });

  it("coalesces concurrent discoverProjects calls for the same workspace and options", async () => {
    clearProjectDiscoveryCache();
    const readFileSpy = mock.method(fs.promises, "readFile");
    try {
      const [a, b, c] = await Promise.all([
        discoverProjects(workspaceRoot),
        discoverProjects(workspaceRoot),
        discoverProjects(workspaceRoot),
      ]);
      assert.deepEqual(a, b);
      assert.deepEqual(b, c);
      // 3 projects total, read once despite 3 concurrent calls.
      const manifestReads = readFileSpy.mock.calls.filter((call) => String(call.arguments[0]).endsWith(".pptd")).length;
      assert.equal(manifestReads, 3);
    } finally {
      readFileSpy.mock.restore();
    }
  });

  it("notices a rewrite that keeps the manifest mtime", async () => {
    const root = writeProject("output/dsh-slices/same-mtime-deck", "deck.pptd", "title: One\npages: []\n");
    const manifest = path.join(root, "deck.pptd");
    const pinned = new Date(Date.now() - 60_000);
    const titleOf = async () => (await discoverProjects(workspaceRoot)).find((p) => p.path === root)?.title;
    try {
      fs.utimesSync(manifest, pinned, pinned);
      assert.equal(await titleOf(), "One");
      fs.writeFileSync(manifest, "title: Two\npages: []\n");
      fs.utimesSync(manifest, pinned, pinned);
      assert.equal(await titleOf(), "Two");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("retries a manifest that could not be read instead of caching a blank title", async () => {
    clearProjectDiscoveryCache();
    const readFile = mock.method(fs.promises, "readFile", async () => {
      throw Object.assign(new Error("too many open files"), { code: "EMFILE" });
    });
    try {
      assert.equal((await discoverProjects(workspaceRoot)).length, 3, "unreadable projects stay listed");
    } finally {
      readFile.mock.restore();
    }
    assert.deepEqual(
      (await discoverProjects(workspaceRoot)).map((p) => p.title),
      ["Demo", "Demo", "Demo"],
    );
  });

  it("shows a project created while another request is still scanning", async () => {
    clearProjectDiscoveryCache();
    const original = fs.promises.readFile;
    let reached = () => {};
    let proceed = () => {};
    const scanning = new Promise((resolve) => (reached = () => resolve(undefined)));
    const gate = new Promise((resolve) => (proceed = () => resolve(undefined)));
    const readFile = mock.method(fs.promises, "readFile", async (/** @type {[string, "utf8"]} */ ...args) => {
      reached();
      await gate;
      return original(...args);
    });
    let created = "";
    try {
      const early = discoverProjects(workspaceRoot);
      await scanning;
      created = writeProject("output/dsh-slices/created-mid-scan");
      const late = discoverProjects(workspaceRoot);
      const later = discoverProjects(workspaceRoot);
      proceed();
      await early;
      assert.ok((await late).some((p) => p.id === "created-mid-scan"));
      assert.strictEqual(await late, await later, "late callers share one follow-up scan");
    } finally {
      proceed();
      readFile.mock.restore();
      if (created) fs.rmSync(created, { recursive: true, force: true });
    }
  });

  it("handles empty workspaces and projects that vanish or cannot be read mid-scan", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-vanish-"));
    const discovery = createProjectDiscovery({ dataRoot: root, repoRoot: root });
    try {
      assert.deepEqual(await discovery.discoverProjects(), []);
      for (let i = 0; i < 40; i++) {
        fs.mkdirSync(path.join(root, "output", `deck-${i}`), { recursive: true });
        fs.writeFileSync(path.join(root, "output", `deck-${i}`, "deck.pptd"), `title: D${i}\npages: []\n`);
      }
      const original = fs.promises.readdir;
      const readdir = mock.method(fs.promises, "readdir", async (/** @type {any[]} */ ...args) => {
        const name = path.basename(String(args[0]));
        if (name === "deck-3") throw Object.assign(new Error("denied"), { code: "EACCES" });
        if (name === "deck-7") fs.rmSync(String(args[0]), { recursive: true, force: true });
        return Reflect.apply(original, fs.promises, args);
      });
      try {
        const ids = (await discovery.discoverProjects()).map((p) => p.id);
        assert.equal(ids.length, 38);
        assert.equal(ids.includes("deck-3") || ids.includes("deck-7"), false);
      } finally {
        readdir.mock.restore();
      }
      assert.equal((await discovery.discoverProjects()).length, 39);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("never runs more tasks than the limit when a caller arrives as a slot frees up", async () => {
    for (let delay = 0; delay < 8; delay++) {
      const run = createConcurrencyLimiter(1);
      let active = 0;
      let peak = 0;
      const task = async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setImmediate(resolve));
        active -= 1;
      };
      let finish = () => {};
      const first = run(() => new Promise((resolve) => (finish = () => resolve(undefined))));
      const queued = run(task);
      finish();
      for (let tick = 0; tick < delay; tick++) await Promise.resolve();
      await Promise.all([first, queued, run(task)]);
      assert.equal(peak, 1, `microtask delay ${delay}`);
    }
  });

  it("deletes a generated project, evicts cache, and refuses fixtures and outside paths", async () => {
    const victim = writeProject("output/dsh-slices/doomed-draft");
    assert.ok(fs.existsSync(victim));
    // Warm the discovery cache before deletion.
    const before = await discoverProjects(workspaceRoot);
    assert.equal(
      before.some((p) => p.id === "doomed-draft"),
      true,
    );

    deleteProject(workspaceRoot, victim);
    assert.equal(fs.existsSync(victim), false);
    const afterDelete = await discoverProjects(workspaceRoot);
    assert.equal(
      afterDelete.some((p) => p.id === "doomed-draft"),
      false,
    );

    assert.throws(() => deleteProject(workspaceRoot, fixture), /output\//);
    assert.throws(() => deleteProject(workspaceRoot, outside), /output\//);
    assert.throws(() => deleteProject(workspaceRoot, "output/dsh-slices"), /可删除的生成项目/);
  });

  it("keeps event-loop lag low during GET /api/projects on a workspace with .versions snapshots", async () => {
    const heavyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-lag-"));
    const slicesDir = path.join(heavyRoot, "output", "dsh-slices");
    fs.mkdirSync(slicesDir, { recursive: true });
    const pageYaml = "pageType: content\nelements: []\n";
    for (let p = 0; p < 12; p++) {
      const proj = path.join(slicesDir, `snap-project-${p}`);
      fs.mkdirSync(path.join(proj, "pages"), { recursive: true });
      fs.writeFileSync(path.join(proj, "deck.pptd"), `version: v2\ntitle: Deck ${p}\npages:\n  - pages/1.yaml\n`);
      for (let i = 1; i <= 8; i++) {
        fs.writeFileSync(path.join(proj, "pages", `${i}.yaml`), pageYaml);
      }
      for (let v = 1; v <= 5; v++) {
        const vPages = path.join(proj, ".versions", `v${v}`, "pages");
        fs.mkdirSync(vPages, { recursive: true });
        for (let i = 1; i <= 8; i++) {
          fs.writeFileSync(path.join(vPages, `${i}.yaml`), pageYaml);
        }
      }
    }

    const discovery = createProjectDiscovery({ dataRoot: heavyRoot, repoRoot: heavyRoot });
    const testServer = http.createServer(async (req, res) => {
      if (req.url === "/api/projects") {
        const projects = await discovery.discoverProjects(heavyRoot);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ projects }));
        return;
      }
      res.writeHead(200);
      res.end("ok");
    });

    await new Promise((resolve) => testServer.listen(0, "127.0.0.1", () => resolve(undefined)));
    const addr = testServer.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;

    try {
      // Warm HTTP stack.
      await fetch(`${baseUrl}/health`);

      // Measure event-loop delay across a cold scan request.
      discovery.clearProjectDiscoveryCache();
      const histogram = monitorEventLoopDelay({ resolution: 1 });
      histogram.enable();
      await new Promise((resolve) => setTimeout(resolve, 1));
      const res = await fetch(`${baseUrl}/api/projects`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.projects.length, 12);
      for (const project of body.projects) {
        assert.ok(project.sizeBytes > 0);
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
      histogram.disable();

      const maxLagMs = histogram.max / 1e6;
      assert.ok(
        maxLagMs < 40,
        `expected async GET /api/projects max event-loop lag < 40ms, got ${maxLagMs.toFixed(2)}ms`,
      );
    } finally {
      await new Promise((resolve) => testServer.close(() => resolve(undefined)));
      fs.rmSync(heavyRoot, { recursive: true, force: true });
    }
  });
});
