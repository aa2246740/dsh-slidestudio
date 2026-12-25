#!/usr/bin/env node
/**
 * Repeatable benchmark for POST /api/command persistence across deck sizes
 * (5, 15, 30, 60 slides). Measures median (p50) and p95 request latency,
 * fs.fsyncSync calls/command, and fs.readFileSync calls/command.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DECK_SIZES = [5, 15, 30, 60];
const ITERATIONS = 50;

let counting = false;
let fsyncCount = 0;
let deckReadFileCount = 0;
let unchangedReadFileCount = 0;
let activeEditedFile = "";

const origFsyncSync = fs.fsyncSync;
const origReadFileSync = fs.readFileSync;

fs.fsyncSync = function countedFsyncSync(...args) {
  if (counting) fsyncCount += 1;
  return origFsyncSync.apply(this, args);
};

fs.readFileSync = function countedReadFileSync(filePath, ...args) {
  if (counting) {
    const resolved = typeof filePath === "string" ? path.resolve(filePath) : "";
    if (resolved && (resolved.endsWith(".page") || resolved.endsWith(".pptd"))) {
      deckReadFileCount += 1;
      if (resolved !== activeEditedFile) {
        unchangedReadFileCount += 1;
      }
    }
  }
  return origReadFileSync.apply(this, [filePath, ...args]);
};

const { server } = await import(pathToFileURL(path.join(REPO_ROOT, "apps", "native-web", "src", "server.mjs")).href);

function createSyntheticDeck(root, slideCount) {
  fs.mkdirSync(path.join(root, "pages"), { recursive: true });
  const pages = [];
  for (let i = 1; i <= slideCount; i += 1) {
    const rel = `pages/${String(i).padStart(2, "0")}_slide.page`;
    pages.push(rel);
    const page = {
      pageType: i === 1 ? "cover" : "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: `title-${i}`,
          elementType: "text",
          bounds: [80, 60, 800, 64],
          content: { text: `Slide ${i} Title`, fontSize: 32 },
        },
        {
          elementId: `body-${i}`,
          elementType: "text",
          bounds: [80, 150, 800, 260],
          content: { text: `Body content for slide ${i} with sample text.`, fontSize: 18 },
        },
        {
          elementId: `card-${i}`,
          elementType: "shape",
          shapeName: "roundRect",
          bounds: [80, 420, 240, 80],
          fill: { type: "solid", color: "#EEF2FF" },
        },
      ],
    };
    fs.writeFileSync(path.join(root, rel), `${JSON.stringify(page)}\n`, "utf8");
  }
  const manifest = {
    version: "v2",
    title: `Synthetic ${slideCount}-slide deck`,
    size: [960, 540],
    pages,
  };
  fs.writeFileSync(path.join(root, "deck.pptd"), `${JSON.stringify(manifest)}\n`, "utf8");
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status !== 200) {
    throw new Error(`HTTP ${res.status} on ${url}: ${JSON.stringify(data)}`);
  }
  return data;
}

const tempRoots = [];
try {
  if (!server.listening) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  }
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const rows = [];
  for (const slideCount of DECK_SIZES) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `bench-persist-${slideCount}-`));
    tempRoots.push(root);
    createSyntheticDeck(root, slideCount);
    const cmdUrl = `${base}/api/command?project=${encodeURIComponent(root)}`;
    activeEditedFile = path.resolve(root, "pages/01_slide.page");

    await postJson(`${base}/api/open`, { path: root, page: 0 });
    await postJson(cmdUrl, { cmd: "select", elementId: "title-1" });
    // Warm up initial V1 snapshot + YAML canonicalization before measuring steady-state edits.
    await postJson(cmdUrl, { cmd: "setText", text: "Warmup Title" });

    // Wait past the 50ms coarse-clock guard window so all files start warm.
    await new Promise((resolve) => setTimeout(resolve, 65));

    // Measure 1 warm-idle edit (all files older than 50ms).
    fsyncCount = 0;
    deckReadFileCount = 0;
    unchangedReadFileCount = 0;
    counting = true;
    const warmStart = performance.now();
    await postJson(cmdUrl, { cmd: "setBounds", bounds: [82, 62, 800, 64] });
    const warmMs = performance.now() - warmStart;
    counting = false;
    const warmFsync = fsyncCount;
    const warmDeckReads = deckReadFileCount;

    // Measure 50 sequential alternating setBounds and setText commands.
    const latencies = [];
    fsyncCount = 0;
    deckReadFileCount = 0;
    unchangedReadFileCount = 0;
    counting = true;
    for (let i = 0; i < ITERATIONS; i += 1) {
      const t0 = performance.now();
      if (i % 2 === 0) {
        await postJson(cmdUrl, { cmd: "setBounds", bounds: [80 + (i % 20), 60 + (i % 10), 800, 64] });
      } else {
        await postJson(cmdUrl, { cmd: "setText", text: `Slide 1 Edit ${i}` });
      }
      latencies.push(performance.now() - t0);
    }
    counting = false;

    const sorted = [...latencies].sort((a, b) => a - b);
    rows.push({
      slides: slideCount,
      p50Ms: Number(percentile(sorted, 50).toFixed(2)),
      p95Ms: Number(percentile(sorted, 95).toFixed(2)),
      fsyncPerCmd: Number((fsyncCount / ITERATIONS).toFixed(2)),
      deckReadPerCmd: Number((deckReadFileCount / ITERATIONS).toFixed(2)),
      unchangedReadPerCmd: Number((unchangedReadFileCount / ITERATIONS).toFixed(2)),
      warmFsync,
      warmDeckReads,
      warmMs: Number(warmMs.toFixed(2)),
    });
  }

  console.table(rows);
  console.log(JSON.stringify(rows));
} finally {
  counting = false;
  fs.fsyncSync = origFsyncSync;
  fs.readFileSync = origReadFileSync;
  if (server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  for (const root of tempRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
