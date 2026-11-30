import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const { resolvePlaywrightRuntimeFile } = await import("../../../scripts/lib/playwright-runtime-path.mjs");
const runtimeInfo = resolvePlaywrightRuntimeFile(process.env, { repoRoot: REPO_ROOT, homeDir: os.homedir() });
const PAGE_STUB = [{ pageId: "01_cover", visualReview: "pass" }];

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

/**
 * Shorten retry/backoff timers. `keepMs` lists delays left untouched: the 10 s per-request poll deadline is kept in
 * tests that count failed requests, so a slow (not failed) reply never turns into an uncounted timeout.
 * @param {any} page @param {number} capMs @param {number[]} [keepMs]
 */
async function accelerateLongTimers(page, capMs, keepMs = []) {
  await page.addInitScript(
    (/** @type {{limit: number, keep: number[]}} */ { limit, keep }) => {
      const nativeTimeout = window.setTimeout.bind(window);
      const wrapped = /** @type {typeof window.setTimeout} */ (
        /** @param {TimerHandler} fn @param {number} [ms] @param {any[]} rest */
        (fn, ms, ...rest) =>
          nativeTimeout(
            fn,
            typeof ms === "number" && ms >= 1000 && !keep.includes(ms) ? Math.min(ms, limit) : ms,
            ...rest,
          )
      );
      window.setTimeout = wrapped;
    },
    { limit: capMs, keep: keepMs },
  );
}

/** @param {any} page @param {string} baseUrl @param {string} deckPath @param {string} sessionId */
async function openWorkspaceSession(page, baseUrl, deckPath, sessionId) {
  const openDone = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/open"));
  const target = `${baseUrl}/index.html?project=${encodeURIComponent(deckPath)}&workspace=1&session=${encodeURIComponent(sessionId)}`;
  await page.goto(target, { waitUntil: "domcontentloaded" });
  await openDone;
}

/** @param {any} page @param {string} expected */
function waitStatusLabel(page, expected) {
  return page.waitForFunction(
    (/** @type {string} */ label) => document.getElementById("editor-generation-status")?.textContent === label,
    expected,
  );
}

/** @param {any} page @param {string} sessionId */
async function routeCommonSession(page, sessionId) {
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
}

describe(
  "offline composer lock, hung-poll timeout, paused-busy observation, and review-lock card",
  { skip: !runtimeInfo.ready },
  () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-disconnect-hardening-"));
    const deckDir = path.join(workDir, "deck");
    /** @type {import("node:child_process").ChildProcess | undefined} */
    let proc;
    /** @type {any} */
    let browser;
    let baseUrl = "";

    before(async () => {
      fs.cpSync(path.join(REPO_ROOT, "fixtures", "okp-yu7-ppt"), deckDir, { recursive: true });
      const port = await pickFreePort();
      baseUrl = `http://127.0.0.1:${port}`;
      proc = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
        cwd: REPO_ROOT,
        env: { ...process.env, PORT: String(port), OPEN_SLIDESTUDIO_PROJECT: deckDir },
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

    it("blocks offline stop/steer submissions, preserves draft, registers oracle control, and hands off focus on keyboard reconnect", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        await accelerateLongTimers(page, 40, [10_000]);
        let serverDown = true;
        let stopCalls = 0;
        let turnCalls = 0;
        await routeCommonSession(page, "s-offline-composer");
        await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
          route.fulfill({
            json: {
              ok: true,
              sessionId: "s-offline-composer",
              brief: "月报",
              phase: serverDown ? "generating" : "complete",
              provider: { providerId: "p1", modelId: "m1" },
              project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/01_cover.page"] },
              inspection: { pages: PAGE_STUB, composed: !serverDown },
              stages: [],
              events: [],
            },
          }),
        );
        await page.route("**/slides/state/s-offline-composer", (/** @type {any} */ route) =>
          serverDown
            ? route.fulfill({ status: 503, json: { error: "unavailable" } })
            : route.fulfill({
                json: {
                  binding: { dshSessionId: "s-offline-composer", provider: { providerId: "p1", modelId: "m1" } },
                  agentStatus: "idle",
                  phase: { kind: "complete" },
                  execution: {
                    sessionId: "s-offline-composer",
                    status: { kind: "delivered" },
                    recovery: { kind: "none" },
                  },
                  questions: [],
                },
              }),
        );
        await page.route("**/slides/sessions/s-offline-composer/stop", (/** @type {any} */ route) => {
          stopCalls += 1;
          return route.fulfill({ json: { ok: true } });
        });
        await page.route("**/slides/sessions/s-offline-composer/turn", (/** @type {any} */ route) => {
          turnCalls += 1;
          return route.fulfill({ json: { ok: true } });
        });

        await openWorkspaceSession(page, baseUrl, deckDir, "s-offline-composer");
        const reconnectBtn = page.locator('[data-control="chrome.generation.reconnect"]');
        await reconnectBtn.waitFor({ state: "visible" });

        const sendBtn = page.locator("#work-form .composer-send");
        const brief = page.locator("#work-brief");
        assert.equal(await sendBtn.getAttribute("data-control"), "chrome.workspace.assistant.send");
        await sendBtn.click();
        await brief.fill("保留草稿测试");
        await brief.fill("");
        assert.equal(await sendBtn.getAttribute("data-control"), "chrome.workspace.assistant.send");
        assert.equal(
          await sendBtn.evaluate((/** @type {Element} */ el) => el.classList.contains("is-stopping")),
          false,
        );
        await brief.fill("保留草稿测试");
        await sendBtn.click();
        assert.equal(stopCalls, 0, "blank offline submit must never POST /stop");
        assert.equal(turnCalls, 0, "draft offline submit must never POST /turn");
        assert.equal(await brief.inputValue(), "保留草稿测试");

        serverDown = false;
        await reconnectBtn.focus();
        await page.keyboard.press("Enter");
        await waitStatusLabel(page, "已完成");
        assert.equal(
          await page.evaluate(() => document.activeElement?.id || ""),
          "work-brief",
          "keyboard reconnect must hand focus to the composer instead of document.body",
        );
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("times out hung poll requests toward the 6-attempt budget and aborts them on manual Reconnect", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        await accelerateLongTimers(page, 180);
        let hangState = false;
        let hangAfterNextState = false;
        let phase = "generating";
        // While hung, every poll attempt stalls on exactly one counted request (activity or state) until its deadline.
        let hungAttempts = 0;
        await routeCommonSession(page, "s-hung-poll");
        await page.route("**/api/generation-activity**", (/** @type {any} */ route) => {
          if (hangState) {
            hungAttempts += 1;
            return new Promise(() => {});
          }
          return route.fulfill({
            json: {
              ok: true,
              sessionId: "s-hung-poll",
              brief: "月报",
              phase,
              provider: { providerId: "p1", modelId: "m1" },
              project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/01_cover.page"] },
              inspection: { pages: PAGE_STUB, composed: phase === "complete" },
              stages: [],
              events: [],
            },
          });
        });
        await page.route("**/slides/state/s-hung-poll", async (/** @type {any} */ route) => {
          if (hangState) {
            hungAttempts += 1;
            return new Promise(() => {});
          }
          const hangNext = hangAfterNextState;
          await route.fulfill({
            json: {
              binding: { dshSessionId: "s-hung-poll", provider: { providerId: "p1", modelId: "m1" } },
              agentStatus: phase === "generating" ? "busy" : "idle",
              phase: { kind: phase },
              execution: {
                sessionId: "s-hung-poll",
                status: { kind: phase === "complete" ? "delivered" : phase },
                recovery: { kind: "none" },
              },
              questions: [],
            },
          });
          if (hangNext) hangState = true;
        });

        await openWorkspaceSession(page, baseUrl, deckDir, "s-hung-poll");
        await waitStatusLabel(page, "生成中");
        hangAfterNextState = true;

        const reconnectBtn = page.locator('[data-control="chrome.generation.reconnect"]');
        await reconnectBtn.waitFor({ state: "visible" });
        assert.equal(hungAttempts, 6, `hung polls must exhaust the 6-attempt budget (saw ${hungAttempts})`);

        phase = "complete";
        hangState = false;
        await reconnectBtn.click();
        await waitStatusLabel(page, "已完成");
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("keeps observing a paused busy wait-or-stop turn without SSE and reveals Resume once idle", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        await accelerateLongTimers(page, 60, [10_000]);
        let stateCalls = 0;
        await routeCommonSession(page, "s-paused-busy");
        await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
          route.fulfill({
            json: {
              ok: true,
              sessionId: "s-paused-busy",
              brief: "月报",
              phase: "paused",
              provider: { providerId: "p1", modelId: "m1" },
              project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/01_cover.page"] },
              inspection: { pages: PAGE_STUB, composed: false },
              stages: [],
              events: [],
            },
          }),
        );
        await page.route("**/slides/state/s-paused-busy", (/** @type {any} */ route) => {
          stateCalls += 1;
          const settled = stateCalls >= 3;
          return route.fulfill({
            json: {
              binding: { dshSessionId: "s-paused-busy", provider: { providerId: "p1", modelId: "m1" } },
              agentStatus: settled ? "idle" : "busy",
              phase: { kind: "paused" },
              execution: {
                sessionId: "s-paused-busy",
                status: { kind: "paused" },
                recovery: settled ? { kind: "continue" } : { kind: "wait-or-stop" },
              },
              questions: [],
            },
          });
        });

        await openWorkspaceSession(page, baseUrl, deckDir, "s-paused-busy");
        const resumeBtn = page.locator("#editor-generation-resume");
        await resumeBtn.waitFor({ state: "visible" });
        assert.ok(stateCalls >= 3, `expected observation polls until idle (saw ${stateCalls})`);
        const settledCalls = stateCalls;
        await page.waitForTimeout(260);
        assert.equal(stateCalls, settledCalls, "polling must stop once Host settles to idle");
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("shows the offline Reconnect card even when aiReviewTurnActive holds write protection", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        await accelerateLongTimers(page, 60, [10_000]);
        let serverDown = false;
        const revPage = [{ pageId: "1_cover", revision: 1, pageSha256: "a".repeat(64) }];
        await routeCommonSession(page, "s-review-offline");
        await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
          route.fulfill({
            json: {
              ok: true,
              sessionId: "s-review-offline",
              brief: "月报",
              phase: "complete",
              provider: { providerId: "p1", modelId: "m1" },
              project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/1_cover.page"] },
              inspection: { pages: revPage, composed: true },
              stages: [],
              events: [],
            },
          }),
        );
        await page.route("**/slides/state/s-review-offline", (/** @type {any} */ route) =>
          serverDown
            ? route.fulfill({ status: 503, json: { error: "unavailable" } })
            : route.fulfill({
                json: {
                  binding: { dshSessionId: "s-review-offline", provider: { providerId: "p1", modelId: "m1" } },
                  agentStatus: "idle",
                  phase: { kind: "complete" },
                  inspection: { pages: revPage, composed: true },
                  execution: {
                    sessionId: "s-review-offline",
                    status: { kind: "delivered" },
                    recovery: { kind: "none" },
                  },
                  questions: [],
                },
              }),
        );
        await page.route("**/slides/assistant-intent", (/** @type {any} */ route) =>
          route.fulfill({ json: { ok: true, intent: "edit", scope: "pages", pages: [1] } }),
        );
        await page.route("**/api/reviews/ai-lock**", (/** @type {any} */ route) =>
          route.fulfill({ json: { ok: true, lock: { token: "tok-review-1", scope: { targetPages: revPage } } } }),
        );
        await page.route("**/api/versions**", (/** @type {any} */ route) =>
          route.request().method() === "POST"
            ? route.fulfill({ json: { ok: true, version: { id: "v-pre-edit", label: "V1" } } })
            : route.continue(),
        );
        await page.route("**/slides/sessions/s-review-offline/turn", (/** @type {any} */ route) => {
          serverDown = true;
          return route.fulfill({ status: 503, json: { ok: false, error: "lost connection" } });
        });
        await page.route("**/slides/sessions/s-review-offline/stop", (/** @type {any} */ route) =>
          route.fulfill({ status: 503, json: { ok: false, error: "offline" } }),
        );

        await openWorkspaceSession(page, baseUrl, deckDir, "s-review-offline");
        await waitStatusLabel(page, "已完成");
        await page.locator("#work-brief").fill("把第1页标题改短一点");
        await page.locator("#work-form .composer-send").click();

        const reconnectBtn = page.locator('[data-control="chrome.generation.reconnect"]');
        await reconnectBtn.waitFor({ state: "visible", timeout: 15_000 });
        const state = await page.evaluate(() => ({
          status: document.getElementById("editor-generation-status")?.textContent || "",
          notesDisabled: Boolean(
            /** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled,
          ),
          thinkHidden: Boolean(document.getElementById("generation-think-status")?.hidden),
        }));
        assert.equal(state.status, "连接已断开");
        assert.equal(state.notesDisabled, true, "write protection must stay held while rollback is unconfirmed");
        assert.equal(state.thinkHidden, true, "reconnecting spinner must hide once offline");
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });
  },
);
