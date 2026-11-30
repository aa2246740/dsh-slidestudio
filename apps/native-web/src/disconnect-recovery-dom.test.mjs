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

/** @param {any} page @param {number} capMs */
async function accelerateLongTimers(page, capMs) {
  await page.addInitScript((/** @type {number} */ limit) => {
    const nativeTimeout = window.setTimeout.bind(window);
    const wrapped = /** @type {typeof window.setTimeout} */ (
      /** @param {TimerHandler} fn @param {number} [ms] @param {any[]} rest */
      (fn, ms, ...rest) => nativeTimeout(fn, typeof ms === "number" && ms >= 1000 ? Math.min(ms, limit) : ms, ...rest)
    );
    window.setTimeout = wrapped;
  }, capMs);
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

describe("idle edit poll suppression and bounded disconnect recovery", { skip: !runtimeInfo.ready }, () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-disconnect-dom-"));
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

  it("stops background polling after a completed comment edit even when deck.composed is stale", async () => {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateLongTimers(page, 80);
      let stateCalls = 0;
      await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
        route.fulfill({
          json: {
            ok: true,
            sessionId: "s-edit-idle",
            brief: "月报",
            phase: "edited",
            provider: { providerId: "p1", modelId: "m1" },
            project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/01_cover.page"] },
            conversation: {
              mode: "edit",
              messages: [{ id: "m-1", mode: "edit", text: "改一下第12页", reviewSubmissionId: "rev-1" }],
            },
            reviews: [{ id: "rev-1", status: "applied" }],
            inspection: { pages: PAGE_STUB, composed: false },
            stages: [],
            events: [],
          },
        }),
      );
      await page.route("**/slides/state/s-edit-idle", (/** @type {any} */ route) => {
        stateCalls += 1;
        return route.fulfill({
          json: {
            binding: { dshSessionId: "s-edit-idle", provider: { providerId: "p1", modelId: "m1" } },
            agentStatus: "idle",
            phase: { kind: "edited" },
            execution: {
              sessionId: "s-edit-idle",
              status: { kind: "reviewing" },
              recovery: { kind: "continue", reason: "A passing current structural review is required" },
            },
            questions: [],
          },
        });
      });
      await page.route("**/slides/providers", (/** @type {any} */ route) =>
        route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
      );
      await page.route("**/slides/sessions/s-edit-idle/events", (/** @type {any} */ route) => route.abort());

      await openWorkspaceSession(page, baseUrl, deckDir, "s-edit-idle");
      await waitStatusLabel(page, "已修改");
      await page.waitForTimeout(120);
      stateCalls = 0;
      await page.waitForTimeout(500);
      assert.equal(stateCalls, 0, `completed edit must not spin 4s background polls (saw ${stateCalls})`);
      assert.equal(await page.locator("#editor-generation-resume").isVisible(), false);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("caps disconnect retries at 6, shows a static offline card, and recovers on Reconnect click", async () => {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateLongTimers(page, 40);
      let serverDown = false;
      let phase = "generating";
      let stateCalls = 0;
      await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
        route.fulfill({
          json: {
            ok: true,
            sessionId: "s-offline-cap",
            brief: "月报",
            phase,
            provider: { providerId: "p1", modelId: "m1" },
            project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/01_cover.page"] },
            inspection: { pages: PAGE_STUB, composed: phase === "complete" },
            stages: [],
            events: [],
          },
        }),
      );
      await page.route("**/slides/state/s-offline-cap", (/** @type {any} */ route) => {
        stateCalls += 1;
        if (serverDown) return route.fulfill({ status: 503, json: { error: "unavailable" } });
        return route.fulfill({
          json: {
            binding: { dshSessionId: "s-offline-cap", provider: { providerId: "p1", modelId: "m1" } },
            agentStatus: phase === "generating" ? "busy" : "idle",
            phase: { kind: phase },
            execution: {
              sessionId: "s-offline-cap",
              status: { kind: phase === "complete" ? "delivered" : phase },
              recovery: { kind: "none" },
            },
            questions: [],
          },
        });
      });
      await page.route("**/slides/providers", (/** @type {any} */ route) =>
        route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
      );
      await page.route("**/slides/sessions/s-offline-cap/events", (/** @type {any} */ route) => route.abort());

      await openWorkspaceSession(page, baseUrl, deckDir, "s-offline-cap");
      await waitStatusLabel(page, "生成中");
      serverDown = true;
      stateCalls = 0;

      const reconnectBtn = page.locator(".generation-status-card.is-warning [data-status-reconnect]");
      await reconnectBtn.waitFor({ state: "visible" });
      const snapshot = await page.evaluate(() => ({
        title: document.querySelector(".generation-status-card [data-status-title]")?.textContent || "",
        status: document.getElementById("editor-generation-status")?.textContent || "",
        thinkHidden: Boolean(document.getElementById("generation-think-status")?.hidden),
      }));
      assert.equal(snapshot.title, "无法连接到本地服务");
      assert.equal(snapshot.status, "连接已断开");
      assert.equal(snapshot.thinkHidden, true, "reconnecting spinner must hide once offline");
      assert.equal(stateCalls, 6, `expected exactly 6 failed poll attempts, saw ${stateCalls}`);

      await page.waitForTimeout(350);
      assert.equal(stateCalls, 6, "auto-polling must stay stopped once offline");

      phase = "complete";
      serverDown = false;
      await reconnectBtn.click();
      await waitStatusLabel(page, "已完成");
      assert.equal(await reconnectBtn.isVisible(), false);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
