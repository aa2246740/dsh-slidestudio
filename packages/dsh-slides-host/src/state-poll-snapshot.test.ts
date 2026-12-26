import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { calculateMaterialFingerprint, createEmptyProject, loadProject, saveProject } from "@open-slidestudio/pptd-v2";
import {
  createPresentationRun,
  ensureRunLedger,
  inspectProjectCapabilities,
  inspectProjectExecution,
  currentVisualReviewsMissing,
  inspectGenerationActivitySnapshot,
  observeProjectSnapshot,
  persistPresentationRunProvider,
  readRunLedger,
  type RunInspection,
  type ExecutionProjection,
  readVerifiedDelivery,
  recordExportSucceeded,
  recordPageRevision,
  recordTodo,
} from "@open-slidestudio/presentation-run";
import { handleSlidesRequest, type SlidesHostRuntime } from "./routes.js";
import { SliceSessionStore } from "./slice-session.js";

function makeBoundSession(pageCount = 6) {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "state-poll-snapshot-"));
  const dshHome = path.join(workspaceRoot, ".dsh");
  fs.mkdirSync(dshHome, { recursive: true });
  const store = new SliceSessionStore(workspaceRoot);
  const sessionId = "sess-poll-snapshot";
  const { binding } = store.openProject({
    dshSessionId: sessionId,
    title: "Poll Snapshot Deck",
    design: { kind: "self-directed" },
    provider: { providerId: "minimax-cn", modelId: "MiniMax-M3" },
  });
  const root = store.resolveRoot(binding);
  const project = createEmptyProject(root, { title: "Poll Snapshot Deck" });
  project.presentation.pages = [];
  project.pages = [];
  const plan = [];
  for (let i = 1; i <= pageCount; i += 1) {
    const pageId = i === 1 ? "cover" : `slide-${String(i).padStart(2, "0")}`;
    const rel = `pages/${pageId}.page`;
    project.presentation.pages.push(rel);
    project.pages.push({
      path: rel,
      page: {
        pageType: i === 1 ? "cover" : "content",
        elements: [
          {
            elementId: `title-${i}`,
            elementType: "text",
            bounds: [60, 48, 840, 64],
            text: `Slide ${i} Heading`,
            fontSize: 32,
          },
          {
            elementId: `body-${i}`,
            elementType: "text",
            bounds: [60, 140, 840, 320],
            text: `Body content for slide ${i}`,
            fontSize: 18,
          },
        ],
      },
    });
    plan.push({
      pageId,
      title: `Slide ${i}`,
      layoutFamily: i === 1 ? "cover" : "two-column",
      exhibits: ["none"],
    });
  }
  saveProject(project);

  ensureRunLedger(root, {
    manifestSha256: "manifest-sha",
    requirementsId: "req-id",
    requirements: [],
    executionPolicy: {
      currentRenderedLayoutRequired: true,
      structuralReviewRequired: true,
    },
  });
  const ctx = { commandId: "cmd-1", contextEpochId: "epoch-1" };
  recordTodo(root, ctx, plan);
  for (const loaded of project.pages) {
    const pageId = path.basename(loaded.path, ".page");
    recordPageRevision(root, ctx, pageId, loaded.page);
  }

  const presentation = createPresentationRun();
  const runtime: SlidesHostRuntime = {
    store,
    workspaceRoot,
    dshHome,
    presentation,
    agentBusy: () => false,
    markBusy: () => {},
    cancelRateLimitWait: () => {},
    operatorStop: async () => {},
    getAgent: () => undefined,
    createAgent: async () => ({ sessionId }),
    resumeAgent: async () => {},
    switchModel: async () => {},
  };
  return { workspaceRoot, root, sessionId, store, presentation, runtime, binding };
}

function pollState(
  runtime: SlidesHostRuntime,
  sessionId: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = {
      method: "GET",
      url: `/slides/state/${encodeURIComponent(sessionId)}`,
      headers: { host: "127.0.0.1:13080" },
    } as unknown as IncomingMessage;
    let status = 0;
    let raw = "";
    const res = {
      writeHead(code: number) {
        status = code;
      },
      setHeader() {},
      end(chunk?: unknown) {
        if (chunk) raw += String(chunk);
        try {
          resolve({ status, body: JSON.parse(raw) as Record<string, unknown> });
        } catch (error) {
          reject(error);
        }
      },
    } as unknown as ServerResponse;
    handleSlidesRequest(runtime, req, res);
  });
}

async function openSession(t: TestContext) {
  const test = makeBoundSession(2);
  const { workspaceRoot, presentation, root, sessionId, binding } = test;
  t.after(() => fs.rmSync(workspaceRoot, { recursive: true, force: true }));
  await presentation.open({
    projectRoot: root,
    sessionId,
    brief: "Poll Snapshot Deck",
    editorBaseUrl: "http://127.0.0.1:55200",
    provider: binding.provider,
    design: binding.design,
  });
  return test;
}

describe("GET /slides/state/:sessionId shared snapshot regression", () => {
  it("loads project at most once, inspects ledger at most once, and writes zero ledger files per poll", async () => {
    const { workspaceRoot, root, sessionId, store, presentation, runtime, binding } = makeBoundSession(6);
    try {
      await presentation.open({
        projectRoot: root,
        sessionId,
        brief: "Poll Snapshot Deck",
        editorBaseUrl: "http://127.0.0.1:55200",
        design: { kind: "self-directed" },
        provider: { providerId: "minimax-cn", modelId: "MiniMax-M3" },
      });

      let manifestReads = 0;
      let ledgerReads = 0;
      const pageReads = new Map<string, number>();
      let ledgerLockOpens = 0;
      let ledgerWrites = 0;
      let presentationInspectCalls = 0;

      const origInspect = presentation.inspect.bind(presentation);
      let observedSnapshots = 0;
      presentation.inspect = (runId, observation) => {
        presentationInspectCalls += 1;
        if (observation) observedSnapshots += 1;
        return origInspect(runId, observation);
      };

      const origReadFileSync = fs.readFileSync;
      const origOpenSync = fs.openSync;
      const origWriteFileSync = fs.writeFileSync;
      const origRenameSync = fs.renameSync;

      fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
        const target = String(args[0]);
        if (target.endsWith("run-ledger.v1.json")) ledgerReads += 1;
        if (target.endsWith("deck.pptd")) manifestReads += 1;
        if (target.endsWith(".page")) {
          const base = path.basename(target);
          pageReads.set(base, (pageReads.get(base) ?? 0) + 1);
        }
        return origReadFileSync(...args);
      }) as typeof fs.readFileSync;

      fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
        if (String(args[0]).includes("run-ledger.lock")) ledgerLockOpens += 1;
        return origOpenSync(...args);
      }) as typeof fs.openSync;

      fs.writeFileSync = ((...args: Parameters<typeof fs.writeFileSync>) => {
        if (String(args[0]).includes("run-ledger.v1.json")) ledgerWrites += 1;
        return origWriteFileSync(...args);
      }) as typeof fs.writeFileSync;

      fs.renameSync = ((...args: Parameters<typeof fs.renameSync>) => {
        if (String(args[1]).includes("run-ledger.v1.json")) ledgerWrites += 1;
        return origRenameSync(...args);
      }) as typeof fs.renameSync;

      let response: { status: number; body: Record<string, unknown> };
      try {
        response = await pollState(runtime, sessionId);
      } finally {
        fs.readFileSync = origReadFileSync;
        fs.openSync = origOpenSync;
        fs.writeFileSync = origWriteFileSync;
        fs.renameSync = origRenameSync;
      }

      assert.equal(response.status, 200);
      assert.equal(ledgerReads, 1, "hydrate, inspection and delivery must share one ledger");
      assert.equal(manifestReads, 1, `expected at most 1 loadProject (deck.pptd read), got ${manifestReads}`);
      assert.equal(pageReads.size, 6, "expected each of the 6 pages to be read once");
      for (const [file, count] of pageReads.entries()) {
        assert.equal(count, 1, `expected ${file} to be read once, got ${count}`);
      }
      assert.equal(presentationInspectCalls, 1);
      assert.equal(observedSnapshots, 1, "presentation.inspect must receive the shared observation snapshot");
      assert.equal(ledgerLockOpens, 0, "state poll must not acquire run-ledger.lock when policy matches");
      assert.equal(ledgerWrites, 0, "state poll must perform zero writes to run-ledger.v1.json");

      // Verify exact parity with standalone calls
      const standaloneSnap = store.inspect(sessionId);
      const standaloneInspection = await origInspect(sessionId);
      const standaloneExecution = inspectProjectExecution({
        root,
        agentBusy: false,
        retryScheduled: false,
        capability: inspectProjectCapabilities(root),
        verifiedDelivery: readVerifiedDelivery(root),
        currentAttemptId: null,
        binding: { provider: binding.provider, design: binding.design },
      });
      assert.deepEqual(response.body.project, JSON.parse(JSON.stringify(standaloneSnap.project)));
      assert.deepEqual(response.body.phase, JSON.parse(JSON.stringify(standaloneSnap.phase)));
      assert.deepEqual(response.body.inspection, JSON.parse(JSON.stringify(standaloneInspection)));
      assert.deepEqual(response.body.execution, JSON.parse(JSON.stringify(standaloneExecution)));
    } finally {
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });

  it("shares a fresh session epoch and disk contents across each poll", async (t) => {
    const { root, sessionId, runtime, presentation, store } = await openSession(t);
    const ledgerPath = path.join(root, "_agent/run-ledger.v1.json");
    const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    ledger.sourcePack.requirements = [
      { sourceId: "guide", fileSha256: "guide-hash", chunkIndexes: [0], reason: "skill" },
    ];
    ledger.facts.push({
      type: "reference.chunk-returned",
      sourceId: "guide",
      fileSha256: "guide-hash",
      chunkIndex: 0,
      contextEpochId: presentation.epochFor(sessionId),
      chunkSha256: "chunk",
      factId: "read",
      at: ledger.updatedAt,
    });
    fs.writeFileSync(ledgerPath, JSON.stringify(ledger));
    const mtime = fs.statSync(ledgerPath).mtimeMs;
    const before = await pollState(runtime, sessionId);
    assert.equal((before.body.inspection as RunInspection).ledger.referencesComplete, true);
    const old = observeProjectSnapshot(root, { contextEpochId: presentation.epochFor(sessionId) });
    const provider = { providerId: "offline", modelId: "new" };
    assert.equal(persistPresentationRunProvider(root, provider), true);
    store.updateProvider(sessionId, provider);
    const epoch = presentation.epochFor(sessionId);
    assert.notEqual(old.inspection.contextEpochId, epoch);
    const project = loadProject(root);
    project.presentation.title = "Changed on disk";
    saveProject(project);
    const after = await pollState(runtime, sessionId);
    assert.equal(after.status, 200);
    const inspection = after.body.inspection as RunInspection;
    assert.equal(inspection.title, "Changed on disk");
    assert.equal(inspection.ledger.contextEpochId, epoch);
    assert.equal(inspection.ledger.referencesComplete, false);
    for (const execution of [inspection.execution, after.body.execution as ExecutionProjection]) {
      assert.ok(execution?.blockers.some((b) => b.code === "missing_references"));
    }
    assert.equal(fs.statSync(ledgerPath).mtimeMs, mtime);
    assert.equal((await presentation.inspect(sessionId)).ledger.contextEpochId, epoch);
    await assert.rejects(presentation.inspect(sessionId, old), /epoch/);
    assert.throws(
      () => inspectProjectExecution({ root, contextEpochId: epoch, observation: old, capability: old.capability }),
      /epoch/,
    );
  });

  it("refuses snapshots from another project and incompatible ledger overrides", async (t) => {
    const first = await openSession(t);
    const second = await openSession(t);
    const other = observeProjectSnapshot(second.root);
    const { root, sessionId, presentation, store } = first;
    await assert.rejects(presentation.inspect(sessionId, other), /root/);
    assert.throws(() => store.inspect(sessionId, other), /root/);
    assert.throws(() => inspectGenerationActivitySnapshot(root, other), /root/);
    assert.throws(() => currentVisualReviewsMissing(root, 2, process.env, other), /root/);
    const input = { root, observation: other, capability: other.capability };
    assert.throws(() => inspectProjectExecution(input), /root/);
    assert.throws(
      () => inspectProjectExecution({ ...input, root: second.root, ledger: readRunLedger(root) }),
      /ledger/,
    );
  });

  it("verifies an export receipt once per poll and rechecks its artifact on the next one", async (t) => {
    const { root, runtime, presentation, sessionId } = await openSession(t);
    const artifactPath = "_agent/test.pptx";
    const reportPath = "_agent/test-report.json";
    const artifact = "receipt fixture";
    const report = JSON.stringify({ ok: true, bytes: artifact.length, slideCount: 2 });
    const digest = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
    fs.writeFileSync(path.join(root, artifactPath), artifact);
    fs.writeFileSync(path.join(root, reportPath), report);
    recordExportSucceeded(
      root,
      { commandId: "export", contextEpochId: presentation.epochFor(sessionId) },
      {
        commandId: "export",
        producer: "agent-tool",
        slideCount: 2,
        artifactPath,
        artifactBytes: artifact.length,
        artifactSha256: digest(artifact),
        reportPath,
        reportSha256: digest(report),
        materialFingerprint: calculateMaterialFingerprint(root),
      },
    );
    let reads = 0;
    const read = fs.readFileSync;
    fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
      if (args[0] === path.join(root, artifactPath)) reads++;
      return read(...args);
    }) as typeof fs.readFileSync;
    try {
      const first = await pollState(runtime, sessionId);
      assert.equal((first.body.inspection as RunInspection).exported, true);
      assert.equal(reads, 1);
      fs.writeFileSync(path.join(root, artifactPath), "changed");
      const second = await pollState(runtime, sessionId);
      assert.equal((second.body.inspection as RunInspection).exported, false);
      assert.equal(reads, 2);
    } finally {
      fs.readFileSync = read;
    }
  });

  it("rejects mismatched bindings without writing to the other project", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    const other = await openSession(t);
    const bindingPath = path.join(root, "_agent/presentation-run.v1.json");
    const otherPath = path.join(other.root, "_agent/presentation-run.v1.json");
    const original = fs.readFileSync(otherPath, "utf8");
    const binding = JSON.parse(fs.readFileSync(bindingPath, "utf8"));
    fs.writeFileSync(bindingPath, JSON.stringify({ ...binding, projectRoot: other.root }));
    const response = await pollState(runtime, sessionId);
    assert.equal(response.status, 409);
    assert.equal(fs.readFileSync(otherPath, "utf8"), original);
  });

  it("quarantines a corrupt ledger exactly once, without reviving stale inspection data", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    const dir = path.join(root, "_agent");
    const file = path.join(dir, "run-ledger.v1.json");
    fs.writeFileSync(file, "{bad");
    for (let i = 0; i < 2; i++) {
      const response = await pollState(runtime, sessionId);
      assert.equal(response.status, 200);
      assert.equal((response.body.inspection as RunInspection).ledger.initialized, false);
      assert.deepEqual(response.body.phase, { kind: "awaiting-project" });
    }
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith("run-ledger.v1.json.corrupt-")).length, 1);
  });

  it("rejects conflicting execution policy without changing the ledger", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    const file = path.join(root, "_agent/run-ledger.v1.json");
    const ledger = JSON.parse(fs.readFileSync(file, "utf8"));
    ledger.sourcePack.executionPolicy.structuralReviewRequired = false;
    const data = JSON.stringify(ledger);
    fs.writeFileSync(file, data);
    const response = await pollState(runtime, sessionId);
    assert.equal(response.status, 409);
    assert.match(String(response.body.error), /execution policy changed/);
    assert.equal(fs.readFileSync(file, "utf8"), data);
  });

  it("does not recreate missing roots or bypass a denied ACL", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    fs.rmSync(root, { recursive: true, force: true });
    const response = await pollState(runtime, sessionId);
    assert.equal(response.status, 403);
    assert.equal(observeProjectSnapshot(root).identity.kind, "unreadable");
    assert.equal(fs.existsSync(root), false);
  });

  it("does not use a cached binding after its file disappears", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    fs.unlinkSync(path.join(root, "_agent/presentation-run.v1.json"));
    const response = await pollState(runtime, sessionId);
    assert.equal(response.status, 200);
    assert.equal(response.body.inspection, undefined);
    assert.equal((response.body.project as { pageCount: number }).pageCount, 2);
  });

  it("can read a read-only deck and recover a stale lock", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    const lock = path.join(root, ".pptd-write.lock");
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify({ pid: -1 }));
    assert.equal((await pollState(runtime, sessionId)).status, 200);
    assert.equal(fs.existsSync(lock), false);
    fs.chmodSync(root, 0o555);
    try {
      const response = await pollState(runtime, sessionId);
      assert.equal(response.status, 200);
      assert.equal((response.body.inspection as RunInspection).pageCount, 2);
    } finally {
      fs.chmodSync(root, 0o755);
    }
  });

  it("yields to a live writer and returns a retryable failure rather than reading a partial save", async (t) => {
    const { root, runtime, sessionId } = await openSession(t);
    const lock = path.join(root, ".pptd-write.lock");
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify({ pid: process.pid }));
    const response = await pollState(runtime, sessionId);
    assert.equal(response.status, 503);
    assert.equal(response.body.inspection, undefined);
    assert.ok(fs.existsSync(lock));
    const release = setTimeout(() => fs.rmSync(lock, { recursive: true }), 10);
    try {
      assert.equal((await pollState(runtime, sessionId)).status, 200);
      assert.equal(fs.existsSync(lock), false);
    } finally {
      clearTimeout(release);
    }
  });

  it("handles unreadable deck manifest gracefully without failing the state poll", async () => {
    const { workspaceRoot, root, sessionId, presentation, runtime } = makeBoundSession(2);
    try {
      await presentation.open({
        projectRoot: root,
        sessionId,
        brief: "Broken Deck",
        editorBaseUrl: "http://127.0.0.1:55200",
        design: { kind: "self-directed" },
        provider: { providerId: "minimax-cn", modelId: "MiniMax-M3" },
      });
      fs.writeFileSync(path.join(root, "deck.pptd"), "title: [\nbroken", "utf8");
      const response = await pollState(runtime, sessionId);
      assert.equal(response.status, 200);
      assert.equal((response.body.project as { pageCount: number }).pageCount, 0);
      const inspection = response.body.inspection as { pageCount: number; composeBlockers: string[] };
      assert.equal(inspection.pageCount, 0);
      assert.ok(inspection.composeBlockers.some((b) => b.startsWith("project unreadable:")));
    } finally {
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });
});
