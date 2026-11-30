import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Shared routes and harness for the held comment batch lock DOM suites.
export const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../..");
const { resolvePlaywrightRuntimeFile } = await import("../../../../scripts/lib/playwright-runtime-path.mjs");
export const runtimeInfo = resolvePlaywrightRuntimeFile(process.env, { repoRoot: REPO_ROOT, homeDir: os.homedir() });
const PAGE_STUB = [{ pageId: "1_cover", visualReview: "pass" }];
const PAGE_STUB_PASSED = [{ pageId: "1_cover", revision: 1, pageSha256: "a".repeat(64), visualReview: "pass" }];
/** The editor's per-request poll deadline (GENERATION_POLL_TIMEOUT_MS). */
const POLL_DEADLINE_MS = 10_000;

/** @returns {Promise<number>} */
export function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr && typeof addr === "object" ? addr.port : 0));
    });
  });
}

/** Shorten retry/backoff timers but keep the per-request deadline. @param {any} page @param {number} capMs */
export async function accelerateBackoff(page, capMs) {
  await page.addInitScript(
    (/** @type {{limit: number, keep: number}} */ { limit, keep }) => {
      const nativeTimeout = window.setTimeout.bind(window);
      window.setTimeout = /** @type {typeof window.setTimeout} */ (
        /** @param {TimerHandler} fn @param {number} [ms] @param {any[]} rest */
        (fn, ms, ...rest) =>
          nativeTimeout(fn, typeof ms === "number" && ms >= 1000 && ms !== keep ? Math.min(ms, limit) : ms, ...rest)
      );
    },
    { limit: capMs, keep: POLL_DEADLINE_MS },
  );
}

/** @param {any} page */
export function notesDisabled(page) {
  return page.evaluate(() =>
    Boolean(/** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled),
  );
}

/**
 * Route a session whose comment turn is lost with the service and whose rollback stop cannot be confirmed, so the
 * batch lock stays held. `cancelReply(n)` answers the n-th (1-based) batch/cancel once the service is back.
 * @param {any} page @param {string} sessionId @param {string} deckDir @param {(n: number) => number} cancelReply
 * @param {() => void} [onTurnLost]
 */
export async function routeHeldBatch(page, sessionId, deckDir, cancelReply, onTurnLost) {
  /** @type {{down: boolean, cancels: number, opensAfterSettle: number, settled: boolean, onSettledOpen?: (route: any, n: number) => Promise<void>}} */
  const net = { down: false, cancels: 0, opensAfterSettle: 0, settled: false };
  const unavailable = (/** @type {any} */ route) => route.fulfill({ status: 503, json: { error: "unavailable" } });
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
  const activity = {
    ok: true,
    sessionId,
    brief: "月报",
    phase: "complete",
    provider: { providerId: "p1", modelId: "m1" },
    project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/1_cover.page"] },
    inspection: { pages: PAGE_STUB, composed: true },
    stages: [],
    events: [],
  };
  const state = {
    binding: { dshSessionId: sessionId, provider: { providerId: "p1", modelId: "m1" } },
    agentStatus: "idle",
    phase: { kind: "complete" },
    execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
    questions: [],
  };
  await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
    net.down ? unavailable(route) : route.fulfill({ json: activity }),
  );
  await page.route(`**/slides/state/${sessionId}`, (/** @type {any} */ route) =>
    net.down ? unavailable(route) : route.fulfill({ json: state }),
  );
  await page.route("**/api/reviews/ai-lock/**", (/** @type {any} */ route) => {
    const url = route.request().url();
    if (url.includes("/batch/cancel")) {
      if (net.down) return unavailable(route);
      net.cancels += 1;
      const status = cancelReply(net.cancels);
      if (status === 200) net.settled = true;
      const reply =
        status === 200
          ? { ok: true }
          : status === 409
            ? { error: "unknown or non-batch review lock", code: "REVIEW_BATCH_LOCK_UNKNOWN" }
            : { error: "unavailable" };
      return route.fulfill({ status, json: reply });
    }
    if (url.includes("/renew")) return route.fulfill({ json: { ok: true } });
    const items = route
      .request()
      .postDataJSON()
      .items.map((/** @type {any} */ item) => ({
        ...item,
        pageId: "1_cover",
        pageRevision: 1,
        pageSha256: "a".repeat(64),
        kind: "page",
      }));
    return route.fulfill({ json: { ok: true, token: "tok-batch", items, submission: { id: "sub-1" } } });
  });
  await page.route("**/api/open**", (/** @type {any} */ route) => {
    if (!net.settled) return route.fallback();
    net.opensAfterSettle += 1;
    return net.onSettledOpen ? net.onSettledOpen(route, net.opensAfterSettle) : route.fallback();
  });
  await page.route("**/api/versions**", (/** @type {any} */ route) =>
    route.request().method() === "POST"
      ? route.fulfill({ json: { ok: true, version: { id: "v-pre", label: "V1" } } })
      : route.fallback(),
  );
  await page.route(`**/slides/sessions/${sessionId}/turn`, (/** @type {any} */ route) => {
    net.down = true;
    onTurnLost?.();
    return unavailable(route);
  });
  await page.route(`**/slides/sessions/${sessionId}/stop`, unavailable);
  return net;
}

/** Send one comment batch and wait for the offline Reconnect card it leaves behind. @param {any} page */
export async function sendBatchUntilOffline(page) {
  await page.waitForFunction(() => document.getElementById("editor-generation-status")?.textContent === "已完成");
  await page.locator("#btn-comments").click();
  await page.locator('#btn-comments[aria-pressed="true"]').waitFor();
  await page.locator(`#slide .el[data-id="cover-title"]`).click();
  await page.locator("#comment-draft").fill("标题改短");
  await page.locator("#comment-add").click();
  await page.locator("#work-comment-items .comment-attachment").waitFor();
  await page.locator("#work-form .composer-send").click();
  const reconnectBtn = page.locator(".generation-status-card.is-warning [data-status-reconnect]");
  await reconnectBtn.waitFor({ state: "visible" });
  assert.equal(await notesDisabled(page), true, "an unconfirmed rollback keeps the tab write-locked while offline");
  return reconnectBtn;
}

/**
 * Route a delivered, idle generation session so the editor opens without a live agent.
 * @param {any} page @param {string} sessionId @param {string} deckDir
 */
export async function routeIdleSession(page, sessionId, deckDir) {
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
  await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
    route.fulfill({
      json: {
        ok: true,
        sessionId,
        brief: "月报",
        phase: "complete",
        provider: { providerId: "p1", modelId: "m1" },
        project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/1_cover.page"] },
        inspection: { pages: PAGE_STUB_PASSED, composed: true },
        stages: [],
        events: [],
      },
    }),
  );
  await page.route(`**/slides/state/${sessionId}`, (/** @type {any} */ route) =>
    route.fulfill({
      json: {
        binding: { dshSessionId: sessionId, provider: { providerId: "p1", modelId: "m1" } },
        agentStatus: "idle",
        phase: { kind: "complete" },
        execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
        questions: [],
      },
    }),
  );
}

/**
 * Click a control the editor disabled (it re-enables it first), as a user could through stale DOM or a shortcut.
 * @param {any} page @param {string} selector
 */
export async function forceClick(page, selector) {
  await page.evaluate((/** @type {string} */ sel) => {
    const control = /** @type {HTMLButtonElement | null} */ (document.querySelector(sel));
    if (!control) throw new Error(`no control ${sel}`);
    control.disabled = false;
    control.click();
  }, selector);
}

/**
 * Open the version menu, click a stored version and run `act` while that version is still loading: the editor has
 * not entered the read-only preview yet, so `act` can start an editor command that a restore of the version then
 * races. Resolves once the preview shows its restore button.
 * @param {any} page @param {string} versionId @param {() => Promise<void>} act
 */
export async function actWhileVersionLoads(page, versionId, act) {
  const versionPath = `/api/versions/${encodeURIComponent(versionId)}`;
  const matcher = (/** @type {URL} */ url) => url.pathname === versionPath;
  /** @type {() => void} */
  let release = () => {};
  const released = new Promise((resolve) => (release = () => resolve(undefined)));
  let held = false;
  await page.route(matcher, async (/** @type {any} */ route) => {
    held = true;
    await released;
    return route.continue();
  });
  await page.locator("#btn-versions").click();
  await page.locator(`.version-row[data-version-id="${versionId}"]`).click();
  const deadline = Date.now() + 8_000;
  while (!held && Date.now() < deadline) await page.waitForTimeout(20);
  assert.equal(held, true, "the version preview is still loading");
  await act();
  release();
  await page.locator("#history-restore").waitFor({ state: "visible" });
  await page.unroute(matcher);
}

/** @param {any} page @param {string} text */
export function waitTitle(page, text) {
  return page.waitForFunction(
    (/** @type {string} */ expected) =>
      document.querySelector(`#slide .el[data-id="cover-title"]`)?.textContent?.includes(expected),
    text,
    { timeout: 8_000 },
  );
}

/** @param {string} coverPath @param {string} from @param {string} to */
export function replaceTitle(coverPath, from, to) {
  fs.writeFileSync(coverPath, fs.readFileSync(coverPath, "utf8").replace(`text: ${from}\n`, `text: ${to}\n`));
}

/**
 * Spawn one editor server process on `port` and wait until it answers /api/health.
 * @param {number} port @param {string} project the boot project
 * @returns {Promise<import("node:child_process").ChildProcess>}
 */
export async function spawnEditorServer(port, project) {
  const proc = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: String(port), OPEN_SLIDESTUDIO_PROJECT: project },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return proc;
    } catch {
      if (i === 79) break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill("SIGTERM");
  throw new Error("native editor server did not become healthy");
}

/** Stop an editor server process and wait for it to exit. @param {import("node:child_process").ChildProcess | undefined} proc */
export async function stopEditorServer(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = new Promise((r) => proc.once("exit", r));
  proc.kill("SIGTERM");
  await exited;
}

/**
 * Start one editor server and a pinned browser for a suite; `freshDeck` copies the fixture deck per test.
 * @param {string} prefix
 */
export function heldLockHarness(prefix) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const harness = {
    /** @type {any} */
    browser: undefined,
    baseUrl: "",
    /** @type {import("node:child_process").ChildProcess | undefined} */
    proc: undefined,
    /** @param {string} name */
    freshDeck(name) {
      const deckDir = path.join(workDir, name);
      fs.cpSync(path.join(REPO_ROOT, "fixtures", "okp-yu7-ppt"), deckDir, { recursive: true });
      return deckDir;
    },
    /** @param {any} page @param {string} deckDir @param {string} sessionId */
    async openSession(page, deckDir, sessionId) {
      const openDone = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/open"));
      const query = `project=${encodeURIComponent(deckDir)}&workspace=1&session=${encodeURIComponent(sessionId)}`;
      await page.goto(`${harness.baseUrl}/index.html?${query}`, { waitUntil: "domcontentloaded" });
      await openDone;
    },
    port: 0,
    bootDeck: "",
    async start() {
      harness.port = await pickFreePort();
      harness.baseUrl = `http://127.0.0.1:${harness.port}`;
      harness.bootDeck = harness.freshDeck("boot");
      harness.proc = await spawnEditorServer(harness.port, harness.bootDeck);
      const { launchPinnedChromium } = await import("../../../../scripts/lib/pinned-playwright.mjs");
      harness.browser = await launchPinnedChromium({ headless: true });
    },
    /** Really stop the editor process and start a new one on the same port; project files stay on disk. */
    async restartServer() {
      await stopEditorServer(harness.proc);
      harness.proc = await spawnEditorServer(harness.port, harness.bootDeck);
    },
    async stop() {
      await harness.browser?.close();
      await stopEditorServer(harness.proc);
      fs.rmSync(workDir, { recursive: true, force: true });
    },
  };
  return harness;
}
