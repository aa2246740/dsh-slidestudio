import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Write guards while the local service is unreachable, and ordering guards for late replies.
const REPO_ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const { resolvePlaywrightRuntimeFile } = await import("../../../scripts/lib/playwright-runtime-path.mjs");
const runtimeInfo = resolvePlaywrightRuntimeFile(process.env, { repoRoot: REPO_ROOT, homeDir: os.homedir() });
const PAGE_STUB = [{ pageId: "01_cover", visualReview: "pass" }];
/** The editor's per-request poll deadline (GENERATION_POLL_TIMEOUT_MS). */
const POLL_DEADLINE_MS = 10_000;
const RECONNECTING = "正在重新连接本地服务，草稿与批注选择已保留；连接恢复后再发送。";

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

/** @param {any} page @param {string} baseUrl @param {string} deckPath @param {string} sessionId */
async function openWorkspaceSession(page, baseUrl, deckPath, sessionId) {
  const target = `${baseUrl}/index.html?project=${encodeURIComponent(deckPath)}&workspace=1&session=${encodeURIComponent(sessionId)}`;
  await page.goto(target, { waitUntil: "domcontentloaded" });
}

/** @param {any} page @param {string} expected */
function waitStatusLabel(page, expected) {
  return page.waitForFunction(
    (/** @type {string} */ label) => document.getElementById("editor-generation-status")?.textContent === label,
    expected,
  );
}

/** @param {string} sessionId @param {string} deckDir @param {Record<string, unknown>} extra */
function activityJson(sessionId, deckDir, extra) {
  return {
    ok: true,
    sessionId,
    brief: "月报",
    provider: { providerId: "p1", modelId: "m1" },
    project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: ["pages/01_cover.page"] },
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
    execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
    questions: [],
    ...extra,
  };
}

const QUESTION = {
  id: "q1",
  at: new Date().toISOString(),
  status: "pending",
  questions: [{ id: "color", question: "希望使用哪种深色背景？", options: [{ label: "深蓝" }, { label: "深紫" }] }],
};

/**
 * Route the session's live endpoints; `outage.down` fails every activity and state read with 503, and
 * `outage.downAfterNextState` starts the outage right after a state reply settles (a poll boundary).
 * Writes are counted in `calls`.
 * @param {any} page @param {string} sessionId @param {() => any} activity @param {() => any} state
 */
async function routeSession(page, sessionId, activity, state) {
  const outage = { down: false, downAfterNextState: false };
  const calls = { stop: 0, turn: 0, question: 0, intent: 0, reviewsAll: 0, failedReads: 0 };
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
  await page.route("**/api/generation-activity**", (/** @type {any} */ route) => {
    if (!outage.down) return route.fulfill({ json: activity() });
    calls.failedReads += 1;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  });
  await page.route(`**/slides/state/${sessionId}`, async (/** @type {any} */ route) => {
    if (outage.down) {
      calls.failedReads += 1;
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    }
    const goDown = outage.downAfterNextState;
    await route.fulfill({ json: state() });
    if (goDown) outage.down = true;
  });
  for (const [pattern, key] of /** @type {const} */ ([
    [`**/slides/sessions/${sessionId}/stop`, "stop"],
    [`**/slides/sessions/${sessionId}/turn`, "turn"],
    [`**/slides/sessions/${sessionId}/questions/*`, "question"],
  ])) {
    await page.route(pattern, (/** @type {any} */ route) => {
      calls[key] += 1;
      return route.fulfill({ json: { ok: true } });
    });
  }
  await page.route("**/api/reviews?all=1**", (/** @type {any} */ route) => {
    calls.reviewsAll += 1;
    return route.fallback();
  });
  return { outage, calls };
}

describe(
  "writes wait for the local service and late replies never regress the editor",
  { skip: !runtimeInfo.ready },
  () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-write-guards-"));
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

    it("while reconnecting (attempts 1..5) shows no Stop and posts no /stop, /turn or answer", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        const sessionId = "s-guard-disconnected";
        const { outage, calls } = await routeSession(
          page,
          sessionId,
          () =>
            activityJson(sessionId, deckDir, {
              phase: "generating",
              inspection: { pages: PAGE_STUB, composed: false },
            }),
          () => stateJson(sessionId, { agentStatus: "busy", phase: { kind: "generating" }, questions: [QUESTION] }),
        );
        await openWorkspaceSession(page, baseUrl, deckDir, sessionId);
        const card = page.locator(".assistant-question-card");
        await card.waitFor();
        const sendBtn = page.locator("#work-form .composer-send");
        const brief = page.locator("#work-brief");
        await page.waitForFunction(
          () =>
            document.querySelector("#work-form .composer-send")?.getAttribute("data-control") ===
            "chrome.workspace.stop",
        );

        outage.downAfterNextState = true;
        await waitStatusLabel(page, "连接中断，正在重连");
        await page.waitForFunction(
          () =>
            document.querySelector("#work-form .composer-send")?.getAttribute("data-control") !==
            "chrome.workspace.stop",
        );
        assert.equal(
          await sendBtn.evaluate((/** @type {Element} */ el) => el.classList.contains("is-stopping")),
          false,
        );
        await sendBtn.click();
        await brief.fill("保留的补充说明");
        await sendBtn.click();
        await page.getByRole("radio", { name: "深蓝", exact: true }).check();
        await card.getByRole("button", { name: "提交", exact: true }).click();
        await card.getByText(RECONNECTING).waitFor();

        assert.deepEqual(
          { stop: calls.stop, turn: calls.turn, question: calls.question },
          { stop: 0, turn: 0, question: 0 },
        );
        assert.equal(await brief.inputValue(), "保留的补充说明");
        assert.equal(await page.getByRole("radio", { name: "深蓝", exact: true }).isChecked(), true);
        assert.ok(calls.failedReads >= 1 && calls.failedReads < 6, `still auto-reconnecting (${calls.failedReads})`);
        assert.equal(await page.locator("#editor-generation-status").textContent(), "连接中断，正在重连");
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("a rate-limit wait card never posts /stop while auto-reconnecting (failure #2)", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        const sessionId = "s-guard-wait-stop";
        const nextRetryAt = Date.now() + 3_600_000;
        const { outage, calls } = await routeSession(
          page,
          sessionId,
          () => activityJson(sessionId, deckDir, { phase: "generating", inspection: { pages: [], composed: false } }),
          () =>
            stateJson(sessionId, {
              agentStatus: "busy",
              phase: { kind: "generating" },
              execution: { sessionId, status: { kind: "generating" }, recovery: { kind: "wait-or-stop" } },
              rateLimitWait: { attempt: 1, waitMs: 3_600_000, nextRetryAt, code: "429" },
            }),
        );
        await openWorkspaceSession(page, baseUrl, deckDir, sessionId);
        const stopBtn = page.locator(".generation-status-card.is-wait [data-status-stop]");
        await stopBtn.waitFor({ state: "visible" });
        assert.equal(await stopBtn.isDisabled(), false, "connected: the wait can be stopped");

        outage.downAfterNextState = true;
        while (calls.failedReads < 2) await page.waitForTimeout(100);
        await page.waitForTimeout(100);
        assert.equal(await stopBtn.isDisabled(), true, "reconnecting: the wait card stop is disabled");
        // Even a stale enabled button (e.g. painted before the outage) is refused by the click guard.
        await stopBtn.evaluate((/** @type {HTMLButtonElement} */ el) => {
          el.disabled = false;
          el.click();
        });
        await page.getByText(RECONNECTING).first().waitFor();
        assert.equal(calls.stop, 0, "no /stop leaves while disconnected");
        assert.ok(calls.failedReads < 6, `still auto-reconnecting (${calls.failedReads})`);
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("offline blocks message retry, comment-batch retry and question answers, keeping drafts", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        await accelerateBackoff(page, 40);
        const sessionId = "s-guard-offline";
        const at = new Date(Date.now() - 60_000).toISOString();
        let ask = false;
        const { outage, calls } = await routeSession(
          page,
          sessionId,
          () =>
            activityJson(sessionId, deckDir, {
              phase: "complete",
              conversation: {
                mode: "edit",
                messages: [{ id: "m-comment", at, text: "按批注修改", reviewSubmissionId: "rs-1" }],
              },
              reviewSubmissions: [
                {
                  id: "rs-1",
                  status: "failed",
                  error: "超时",
                  items: [{ pagePath: "pages/01_cover.page", commentId: "c-1", text: "改短" }],
                },
              ],
            }),
          // A pending rate-limit wait keeps the idle editor polling, so an outage is noticed.
          () =>
            stateJson(sessionId, {
              agentStatus: "idle",
              phase: { kind: "complete" },
              rateLimitWait: { nextRetryAt: Date.now() + 3_600_000, waitMs: 3_600_000, attempt: 1 },
              questions: ask ? [QUESTION] : [],
            }),
        );
        await page.route("**/slides/assistant-intent", (/** @type {any} */ route) => {
          calls.intent += 1;
          return route.fulfill({ status: 500, json: { ok: false, error: "意图服务暂不可用" } });
        });
        await openWorkspaceSession(page, baseUrl, deckDir, sessionId);
        const resend = page.locator('[data-control="chrome.comments.resend"]:visible');
        await resend.waitFor({ state: "visible" });

        const brief = page.locator("#work-brief");
        await brief.fill("把标题改短");
        await page.locator("#work-form .composer-send").click();
        const messageRetry = page.locator('.is-error [data-control="chrome.workspace.assistant.send"]');
        await messageRetry.waitFor({ state: "visible" });
        assert.equal(calls.intent, 1);

        ask = true;
        outage.downAfterNextState = true;
        const card = page.locator(".assistant-question-card");
        await card.waitFor();
        await page.locator('[data-control="chrome.generation.reconnect"]').waitFor({ state: "visible" });

        await brief.fill("离线草稿");
        // Other panels may read reviews on their own; only the clicks below must not.
        const reviewReadsBefore = calls.reviewsAll;
        await messageRetry.click();
        await resend.click();
        await page.getByRole("radio", { name: "深紫", exact: true }).check();
        await card.getByRole("button", { name: "提交", exact: true }).click();
        await card.getByText("本地服务已断开，草稿与批注选择已保留；请点击「重新连接」后再发送。").waitFor();

        assert.deepEqual(
          {
            intent: calls.intent,
            reviewsAll: calls.reviewsAll - reviewReadsBefore,
            question: calls.question,
            turn: calls.turn,
          },
          { intent: 1, reviewsAll: 0, question: 0, turn: 0 },
        );
        assert.equal(await brief.inputValue(), "离线草稿");
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("a hung /api/versions after a clean live /api/open times out and active polling continues", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        await page.addInitScript((/** @type {number} */ deadline) => {
          const nativeTimeout = window.setTimeout.bind(window);
          window.setTimeout = /** @type {typeof window.setTimeout} */ (
            /** @param {TimerHandler} fn @param {number} [ms] @param {any[]} rest */
            (fn, ms, ...rest) => nativeTimeout(fn, ms === deadline ? 300 : ms, ...rest)
          );
        }, POLL_DEADLINE_MS);
        const sessionId = "s-guard-versions-hang";
        let revision = 0;
        let stateCalls = 0;
        await routeSession(
          page,
          sessionId,
          () => {
            revision += 1;
            const pages = [{ ...PAGE_STUB[0], revision, pageSha256: String(revision % 10).repeat(64) }];
            return activityJson(sessionId, deckDir, {
              phase: "generating",
              conversation: { mode: "generate", messages: [] },
              inspection: { pages, composed: false },
            });
          },
          () => {
            stateCalls += 1;
            return stateJson(sessionId, { agentStatus: "busy", phase: { kind: "generating" } });
          },
        );
        let versionReads = 0;
        await page.route("**/api/versions**", (/** @type {any} */ route) => {
          if (route.request().method() !== "GET") return route.fallback();
          versionReads += 1;
          // Boot answers; the first live refresh's read hangs forever after /api/open answered cleanly.
          return versionReads === 2 ? new Promise(() => {}) : route.fallback();
        });
        await openWorkspaceSession(page, baseUrl, deckDir, sessionId);
        const deadline = Date.now() + 8_000;
        while (versionReads < 4 && Date.now() < deadline) await page.waitForTimeout(100);
        assert.ok(versionReads >= 4, `polls went on past the hung version read (reads ${versionReads})`);
        const pollsAfterHang = stateCalls;
        await page.waitForTimeout(800);
        assert.ok(stateCalls > pollsAfterHang, "active polling keeps running");
        assert.notEqual(await page.locator("#editor-generation-status").textContent(), "连接中断，正在重连");
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });

    it("a hung live /api/open times out without freezing polls, and a late /api/versions never puts V1 back", async () => {
      const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
      /** @type {string[]} */
      const pageErrors = [];
      page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
      try {
        // Only the request deadline is shortened here, so the hung open times out quickly.
        await page.addInitScript((/** @type {number} */ deadline) => {
          const nativeTimeout = window.setTimeout.bind(window);
          window.setTimeout = /** @type {typeof window.setTimeout} */ (
            /** @param {TimerHandler} fn @param {number} [ms] @param {any[]} rest */
            (fn, ms, ...rest) => nativeTimeout(fn, ms === deadline ? 300 : ms, ...rest)
          );
        }, POLL_DEADLINE_MS);
        const sessionId = "s-guard-order";
        const revision = 1;
        let stateCalls = 0;
        const { calls } = await routeSession(
          page,
          sessionId,
          () =>
            activityJson(sessionId, deckDir, {
              phase: "generating",
              conversation: { mode: "generate", messages: [] },
              inspection: {
                pages: [{ ...PAGE_STUB[0], revision, pageSha256: String(revision).repeat(64) }],
                composed: false,
              },
            }),
          () => {
            stateCalls += 1;
            return stateJson(sessionId, { agentStatus: "busy", phase: { kind: "generating" } });
          },
        );
        let opens = 0;
        await page.route("**/api/open**", (/** @type {any} */ route) => {
          opens += 1;
          // The boot open answers; the first live refresh hangs past its deadline.
          return opens === 2 ? new Promise(() => {}) : route.fallback();
        });
        /** @type {Array<() => void>} */
        const heldVersions = [];
        let versionReads = 0;
        await page.route("**/api/versions**", async (/** @type {any} */ route) => {
          if (route.request().method() !== "GET") return route.fallback();
          versionReads += 1;
          const list =
            versionReads === 1
              ? { versions: [{ id: "v1", label: "V1" }], currentVersionId: "v1" }
              : {
                  versions: [
                    { id: "v1", label: "V1" },
                    { id: "v2", label: "V2" },
                  ],
                  currentVersionId: "v2",
                };
          // The first (boot) read is held and answered last.
          if (versionReads === 1) await new Promise((resolve) => heldVersions.push(() => resolve(undefined)));
          return route.fulfill({ json: list });
        });
        await openWorkspaceSession(page, baseUrl, deckDir, sessionId);
        await page
          .waitForFunction(() => document.getElementById("btn-versions")?.textContent === "V2 ▾", null, {
            timeout: 8_000,
          })
          .catch(async (/** @type {Error} */ e) => {
            const text = await page.locator("#btn-versions").textContent();
            throw new Error(
              `${e.message} opens=${opens} versionReads=${versionReads} states=${stateCalls} btn=${text} errors=${pageErrors}`,
            );
          });
        assert.ok(opens >= 3, `polling went on after the hung open timed out (opens ${opens})`);
        const pollsAfterHang = stateCalls;
        heldVersions.forEach((release) => release());
        await page.waitForTimeout(400);
        assert.equal(await page.locator("#btn-versions").textContent(), "V2 ▾", "a late V1 reply must not win");
        assert.ok(stateCalls > pollsAfterHang, "polls keep running");
        assert.equal(calls.stop, 0);
        assert.deepEqual(pageErrors, []);
      } finally {
        await page.close();
      }
    });
  },
);
