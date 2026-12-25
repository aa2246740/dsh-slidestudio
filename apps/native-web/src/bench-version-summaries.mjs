#!/usr/bin/env node
/**
 * Repeatable before-and-after benchmark for GET /api/versions on a 20-slide
 * deck with 20 saved snapshots.
 *
 * Usage:
 *   node apps/native-web/src/bench-version-summaries.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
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

const SLIDE_COUNT = 20;
const SNAPSHOT_COUNT = 20;
const WARM_ITERATIONS = 10;

/**
 * Build a realistic 20-slide fixture with multiple elements per slide and
 * 20 distinct saved snapshots.
 * @param {string} root
 */
function createBenchmarkFixture(root) {
  const project = createEmptyProject(root, { title: "Benchmark 20x20 Deck" });
  for (let i = 0; i < SLIDE_COUNT; i++) {
    const page = titleOnlyCoverPage(`Slide ${i + 1} — Q4 Business Review`);
    for (let j = 0; j < 6; j++) {
      page.elements.push({
        elementId: `card-${i}-${j}`,
        elementType: "text",
        bounds: [60 + (j % 3) * 290, 140 + Math.floor(j / 3) * 160, 260, 120],
        content: {
          text: `Metric ${j + 1} on slide ${i + 1}: YoY growth +${(i + j + 1) * 3}% across core segments.`,
          style: "$body",
        },
      });
    }
    listComposedPage(project, `pages/${String(i + 1).padStart(2, "0")}_slide.page`, page);
  }
  saveProject(project);

  for (let v = 1; v <= SNAPSHOT_COUNT; v++) {
    const coverTitle = /** @type {{ content: { text: string } }} */ (project.pages[0].page.elements[0]);
    coverTitle.content.text = `Benchmark Deck — Snapshot V${v}`;
    saveProject(project);
    snapshotVersion(root, { label: `V${v}`, note: `bench:v${v}` });
  }
}

/**
 * Baseline implementation matching the previous GET /api/versions behavior:
 * opens every snapshot without maxPages, calls renderAllPages, and hashes
 * every snapshot directory from disk.
 * @param {string} projectRoot
 */
function runBaseline(projectRoot) {
  let parsedPages = 0;
  let snapshotHashes = 0;
  const started = performance.now();
  const liveRevision = projectDiskRevision(projectRoot);
  const versionList = listVersions(projectRoot);
  const versions = versionList.map((v) => {
    const vRoot = versionDir(projectRoot, v.id);
    const preview = openSession(vRoot, { allowedControlIds: [] });
    parsedPages += preview.project.pages.length;
    snapshotHashes += 1;
    return {
      ...v,
      thumbs: renderAllPages(preview),
      revision: projectDiskRevision(vRoot),
    };
  });
  const latest = versions.at(-1);
  const currentVersionId = latest?.revision === liveRevision ? latest.id : undefined;
  const payload = JSON.stringify({ versions, currentVersionId });
  const elapsedMs = performance.now() - started;
  return {
    elapsedMs: Number(elapsedMs.toFixed(2)),
    payloadBytes: Buffer.byteLength(payload, "utf8"),
    serializedSlides: versions.reduce((sum, v) => sum + (v.thumbs?.length ?? 0), 0),
    parsedPages,
    snapshotHashes,
    currentVersionId,
  };
}

/**
 * Post-fix implementation using cover-only loading, bounded cover cache, and
 * persisted manifest revisions.
 * @param {string} projectRoot
 * @param {ReturnType<typeof createVersionCoverCache>} coverCache
 */
function runOptimized(projectRoot, coverCache) {
  let parsedPages = 0;
  let snapshotHashes = 0;
  const native = {
    store: { listVersions, versionDir },
    canvas: {
      /** @param {string} source @param {{ allowedControlIds?: string[], maxPages?: number }} [opts] */
      openSession(source, opts) {
        const session = openSession(source, opts);
        parsedPages += session.project.pages.length;
        return session;
      },
      renderCoverPage,
    },
  };
  const started = performance.now();
  const liveRevision = projectDiskRevision(projectRoot);
  const result = buildVersionSummaries({
    native,
    projectRoot,
    liveRevision,
    coverCache,
    computeDiskRevision(root) {
      snapshotHashes += 1;
      return projectDiskRevision(root);
    },
  });
  const payload = JSON.stringify(result);
  const elapsedMs = performance.now() - started;
  return {
    elapsedMs: Number(elapsedMs.toFixed(2)),
    payloadBytes: Buffer.byteLength(payload, "utf8"),
    serializedSlides: result.versions.reduce((sum, v) => sum + (Array.isArray(v.thumbs) ? v.thumbs.length : 0), 0),
    parsedPages,
    snapshotHashes,
    currentVersionId: result.currentVersionId,
  };
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bench-version-summaries-"));
try {
  createBenchmarkFixture(tmpDir);
  const baseline = runBaseline(tmpDir);
  const cache = createVersionCoverCache();
  const postFixCold = runOptimized(tmpDir, cache);
  const warmRuns = [];
  for (let i = 0; i < WARM_ITERATIONS; i++) {
    warmRuns.push(runOptimized(tmpDir, cache));
  }
  const warmAvgMs = Number((warmRuns.reduce((sum, r) => sum + r.elapsedMs, 0) / warmRuns.length).toFixed(2));
  const postFixWarm = { ...warmRuns[0], elapsedMs: warmAvgMs, iterations: WARM_ITERATIONS };

  const summary = {
    fixture: { slides: SLIDE_COUNT, snapshots: SNAPSHOT_COUNT },
    baseline,
    postFixCold,
    postFixWarm,
    improvements: {
      payloadReductionFactor: Number((baseline.payloadBytes / postFixCold.payloadBytes).toFixed(1)),
      coldSpeedupFactor: Number((baseline.elapsedMs / Math.max(0.01, postFixCold.elapsedMs)).toFixed(1)),
      warmSpeedupFactor: Number((baseline.elapsedMs / Math.max(0.01, postFixWarm.elapsedMs)).toFixed(1)),
    },
  };
  console.log(JSON.stringify(summary, null, 2));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
