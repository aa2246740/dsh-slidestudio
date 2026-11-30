import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  heldLockHarness,
  notesDisabled,
  routeHeldBatch,
  runtimeInfo,
  sendBatchUntilOffline,
} from "./testlib/held-lock-harness.mjs";

// A comment batch whose first lock release answered 503 keeps the tab write-locked. When the editor service is
// really restarted, its in-memory lease is gone but the durable guard on disk is not: Reconnect must release that
// guard with the batch's own token, and an unknown-token reply never unlocks the tab while a guard is still active.
const GUARD_REL = path.join("_agent", "ai-review-lock.v1.json");
const THREADS_REL = path.join("_agent", "review-threads.v1.json");
const COVER = "pages/1_cover.page";
const PAGE_STUB = [{ pageId: "1_cover", visualReview: "pass" }];

/**
 * Route a session whose turn is lost with the service. The batch lock, renewals, snapshot, rollback restore and the
 * lock status reach the real editor; the rollback stop is confirmed; every batch/cancel answers 503 while
 * `net.cancelBlocked` and reaches the real (restarted) server afterwards.
 * @param {any} page @param {string} sessionId @param {string} deckDir
 */
async function routeRealLockSession(page, sessionId, deckDir) {
  const net = { down: false, cancelBlocked: true, blockedCancels: 0, token: "" };
  const unavailable = (/** @type {any} */ route) => route.fulfill({ status: 503, json: { error: "unavailable" } });
  await page.route("**/slides/providers", (/** @type {any} */ route) =>
    route.fulfill({ json: { providers: [{ id: "p1", name: "Local", ready: true, models: ["m1"] }] } }),
  );
  await page.route(`**/slides/sessions/${sessionId}/events`, (/** @type {any} */ route) => route.abort());
  await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
    net.down
      ? unavailable(route)
      : route.fulfill({
          json: {
            ok: true,
            sessionId,
            brief: "月报",
            phase: "complete",
            provider: { providerId: "p1", modelId: "m1" },
            project: { path: deckDir, title: "Test", pageCount: 1, pagePaths: [COVER] },
            inspection: { pages: PAGE_STUB, composed: true },
            stages: [],
            events: [],
          },
        }),
  );
  await page.route(`**/slides/state/${sessionId}`, (/** @type {any} */ route) =>
    net.down
      ? unavailable(route)
      : route.fulfill({
          json: {
            binding: { dshSessionId: sessionId, provider: { providerId: "p1", modelId: "m1" } },
            agentStatus: "idle",
            phase: { kind: "complete" },
            execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
            questions: [],
          },
        }),
  );
  await page.route("**/api/reviews/ai-lock/batch/cancel**", (/** @type {any} */ route) => {
    if (!net.cancelBlocked) return route.fallback();
    net.blockedCancels += 1;
    return unavailable(route);
  });
  const isBatchLock = (/** @type {URL} */ url) => url.pathname === "/api/reviews/ai-lock/batch";
  await page.route(isBatchLock, async (/** @type {any} */ route) => {
    // The fixture has no generation ledger: the real lock is kept, only the page revision the turn cites is filled in.
    const response = await route.fetch();
    const body = await response.json();
    net.token = String(body?.token || "");
    const items = (body?.items || []).map((/** @type {any} */ item) => ({
      ...item,
      pageRevision: item.pageRevision ?? 1,
    }));
    return route.fulfill({ response, json: { ...body, items } });
  });
  await page.route(`**/slides/sessions/${sessionId}/turn`, (/** @type {any} */ route) => {
    net.down = true;
    return unavailable(route);
  });
  await page.route(`**/slides/sessions/${sessionId}/stop`, (/** @type {any} */ route) =>
    route.fulfill({ json: { ok: true, stopped: true } }),
  );
  return net;
}

/** @param {string} root */
function coverThreads(root) {
  return JSON.parse(fs.readFileSync(path.join(root, THREADS_REL), "utf8")).pages[COVER] || [];
}

/** @param {string} base @param {string} route @param {unknown} body */
async function post(base, route, body) {
  const response = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** @param {() => boolean} done @param {any} page */
async function waitUntil(done, page) {
  const deadline = Date.now() + 10_000;
  while (!done() && Date.now() < deadline) await page.waitForTimeout(20);
  return done();
}

describe("held comment batch lock across a real editor restart", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-review-restart-");

  before(() => harness.start());
  after(() => harness.stop());

  it("Reconnect after a restart releases the durable guard with the batch token and unlocks writes", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("restart");
      const guardFile = path.join(deckDir, GUARD_REL);
      const sessionId = "s-review-restart";
      const net = await routeRealLockSession(page, sessionId, deckDir);
      await harness.openSession(page, deckDir, sessionId);

      // The turn is lost, the rollback restores the snapshot, but the first lock release answers 503.
      const reconnectBtn = await sendBatchUntilOffline(page);
      assert.equal(await waitUntil(() => net.blockedCancels >= 1, page), true, "the first release was attempted");
      assert.ok(net.token, "the real editor issued the batch lock");
      assert.equal(fs.existsSync(guardFile), true, "the durable guard is still on disk");
      assert.equal(coverThreads(deckDir)[0]?.aiStatus, "running");

      // The editor process really stops; a new one takes the same port with the project files untouched.
      await harness.restartServer();
      net.cancelBlocked = false;
      net.down = false;
      const released = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/reviews/ai-lock/batch/cancel") && res.status() !== 503,
      );
      await reconnectBtn.click();
      const reply = await released;
      assert.equal(reply.status(), 200, `the restarted editor releases its own durable guard: ${await reply.text()}`);
      assert.equal((await reply.json()).recoveredFromRestart, true);
      await page.waitForFunction(
        () => !(/** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled),
      );

      assert.equal(fs.existsSync(guardFile), false, "the durable guard is removed");
      const query = `project=${encodeURIComponent(deckDir)}&token=${encodeURIComponent(net.token)}`;
      const status = await (await fetch(`${harness.baseUrl}/api/reviews/ai-lock/status?${query}`)).json();
      assert.equal(status.active, false);
      const comment = coverThreads(deckDir)[0];
      assert.notEqual(comment?.aiStatus, "running", "the comment leaves running");

      // A manual snapshot and a new batch are accepted again (no AI_REVIEW_LOCKED / 423).
      const snapshot = await post(harness.baseUrl, "/api/versions", { project: deckDir, label: "手动快照" });
      assert.equal(snapshot.status, 200, JSON.stringify(snapshot.body));
      const items = [{ pagePath: COVER, commentId: comment.id, commentRevision: comment.revision }];
      const next = await post(harness.baseUrl, "/api/reviews/ai-lock/batch", { project: deckDir, items });
      assert.equal(next.status, 200, JSON.stringify(next.body));
      const done = await post(harness.baseUrl, "/api/reviews/ai-lock/batch/cancel", {
        project: deckDir,
        token: next.body.token,
      });
      assert.equal(done.status, 200);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("an unknown-token reply keeps the tab write-locked while the lock status still reports an active guard", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("unknown-token");
      const sessionId = "s-review-unknown";
      const net = await routeHeldBatch(page, sessionId, deckDir, () => 409);
      const lock = { active: true, checks: 0 };
      // Registered last, so it answers before the held-batch lock route.
      await page.route("**/api/reviews/ai-lock/status**", (/** @type {any} */ route) => {
        lock.checks += 1;
        return route.fulfill({ json: { active: lock.active, recoverable: false } });
      });
      await harness.openSession(page, deckDir, sessionId);
      const reconnectBtn = await sendBatchUntilOffline(page);

      net.down = false;
      await reconnectBtn.click();
      assert.equal(await waitUntil(() => lock.checks >= 2 && net.cancels >= 2, page), true, "Reconnect keeps checking");
      assert.equal(await notesDisabled(page), true, "an active durable guard keeps the tab write-locked");

      lock.active = false;
      await page.waitForFunction(
        () => !(/** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled),
      );
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
