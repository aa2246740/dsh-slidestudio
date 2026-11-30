import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Write entries outside the composer (Continue, Add comment, Update comment, Save snapshot) stay closed while the local service is
// unreachable: nothing is posted and the user's draft is kept.
const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const { resolvePlaywrightRuntimeFile } = await import("../../../scripts/lib/playwright-runtime-path.mjs");
const runtimeInfo = resolvePlaywrightRuntimeFile(process.env, { repoRoot: REPO_ROOT, homeDir: os.homedir() });
const PAGE_STUB = [{ pageId: "1_cover", visualReview: "pass" }];
/** The editor's per-request poll deadline (GENERATION_POLL_TIMEOUT_MS). */
const POLL_DEADLINE_MS = 10_000;
const RECONNECTING = "正在重新连接本地服务，草稿与批注选择已保留；连接恢复后再发送。";
const OFFLINE = "本地服务已断开，草稿与批注选择已保留；请点击「重新连接」后再发送。";

/** @returns {Promise<number>} */
function pickFreePort() {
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
async function accelerateBackoff(page, capMs) {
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

/**
 * Route one session. `outage.activity` fails activity reads with 503; `outage.downAfterNextState` fails both reads
 * from the next state reply on; `outage.stateReads` counts served state replies. Session writes and editor writes (non-GET /api/reviews, /api/versions) are counted.
 * @param {any} page @param {string} sessionId @param {any} activity @param {any} state
 */
async function routeSession(page, sessionId, activity, state) {
  const outage = { activity: false, state: false, downAfterNextState: false, failedReads: 0, stateReads: 0 };
  const calls = { turn: 0, stop: 0, reviewWrites: 0, versionWrites: 0 };
  const unavailable = (/** @type {any} */ route) => {
    outage.failedReads += 1;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  };
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
  await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
    outage.activity ? unavailable(route) : route.fulfill({ json: activity }),
  );
  await page.route(`**/slides/state/${sessionId}`, async (/** @type {any} */ route) => {
    if (outage.state) return unavailable(route);
    const goDown = outage.downAfterNextState;
    await route.fulfill({ json: state });
    outage.stateReads += 1;
    if (goDown) outage.activity = outage.state = true;
  });
  for (const key of /** @type {const} */ (["turn", "stop"])) {
    await page.route(`**/slides/sessions/${sessionId}/${key}`, (/** @type {any} */ route) => {
      calls[key] += 1;
      return route.fulfill({ json: { ok: true } });
    });
  }
  page.on("request", (/** @type {any} */ request) => {
    if (request.method() === "GET") return;
    const url = request.url();
    if (url.includes("/api/reviews")) calls.reviewWrites += 1;
    if (url.includes("/api/versions")) calls.versionWrites += 1;
  });
  return { outage, calls };
}

/** @param {string} sessionId @param {string} deckDir @param {Record<string, unknown>} extra */
function activityJson(sessionId, deckDir, extra) {
  return {
    ok: true,
    sessionId,
    brief: "月报",
    provider: { providerId: "p1", modelId: "m1" },
    project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/1_cover.page"] },
    inspection: { pages: PAGE_STUB, composed: true },
    stages: [],
    events: [],
    ...extra,
  };
}

/** @param {string} sessionId @param {Record<string, unknown>} extra */
function stateJson(sessionId, extra) {
  return {
    binding: { dshSessionId: sessionId, provider: { providerId: "p1", modelId: "m1" } },
    questions: [],
    ...extra,
  };
}

describe("write entries wait for the local service", { skip: !runtimeInfo.ready }, () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-write-entries-"));
  /** @type {import("node:child_process").ChildProcess | undefined} */
  let proc;
  /** @type {any} */
  let browser;
  let baseUrl = "";

  /** @param {string} name */
  function freshDeck(name) {
    const deckDir = path.join(workDir, name);
    fs.cpSync(path.join(REPO_ROOT, "fixtures", "okp-yu7-ppt"), deckDir, { recursive: true });
    return deckDir;
  }

  /** @param {any} page @param {string} deckDir @param {string} sessionId */
  async function openSession(page, deckDir, sessionId) {
    const query = `project=${encodeURIComponent(deckDir)}&workspace=1&session=${encodeURIComponent(sessionId)}`;
    await page.goto(`${baseUrl}/index.html?${query}`, { waitUntil: "domcontentloaded" });
  }

  before(async () => {
    const port = await pickFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    proc = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
      cwd: REPO_ROOT,
      env: { ...process.env, PORT: String(port), OPEN_SLIDESTUDIO_PROJECT: freshDeck("boot") },
      stdio: "ignore",
    });
    for (let i = 0; i < 80; i += 1) {
      try {
        if ((await fetch(`${baseUrl}/api/health`)).ok) break;
      } catch {
        if (i === 79) throw new Error("native editor server did not become healthy");
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    const { launchPinnedChromium } = await import("../../../scripts/lib/pinned-playwright.mjs");
    browser = await launchPinnedChromium({ headless: true });
  });

  after(async () => {
    await browser?.close();
    if (proc) {
      proc.kill("SIGTERM");
      await new Promise((r) => proc?.once("exit", r));
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("while reconnecting, Continue is disabled and a click posts no /turn, keeping the steer draft", async () => {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      const deckDir = freshDeck("resume");
      const sessionId = "s-entries-resume";
      const { outage, calls } = await routeSession(
        page,
        sessionId,
        activityJson(sessionId, deckDir, { phase: "paused", inspection: { pages: PAGE_STUB, composed: false } }),
        stateJson(sessionId, {
          agentStatus: "idle",
          phase: { kind: "paused" },
          execution: { sessionId, status: { kind: "paused" }, recovery: { kind: "continue" } },
        }),
      );
      await openSession(page, deckDir, sessionId);
      const resumeBtn = page.locator("#editor-generation-resume");
      await resumeBtn.waitFor({ state: "visible" });
      assert.equal(await resumeBtn.isDisabled(), false, "connected: Continue is available");
      const brief = page.locator("#work-brief");
      await brief.fill("继续前的纠偏说明");

      // Activity reads fail while the session state stays readable; reopening the workspace polls once.
      outage.activity = true;
      await page.locator("#chat-close").click();
      await page.locator("#btn-sparkles").click();
      while (outage.failedReads < 1) await page.waitForTimeout(50);
      await page.waitForTimeout(100);
      assert.equal(await resumeBtn.isVisible(), true);
      assert.equal(await resumeBtn.isDisabled(), true, "reconnecting: Continue is disabled");
      // Even a stale enabled button is refused by the click guard.
      await resumeBtn.evaluate((/** @type {HTMLButtonElement} */ el) => {
        el.hidden = false;
        el.disabled = false;
        el.click();
      });
      await page.getByText(RECONNECTING).first().waitFor();
      await page.waitForTimeout(200);
      assert.equal(calls.turn, 0, "no /turn leaves while reconnecting");
      assert.equal(await brief.inputValue(), "继续前的纠偏说明");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("offline, Add comment and Save snapshot post nothing and keep the comment draft", async () => {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = freshDeck("offline");
      const sessionId = "s-entries-offline";
      // A pending rate-limit wait keeps the idle editor polling, so the outage is noticed.
      const { outage, calls } = await routeSession(
        page,
        sessionId,
        activityJson(sessionId, deckDir, { phase: "complete" }),
        stateJson(sessionId, {
          agentStatus: "idle",
          phase: { kind: "complete" },
          execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
          rateLimitWait: { nextRetryAt: Date.now() + 3_600_000, waitMs: 3_600_000, attempt: 1 },
        }),
      );
      await openSession(page, deckDir, sessionId);
      await page.locator("#btn-comments").click();
      await page.locator(`#slide .el[data-id="cover-title"]`).click();
      const draft = page.locator("#comment-draft");
      await draft.fill("离线时写下的批注");

      outage.downAfterNextState = true;
      await page.locator('[data-control="chrome.generation.reconnect"]').waitFor({ state: "visible" });
      const writesBefore = { ...calls };

      await page.locator("#comment-add").click();
      await page.getByText(OFFLINE).first().waitFor();
      assert.equal(await draft.inputValue(), "离线时写下的批注", "the comment draft is kept");
      assert.equal(await page.locator("#comment-add").isVisible(), true, "the popover stays open");

      await page.locator("#btn-versions").click();
      await page.locator("#version-save").waitFor({ state: "visible" });
      await page.locator("#version-save").click();
      await page.waitForTimeout(300);
      assert.deepEqual(
        { reviewWrites: calls.reviewWrites, versionWrites: calls.versionWrites, turn: calls.turn },
        { reviewWrites: writesBefore.reviewWrites, versionWrites: writesBefore.versionWrites, turn: 0 },
      );
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
  it("offline, updating a saved comment patches nothing and keeps its draft; online the update lands", async () => {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = freshDeck("offline-update");
      const sessionId = "s-entries-update";
      const { outage, calls } = await routeSession(
        page,
        sessionId,
        activityJson(sessionId, deckDir, { phase: "complete" }),
        stateJson(sessionId, {
          agentStatus: "idle",
          phase: { kind: "complete" },
          execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
          rateLimitWait: { nextRetryAt: Date.now() + 3_600_000, waitMs: 3_600_000, attempt: 1 },
        }),
      );
      await openSession(page, deckDir, sessionId);
      await page.locator("#btn-comments").click();
      await page.locator(`#slide .el[data-id="cover-title"]`).click();
      await page.locator("#comment-draft").fill("在线保存的批注");
      const created = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/reviews") && res.request().method() === "PATCH",
      );
      await page.locator("#comment-add").click();
      assert.equal((await created).status(), 200, "online: the comment is saved");
      const attachment = page.locator("#work-comment-items .comment-attachment-open").first();
      await attachment.waitFor({ state: "visible" });

      outage.downAfterNextState = true;
      const reconnect = page.locator('[data-control="chrome.generation.reconnect"]');
      await reconnect.waitFor({ state: "visible" });
      const writesBefore = calls.reviewWrites;

      await attachment.click();
      const editor = page.locator(".comment-card textarea").first();
      await editor.waitFor({ state: "visible" });
      await editor.fill("离线时改过的批注");
      await page.locator('.comment-card [data-act="save"]').first().click();
      await page.getByText(OFFLINE).first().waitFor();
      await page.waitForTimeout(300);
      assert.equal(calls.reviewWrites, writesBefore, "no PATCH /api/reviews leaves while offline");
      assert.equal(await editor.isVisible(), true, "the comment card stays open");
      assert.equal(await editor.inputValue(), "离线时改过的批注", "the typed draft is kept");
      assert.equal(
        await page.locator("#work-comment-items .comment-attachment-copy > span").first().textContent(),
        "离线时改过的批注",
        "the queued draft is kept",
      );
      const project = encodeURIComponent(deckDir);
      const stored = async () => {
        const data = await (await fetch(`${baseUrl}/api/reviews?all=1&project=${project}`)).json();
        return Object.values(data.pages || {})
          .flat()
          .map((/** @type {any} */ comment) => comment.text);
      };
      assert.deepEqual(await stored(), ["在线保存的批注"], "disk keeps the saved text");

      // Online control: after a manual reconnect the same update is patched and lands on disk.
      outage.activity = outage.state = outage.downAfterNextState = false;
      const readsBefore = outage.stateReads;
      await reconnect.click();
      await reconnect.waitFor({ state: "hidden" });
      while (outage.stateReads === readsBefore) await page.waitForTimeout(50);
      await page.waitForTimeout(200);
      // Reconnecting closed the popover; reopening the comment shows the kept draft.
      await attachment.click();
      await editor.waitFor({ state: "visible" });
      assert.equal(await editor.inputValue(), "离线时改过的批注", "the draft survives the reconnect");
      const updated = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/reviews") && res.request().method() === "PATCH",
      );
      await page.locator('.comment-card [data-act="save"]').first().click();
      assert.equal((await updated).status(), 200, "online: the update is patched");
      assert.deepEqual(await stored(), ["离线时改过的批注"]);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
