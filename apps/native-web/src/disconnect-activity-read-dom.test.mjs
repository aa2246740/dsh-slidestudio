import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { accelerateBackoff, heldLockHarness, runtimeInfo } from "./testlib/held-lock-harness.mjs";

// A bare /api/generation-activity read answering 200 never proves the connection is back: only the authoritative
// poll may lift "offline". A conversation send whose activity read lands after the editor went offline posts nothing.
const PAGE_STUB = [{ pageId: "1_cover", revision: 1, pageSha256: "a".repeat(64), visualReview: "pass" }];
const OFFLINE = "本地服务已断开，草稿与批注选择已保留；请点击「重新连接」后再发送。";

/** @returns {{promise: Promise<void>, release: () => void}} */
function gate() {
  /** @type {() => void} */
  let release = () => {};
  const promise = new Promise((resolve) => (release = () => resolve(undefined)));
  return { promise, release };
}

/**
 * Route one idle, completed session. Once the intent reply leaves, the next activity read (the send's own) is held
 * on `net.activityGate` and answers 200 when released; while `net.down`, every other activity and state read is 503.
 * @param {any} page @param {string} sessionId @param {string} deckDir
 */
async function routeConversationSession(page, sessionId, deckDir) {
  const net = { down: false, holdNext: false, activityHeld: false, turns: 0, activityGate: gate() };
  const unavailable = (/** @type {any} */ route) => route.fulfill({ status: 503, json: { error: "unavailable" } });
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
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
  await page.route("**/api/generation-activity**", async (/** @type {any} */ route) => {
    if (net.holdNext) {
      net.holdNext = false;
      net.activityHeld = true;
      await net.activityGate.promise;
      return route.fulfill({ json: activity });
    }
    return net.down ? unavailable(route) : route.fulfill({ json: activity });
  });
  await page.route(`**/slides/state/${sessionId}`, (/** @type {any} */ route) =>
    net.down
      ? unavailable(route)
      : route.fulfill({
          json: {
            binding: { dshSessionId: sessionId, provider: { providerId: "p1", modelId: "m1" } },
            agentStatus: "idle",
            phase: { kind: "complete" },
            inspection: { pages: PAGE_STUB, composed: true },
            execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
            questions: [],
          },
        }),
  );
  await page.route("**/slides/assistant-intent", (/** @type {any} */ route) => {
    net.holdNext = true;
    return route.fulfill({ json: { ok: true, intent: "discuss" } });
  });
  await page.route(`**/slides/sessions/${sessionId}/turn`, (/** @type {any} */ route) => {
    net.turns += 1;
    const userMessage = { id: "u-sent", at: new Date().toISOString(), text: "讲讲这页", mode: "discuss" };
    return route.fulfill({ json: { ok: true, userMessage } });
  });
  return net;
}

/** @param {any} page @param {() => boolean} done @param {string} what */
async function waitUntil(page, done, what) {
  const deadline = Date.now() + 10_000;
  while (!done() && Date.now() < deadline) await page.waitForTimeout(20);
  assert.equal(done(), true, what);
}

describe("bare activity reads keep the connection state", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-activity-read-");

  before(() => harness.start());
  after(() => harness.stop());

  it("a conversation send whose activity read lands after going offline posts no /turn and stays retryable", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("conversation");
      const sessionId = "s-activity-read";
      const net = await routeConversationSession(page, sessionId, deckDir);
      await harness.openSession(page, deckDir, sessionId);
      await page.waitForFunction(() => document.getElementById("editor-generation-status")?.textContent === "已完成");

      await page.locator("#work-brief").fill("讲讲这页");
      await page.locator("#work-form .composer-send").click();
      await waitUntil(page, () => net.activityHeld, "the send's activity read is held");

      // The authoritative poll fails until the editor shows the offline Reconnect card.
      net.down = true;
      await page.locator("#chat-close").click();
      await page.locator("#btn-sparkles").click();
      const reconnect = page.locator('[data-control="chrome.generation.reconnect"]');
      await reconnect.waitFor({ state: "visible", timeout: 15_000 });

      // The held read now answers 200; it must not lift "offline" nor let the message out.
      net.activityGate.release();
      const retry = page.locator('.is-error [data-control="chrome.workspace.assistant.send"]');
      await retry.waitFor({ state: "visible", timeout: 8_000 });
      await page.waitForTimeout(400);
      assert.equal(net.turns, 0, "no /turn is dispatched");
      assert.equal(await reconnect.isVisible(), true, "the offline Reconnect card stays");
      assert.equal(await page.getByText(OFFLINE).first().isVisible(), true, "the send reports the offline refusal");
      const footer = retry.locator("xpath=..");
      assert.equal(await footer.locator('[role="status"]').innerText(), OFFLINE, "the receipt records the refusal");
      const entry = retry.locator("xpath=ancestor::*[@data-process-key][1]");
      assert.ok((await entry.innerText()).includes("讲讲这页"), "the unsent message stays in its retryable row");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
