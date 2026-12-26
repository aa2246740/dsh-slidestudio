import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createEmptyProject, loadProject, saveProject } from "@open-slidestudio/pptd-v2";
import { inspectPageEvidence, rasterChrome, reviewCoversRaster } from "./page-evidence.js";
import { indexLedgerFacts } from "./ledger-fact-index.js";
import { persistPageKey } from "./page-identity.js";
import type { CanonicalPlanPage } from "./page-plan.js";
import {
  ensureRunLedger,
  ensureRunLedgerExecutionPolicy,
  inspectRunLedger,
  mutateLedger,
  RENDERED_LAYOUT_GATE_VERSION,
  readRunLedger,
  recordPageRevision,
  recordTodo,
  RUN_LEDGER_REL,
  STRUCTURAL_REVIEW_GATE_VERSION,
  type ImageEmittedFact,
  type PageEvidenceStatus,
  type PageRevisionFact,
  type RasterFact,
  type RunLedgerV1,
  type TodoFact,
  type VisualReviewFact,
} from "./run-ledger.js";
import { loadProjectSnapshot } from "./project-snapshot.js";

function makeTempProject(pageCount = 2) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "run-ledger-snapshot-"));
  const project = createEmptyProject(root, { title: "Snapshot Test Deck" });
  project.presentation.pages = [];
  project.pages = [];
  const plan: CanonicalPlanPage[] = [];
  for (let i = 1; i <= pageCount; i += 1) {
    const pageId = i === 1 ? "cover" : `slide-${i}`;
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
            text: `Slide ${i} Title`,
            fontSize: 32,
          },
          {
            elementId: `body-${i}`,
            elementType: "text",
            bounds: [60, 140, 840, 320],
            text: `Readable body ${i}`,
            fontSize: 18,
          },
        ],
      },
    });
    plan.push({
      pageId,
      title: `Slide ${i}`,
      layoutFamily: i === 1 ? "cover" : "two-column",
      exhibits: ["none"] as const,
    });
  }
  saveProject(project);
  return { root, project, plan };
}

function makeRasterFact(p: PageRevisionFact, factId: string, rasterSha256: string, chromeSha256?: string): RasterFact {
  return {
    type: "page.raster-committed",
    factId,
    at: "2026-01-01T00:00:01.000Z",
    pageId: p.pageId,
    revision: p.revision,
    pageSha256: p.pageSha256,
    rasterSha256,
    src: `_agent/rasters/${p.pageId}.png`,
    width: 1280,
    height: 720,
    layoutGateVersion: RENDERED_LAYOUT_GATE_VERSION,
    layoutStatus: "pass",
    layoutIssues: [],
    ...(chromeSha256 ? { chromeSha256 } : {}),
  };
}

function makeEmitFact(
  p: PageRevisionFact,
  factId: string,
  rasterSha256: string,
  deliveryToken: string,
): ImageEmittedFact {
  return {
    type: "page.image-content-emitted",
    factId,
    at: "2026-01-01T00:00:02.000Z",
    contextEpochId: "epoch-1",
    commandId: "cmd-1",
    pageId: p.pageId,
    revision: p.revision,
    pageSha256: p.pageSha256,
    rasterSha256,
    deliveryToken,
  };
}

function makeReviewFact(
  p: PageRevisionFact,
  factId: string,
  rasterSha256: string,
  deliveryToken: string,
  verdict: "pass" | "revise",
  issues: readonly string[] = [],
): VisualReviewFact {
  return {
    type: "page.visual-review-recorded",
    factId,
    at: "2026-01-01T00:00:03.000Z",
    contextEpochId: "epoch-1",
    pageId: p.pageId,
    revision: p.revision,
    pageSha256: p.pageSha256,
    rasterSha256,
    deliveryToken,
    verdict,
    issues,
  };
}

/** Reference unindexed implementation of inspectPageEvidence for parity verification. */
function referenceInspectPageEvidence(
  ledger: RunLedgerV1,
  currentPages: Iterable<PageRevisionFact>,
  layoutGateVersion: string,
  chromes: ReadonlyMap<string, string>,
): PageEvidenceStatus[] {
  const exhibitKey = (todo: TodoFact | undefined, pageId: string): string => {
    const item = todo?.pagePlan?.find((page) => persistPageKey(page.pageId) === pageId);
    if (!item?.exhibits) return `legacy:${todo?.todoSha256 ?? "unplanned"}`;
    return JSON.stringify([...new Set(item.exhibits.length ? item.exhibits : ["none"])].sort());
  };
  const effectiveReview = (page: PageRevisionFact): VisualReviewFact | undefined => {
    let todo: TodoFact | undefined;
    let review: VisualReviewFact | undefined;
    for (const fact of ledger.facts) {
      if (fact.type === "todo.committed") {
        if (exhibitKey(todo, page.pageId) !== exhibitKey(fact, page.pageId)) review = undefined;
        todo = fact;
      } else if (
        fact.type === "page.visual-review-recorded" &&
        fact.pageId === page.pageId &&
        fact.revision === page.revision &&
        fact.pageSha256 === page.pageSha256
      ) {
        review = fact;
      }
    }
    return review;
  };
  const pages: PageEvidenceStatus[] = [];
  for (const page of currentPages) {
    const latest = [...ledger.facts]
      .reverse()
      .find(
        (fact): fact is RasterFact =>
          fact.type === "page.raster-committed" &&
          fact.pageId === page.pageId &&
          fact.revision === page.revision &&
          fact.pageSha256 === page.pageSha256 &&
          fact.layoutGateVersion === layoutGateVersion,
      );
    const shownChrome = chromes.get(page.pageId);
    const chromeStale = latest !== undefined && shownChrome !== undefined && rasterChrome(latest) !== shownChrome;
    const raster = chromeStale ? undefined : latest;
    const emitted = raster
      ? [...ledger.facts]
          .reverse()
          .find(
            (fact): fact is ImageEmittedFact =>
              fact.type === "page.image-content-emitted" &&
              fact.pageId === page.pageId &&
              fact.revision === page.revision &&
              fact.pageSha256 === page.pageSha256 &&
              fact.rasterSha256 === raster.rasterSha256,
          )
      : undefined;
    const review = effectiveReview(page);
    const covered = Boolean(emitted && review && raster && reviewCoversRaster(ledger, review, raster));
    const visualReview = review?.verdict === "revise" ? "revise" : covered && review ? review.verdict : "missing";
    pages.push({
      pageId: page.pageId,
      revision: page.revision,
      pageSha256: page.pageSha256,
      raster: Boolean(raster),
      imageEmitted: Boolean(emitted),
      visualReview,
      layout: raster?.layoutStatus ?? "missing",
      chromeStale,
    });
  }
  return pages.sort((a, b) => a.pageId.localeCompare(b.pageId));
}

describe("run-ledger write-on-change and snapshot indexing", () => {
  it("ensureRunLedgerExecutionPolicy skips lock and write when policy already matches and throws on mismatch", () => {
    const { root } = makeTempProject(1);
    try {
      const policy = { currentRenderedLayoutRequired: true, structuralReviewRequired: true };
      ensureRunLedger(root, { manifestSha256: "m1", requirementsId: "r1", requirements: [], executionPolicy: policy });

      let lockOpens = 0;
      let ledgerWrites = 0;
      const origOpenSync = fs.openSync;
      const origRenameSync = fs.renameSync;
      const origWriteFileSync = fs.writeFileSync;
      fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
        if (String(args[0]).includes("run-ledger.lock")) lockOpens += 1;
        return origOpenSync(...args);
      }) as typeof fs.openSync;
      fs.renameSync = ((...args: Parameters<typeof fs.renameSync>) => {
        if (String(args[1]).includes("run-ledger.v1.json")) ledgerWrites += 1;
        return origRenameSync(...args);
      }) as typeof fs.renameSync;
      fs.writeFileSync = ((...args: Parameters<typeof fs.writeFileSync>) => {
        if (String(args[0]).includes("run-ledger.v1.json")) ledgerWrites += 1;
        return origWriteFileSync(...args);
      }) as typeof fs.writeFileSync;

      try {
        const result = ensureRunLedgerExecutionPolicy(root, policy);
        assert.ok(result);
        assert.equal(lockOpens, 0, "matching executionPolicy must not acquire run-ledger.lock");
        assert.equal(ledgerWrites, 0, "matching executionPolicy must not rewrite run-ledger.v1.json");
        assert.throws(
          () =>
            ensureRunLedgerExecutionPolicy(root, {
              currentRenderedLayoutRequired: false,
              structuralReviewRequired: true,
            }),
          /run ledger execution policy changed for an active run/,
        );
        assert.equal(lockOpens, 0, "mismatched executionPolicy must throw before acquiring run-ledger.lock");
      } finally {
        fs.openSync = origOpenSync;
        fs.renameSync = origRenameSync;
        fs.writeFileSync = origWriteFileSync;
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("mutateLedger skips writeLedger when apply returns the exact current object reference", () => {
    const { root } = makeTempProject(1);
    try {
      ensureRunLedger(root, { manifestSha256: "m1", requirementsId: "r1", requirements: [] });
      let ledgerRenames = 0;
      const origRenameSync = fs.renameSync;
      fs.renameSync = ((...args: Parameters<typeof fs.renameSync>) => {
        if (String(args[1]).includes("run-ledger.v1.json")) ledgerRenames += 1;
        return origRenameSync(...args);
      }) as typeof fs.renameSync;
      try {
        assert.ok(mutateLedger(root, (current) => current));
        assert.equal(ledgerRenames, 0, "mutateLedger must not rewrite when apply returns current");
        mutateLedger(root, (current) => ({ ...current, updatedAt: "2026-01-01T00:00:00.000Z" }));
        assert.equal(ledgerRenames, 1, "mutateLedger must write when apply returns a new object");
      } finally {
        fs.renameSync = origRenameSync;
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("indexed inspectPageEvidence matches unindexed reference across passing, revising, stale-chrome, and replanned cases", () => {
    const { root, project, plan } = makeTempProject(4);
    try {
      ensureRunLedger(root, {
        manifestSha256: "m1",
        requirementsId: "r1",
        requirements: [],
        executionPolicy: { currentRenderedLayoutRequired: true, structuralReviewRequired: true },
      });
      const ctx = { commandId: "cmd-1", contextEpochId: "epoch-1" };
      recordTodo(root, ctx, plan);
      const revFacts: PageRevisionFact[] = project.pages.map((loaded) => {
        const pageId = path.basename(loaded.path, ".page");
        return recordPageRevision(root, ctx, pageId, loaded.page);
      });

      const [p1, p2, p3, p4] = revFacts as [PageRevisionFact, PageRevisionFact, PageRevisionFact, PageRevisionFact];
      const ledger = mutateLedger(root, (cur) => ({
        ...cur,
        facts: [
          ...cur.facts,
          // p1: passing with chrome-only re-render (reviewCoversRaster via chrome change)
          makeRasterFact(p1, "r-p1-1", "raster-p1-v1", "chrome-a"),
          makeEmitFact(p1, "e-p1-1", "raster-p1-v1", "tok-p1-1"),
          makeReviewFact(p1, "v-p1-1", "raster-p1-v1", "tok-p1-1", "pass"),
          makeRasterFact(p1, "r-p1-2", "raster-p1-v2", "chrome-b"),
          makeEmitFact(p1, "e-p1-2", "raster-p1-v2", "tok-p1-2"),
          // p2: pass then revise (latest verdict wins -> revise)
          makeRasterFact(p2, "r-p2", "raster-p2"),
          makeEmitFact(p2, "e-p2", "raster-p2", "tok-p2"),
          makeReviewFact(p2, "v-p2-pass", "raster-p2", "tok-p2", "pass"),
          makeReviewFact(p2, "v-p2-revise", "raster-p2", "tok-p2", "revise", ["heading overlap"]),
          // p3: stale chrome
          makeRasterFact(p3, "r-p3", "raster-p3", "chrome-old"),
          // p4: pass before replan changes exhibits (effectiveReview invalidated -> missing)
          makeRasterFact(p4, "r-p4", "raster-p4"),
          makeEmitFact(p4, "e-p4", "raster-p4", "tok-p4"),
          makeReviewFact(p4, "v-p4", "raster-p4", "tok-p4", "pass"),
          {
            type: "todo.committed",
            factId: "todo-replan",
            at: "2026-01-01T00:00:14.000Z",
            contextEpochId: "epoch-1",
            todoSha256: "todo-replan-sha",
            itemCount: 4,
            pageIds: plan.map((p) => p.pageId),
            pagePlan: plan.map((p) => (p.pageId === p4.pageId ? { ...p, exhibits: ["chart:bar"] as const } : p)),
          },
          {
            type: "deck.structural-review-recorded",
            factId: "sr-1",
            at: "2026-01-01T00:00:15.000Z",
            reviewGateVersion: STRUCTURAL_REVIEW_GATE_VERSION,
            pageRevisions: Object.fromEntries(revFacts.map((f) => [f.pageId, f.pageSha256])),
            ok: true,
            issues: [],
          },
        ],
      }));

      const chromes = new Map<string, string>([
        [p1.pageId, "chrome-b"],
        [p2.pageId, "none"],
        [p3.pageId, "chrome-new"],
        [p4.pageId, "none"],
      ]);

      const expected = referenceInspectPageEvidence(ledger, revFacts, RENDERED_LAYOUT_GATE_VERSION, chromes);
      const actual = inspectPageEvidence(
        ledger,
        revFacts,
        RENDERED_LAYOUT_GATE_VERSION,
        chromes,
        indexLedgerFacts(ledger),
      );
      assert.equal(JSON.stringify(actual), JSON.stringify(expected));
      assert.equal(actual.find((p) => p.pageId === p1.pageId)?.visualReview, "pass");
      assert.equal(actual.find((p) => p.pageId === p2.pageId)?.visualReview, "revise");
      assert.equal(actual.find((p) => p.pageId === p3.pageId)?.chromeStale, true);
      assert.equal(actual.find((p) => p.pageId === p4.pageId)?.visualReview, "missing");

      const standalone = inspectRunLedger(root);
      assert.equal(standalone.structuralReview, "pass");
      assert.equal(standalone.pages.find((p) => p.pageId === p2.pageId)?.visualReview, "revise");
      const preloaded = inspectRunLedger(root, undefined, process.env, ledger, { project: loadProject(root) });
      assert.equal(JSON.stringify(preloaded), JSON.stringify(standalone));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("preserves strict reference and revision types and legacy plans during indexing", () => {
    const { root, project } = makeTempProject(1);
    try {
      const ledger = ensureRunLedger(root, {
        manifestSha256: "m1",
        requirementsId: "r1",
        requirements: [{ sourceId: "guide", fileSha256: "file", chunkIndexes: [0], reason: "skill" }],
      });
      const ctx = { commandId: "cmd", contextEpochId: "epoch" };
      const page = recordPageRevision(root, ctx, "cover", project.pages[0]!.page);
      const reference = {
        type: "reference.chunk-returned",
        factId: "f",
        at: ledger.createdAt,
        contextEpochId: "epoch",
        sourceId: "guide",
        fileSha256: "file",
        chunkIndex: 0,
        chunkSha256: "hash",
      };
      const raster = makeRasterFact(page, "render", "r1");
      const inspect = (...facts: unknown[]) => {
        fs.writeFileSync(path.join(root, RUN_LEDGER_REL), JSON.stringify({ ...ledger, facts }));
        return inspectRunLedger(root, "epoch");
      };
      assert.equal(inspect({ ...reference, chunkIndex: "0" }).referencesComplete, false);
      assert.equal(inspect({ ...reference, contextEpochId: "earlier" }).referencesComplete, false);
      assert.equal(inspect({ ...reference, type: "reference.chunk-prepared" }).referencesComplete, false);
      assert.equal(inspect({ ...reference, type: "reference.epoch-carried" }).referencesComplete, true);
      assert.equal(
        inspect(reference, { ...reference, contextEpochId: "later", chunkSha256: "other" }).referencesComplete,
        true,
      );
      assert.equal(inspect(page, { ...raster, revision: "1" }).pages[0]?.raster, false);
      assert.equal(inspect(page, raster, { ...raster, layoutStatus: "fail" }).pages[0]?.layout, "fail");
      const incomplete = { type: "todo.committed", pagePlan: [{ title: "legacy" }], itemCount: 1 };
      assert.equal(inspect(incomplete).composeReady, false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("distinguishes missing, renamed and broken manifests without crediting a deleted page", () => {
    const { root, project, plan } = makeTempProject(2);
    try {
      ensureRunLedger(root, { manifestSha256: "m", requirementsId: "r", requirements: [] });
      const ctx = { commandId: "cmd", contextEpochId: "epoch" };
      recordTodo(root, ctx, plan);
      for (const loaded of project.pages)
        recordPageRevision(root, ctx, path.basename(loaded.path, ".page"), loaded.page);
      const file = path.join(root, "deck.pptd");
      const renamed = path.join(root, "custom.pptd");
      fs.renameSync(file, renamed);
      assert.equal(loadProjectSnapshot(root).kind, "loaded");
      fs.renameSync(renamed, file);
      project.pages.pop();
      saveProject(project);
      const loaded = inspectRunLedger(root);
      assert.deepEqual(
        loaded.pages.map((page) => page.pageId),
        ["cover"],
      );
      assert.ok(loaded.composeBlockers.includes("todo missing pages: slide-2"));
      fs.unlinkSync(file);
      const missing = inspectRunLedger(root);
      assert.equal(missing.pages.length, 2);
      assert.ok(missing.composeBlockers.includes("todo missing pages: cover,slide-2"));
      assert.ok(!missing.composeBlockers.some((b) => b.startsWith("project unreadable:")));
      fs.writeFileSync(file, "[bad");
      const broken = inspectRunLedger(root);
      assert.equal(broken.pages.length, 2);
      assert.ok(broken.composeBlockers.includes("页面计划覆盖检查失败：无法读取磁盘文稿。"));
      assert.ok(broken.composeBlockers.some((b) => b.startsWith("project unreadable:")));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("preserves corrupt-ledger quarantine and unreadable-project blockers with snapshot", () => {
    const { root } = makeTempProject(1);
    try {
      ensureRunLedger(root, { manifestSha256: "m1", requirementsId: "r1", requirements: [] });
      fs.writeFileSync(path.join(root, "deck.pptd"), "title: [\nbroken yaml", "utf8");
      const standaloneUnreadable = inspectRunLedger(root);
      const snapshotUnreadable = inspectRunLedger(root, undefined, process.env, readRunLedger(root), {
        projectSnapshot: loadProjectSnapshot(root),
      });
      assert.equal(JSON.stringify(snapshotUnreadable), JSON.stringify(standaloneUnreadable));
      assert.ok(standaloneUnreadable.composeBlockers.some((b) => b.startsWith("project unreadable:")));

      const ledgerPath = path.join(root, RUN_LEDGER_REL);
      fs.writeFileSync(ledgerPath, "{corrupt json", "utf8");
      const inspected = inspectRunLedger(root);
      assert.equal(inspected.initialized, false);
      assert.equal(fs.existsSync(ledgerPath), false);
      const quarantined = fs
        .readdirSync(path.join(root, "_agent"))
        .filter((name) => name.startsWith("run-ledger.v1.json.corrupt-"));
      assert.equal(quarantined.length, 1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
