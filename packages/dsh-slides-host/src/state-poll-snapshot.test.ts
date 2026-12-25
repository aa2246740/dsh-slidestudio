import assert from "node:assert/strict";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createEmptyProject, saveProject } from "@open-slidestudio/pptd-v2";
import {
  createPresentationRun,
  ensureRunLedger,
  inspectProjectCapabilities,
  inspectProjectExecution,
  pageRevisionSha256,
  readVerifiedDelivery,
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
    recordPageRevision(root, ctx, pageId, pageRevisionSha256(loaded.page, pageId));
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
