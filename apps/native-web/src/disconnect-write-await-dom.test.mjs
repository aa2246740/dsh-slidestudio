import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { accelerateBackoff, heldLockHarness, runtimeInfo } from "./testlib/held-lock-harness.mjs";

// A write that waits on an earlier request must re-check the connection when that request settles: going offline in
// between leaves the comment, the version history and the session untouched.
const PAGE_STUB = [{ pageId: "1_cover", revision: 1, pageSha256: "a".repeat(64), visualReview: "pass" }];

/** @returns {{promise: Promise<void>, release: () => void}} */
function gate() {
  /** @type {() => void} */
  let release = () => {};
  const promise = new Promise((resolve) => (release = () => resolve(undefined)));
  return { promise, release };
}

/**
 * Route one idle, completed session. `net.down` fails activity and state reads with 503; editor and session writes
 * are recorded in `net.writes` as "METHOD path" (resolved-comment PATCHes as "PATCH resolve").
 * @param {any} page @param {string} sessionId @param {string} deckDir
 */
async function routeIdleSession(page, sessionId, deckDir) {
  /** @type {string[]} */
  const writes = [];
  const net = { down: false, failedReads: 0, writes };
  const unavailable = (/** @type {any} */ route) => {
    net.failedReads += 1;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  };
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
    inspection: { pages: PAGE_STUB, composed: true },
    execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
    questions: [],
  };
  await page.route("**/api/generation-activity**", (/** @type {any} */ route) =>
    net.down ? unavailable(route) : route.fulfill({ json: activity }),
  );
  await page.route(`**/slides/state/${sessionId}`, (/** @type {any} */ route) =>
    net.down ? unavailable(route) : route.fulfill({ json: state }),
  );
  page.on("request", (/** @type {any} */ request) => {
    const method = request.method();
    if (method === "GET") return;
    const { pathname } = new URL(request.url());
    if (method === "PATCH" && pathname === "/api/reviews" && request.postDataJSON()?.comment?.resolved === true) {
      net.writes.push("PATCH resolve");
      return;
    }
    net.writes.push(`${method} ${pathname}`);
  });
  return net;
}

/** @param {any} page @param {() => boolean} done @param {string} what */
async function waitUntil(page, done, what) {
  const deadline = Date.now() + 10_000;
  while (!done() && Date.now() < deadline) await page.waitForTimeout(20);
  assert.equal(done(), true, what);
}

/** Fail reads and reopen the workspace (one poll) until the editor shows the offline Reconnect card. @param {any} page @param {{down: boolean}} net */
async function goOffline(page, net) {
  net.down = true;
  await page.locator("#chat-close").click();
  await page.locator("#btn-sparkles").click();
  await page.locator('[data-control="chrome.generation.reconnect"]').waitFor({ state: "visible", timeout: 15_000 });
}

/** @param {any} page @param {string} text */
async function addComment(page, text) {
  await page.waitForFunction(() => document.getElementById("editor-generation-status")?.textContent === "已完成");
  await page.locator("#btn-comments").click();
  await page.locator(`#slide .el[data-id="cover-title"]`).click();
  await page.locator("#comment-draft").fill(text);
  const created = page.waitForResponse(
    (/** @type {any} */ res) => res.url().includes("/api/reviews") && res.request().method() === "PATCH",
  );
  await page.locator("#comment-add").click();
  assert.equal((await created).status(), 200, "online: the comment is saved");
  await page.locator("#work-comment-items .comment-attachment").waitFor();
}

describe("writes queued behind an in-flight request re-check the connection", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-write-await-");

  before(() => harness.start());
  after(() => harness.stop());

  /** @param {string} deckDir */
  async function storedComments(deckDir) {
    const res = await fetch(`${harness.baseUrl}/api/reviews?all=1&project=${encodeURIComponent(deckDir)}`);
    const data = await res.json();
    return Object.values(data.pages || {}).flat();
  }

  it("Remove queued behind a held online update posts no PATCH once offline and keeps the comment", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("remove");
      const sessionId = "s-await-remove";
      const net = await routeIdleSession(page, sessionId, deckDir);
      const heldUpdate = gate();
      let updateHeld = false;
      await page.route("**/api/reviews**", async (/** @type {any} */ route) => {
        const request = route.request();
        if (request.method() !== "PATCH" || request.postDataJSON()?.comment?.text !== "在线更新的批注") {
          return route.fallback();
        }
        updateHeld = true;
        await heldUpdate.promise;
        return route.fallback();
      });
      await harness.openSession(page, deckDir, sessionId);
      await addComment(page, "在线保存的批注");

      await page.locator("#work-comment-items .comment-attachment-open").first().click();
      const editor = page.locator(".comment-card textarea").first();
      await editor.waitFor({ state: "visible" });
      await editor.fill("在线更新的批注");
      await page.locator('.comment-card [data-act="save"]').first().click();
      while (!updateHeld) await page.waitForTimeout(20);
      // Remove waits for the held update before it may patch.
      await page.locator('.comment-card [data-act="remove"]').first().click();
      await goOffline(page, net);
      const writesBefore = net.writes.length;

      const updated = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/reviews") && res.request().method() === "PATCH",
      );
      heldUpdate.release();
      assert.equal((await updated).status(), 200, "the update sent while online lands");
      await page.waitForTimeout(600);
      assert.deepEqual(net.writes.slice(writesBefore), [], "Remove posts no PATCH /api/reviews while offline");
      assert.equal(net.writes.includes("PATCH resolve"), false);
      const stored = await storedComments(deckDir);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].resolved, false, "disk keeps the comment unresolved");
      assert.equal(stored[0].text, "在线更新的批注");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("a batch whose lock reply lands offline posts no snapshot or /turn, releases the lock and keeps the comment", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("batch");
      const sessionId = "s-await-batch";
      const net = await routeIdleSession(page, sessionId, deckDir);
      const heldLock = gate();
      let lockHeld = false;
      let cancels = 0;
      await page.route("**/api/reviews/ai-lock/**", async (/** @type {any} */ route) => {
        const url = route.request().url();
        if (url.includes("/batch/cancel")) {
          cancels += 1;
          return route.fulfill({ json: { ok: true } });
        }
        if (url.includes("/renew")) return route.fulfill({ json: { ok: true } });
        if (!url.includes("/batch")) return route.fallback();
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
        lockHeld = true;
        await heldLock.promise;
        return route.fulfill({ json: { ok: true, token: "tok-await", items, submission: { id: "sub-await" } } });
      });
      await page.route("**/api/versions**", (/** @type {any} */ route) =>
        route.request().method() === "POST"
          ? route.fulfill({ json: { ok: true, version: { id: "v-pre", label: "V1" } } })
          : route.fallback(),
      );
      for (const key of ["turn", "stop"]) {
        await page.route(`**/slides/sessions/${sessionId}/${key}`, (/** @type {any} */ route) =>
          route.fulfill({ json: { ok: true } }),
        );
      }
      await harness.openSession(page, deckDir, sessionId);
      await addComment(page, "标题改短");

      await page.locator("#work-form .composer-send").click();
      while (!lockHeld) await page.waitForTimeout(20);
      await goOffline(page, net);
      const writesBefore = net.writes.length;

      heldLock.release();
      while (cancels < 1) await page.waitForTimeout(20);
      await page.waitForTimeout(600);
      const sent = net.writes.slice(writesBefore);
      assert.equal(sent.filter((entry) => entry === "POST /api/versions").length, 0, "no AI snapshot is taken");
      assert.equal(sent.filter((entry) => entry.endsWith("/turn")).length, 0, "no /turn is dispatched");
      assert.equal(
        sent.filter((entry) => entry.endsWith("/stop")).length,
        0,
        "nothing was started, nothing is stopped",
      );
      assert.deepEqual(sent, ["POST /api/reviews/ai-lock/batch/cancel"], "only the lock release leaves");
      assert.equal(cancels, 1, "the batch lock is released");
      const stored = await storedComments(deckDir);
      assert.equal(stored.length, 1, "the comment is kept");
      assert.equal(stored[0].resolved, false);
      assert.equal(stored[0].text, "标题改短");
      const notesDisabled = await page.evaluate(
        () => /** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled,
      );
      assert.equal(notesDisabled, false, "a released lock leaves the tab writable");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("a 503 on the pre-dispatch batch/cancel keeps the lock held until a reconnect settles it", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("cancel-503");
      const sessionId = "s-await-cancel-503";
      const net = await routeIdleSession(page, sessionId, deckDir);
      const heldLock = gate();
      let lockHeld = false;
      /** @type {number[]} */
      const cancelReplies = [];
      // The batch lock is taken on the real server; only the first cancel fails with 503.
      await page.route("**/api/reviews/ai-lock/**", async (/** @type {any} */ route) => {
        const url = route.request().url();
        if (url.includes("/batch/cancel")) {
          if (cancelReplies.length === 0) {
            cancelReplies.push(503);
            return route.fulfill({ status: 503, json: { error: "unavailable" } });
          }
          const response = await route.fetch();
          cancelReplies.push(response.status());
          return route.fulfill({ response });
        }
        if (new URL(url).pathname !== "/api/reviews/ai-lock/batch") return route.fallback();
        const response = await route.fetch();
        lockHeld = true;
        await heldLock.promise;
        return route.fulfill({ response });
      });
      for (const key of ["turn", "stop"]) {
        await page.route(`**/slides/sessions/${sessionId}/${key}`, (/** @type {any} */ route) =>
          route.fulfill({ json: { ok: true } }),
        );
      }
      await harness.openSession(page, deckDir, sessionId);
      await addComment(page, "标题改短");

      await page.locator("#work-form .composer-send").click();
      await waitUntil(page, () => lockHeld, "the batch lock reply is held");
      await goOffline(page, net);
      heldLock.release();
      await waitUntil(page, () => cancelReplies.length >= 1, "the release was attempted");
      await page.waitForTimeout(600);
      assert.deepEqual(cancelReplies, [503], "the failed release is not retried while offline");
      assert.equal(net.writes.filter((entry) => entry.endsWith("/turn")).length, 0, "no /turn is dispatched");
      const snapshotWhileHeld = await fetch(`${harness.baseUrl}/api/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: deckDir }),
      });
      assert.equal(snapshotWhileHeld.status, 423, "the unsettled batch lock is still on disk");
      const notesLocked = () =>
        page.evaluate(
          () => /** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled,
        );
      assert.equal(await notesLocked(), true, "the held lock keeps the tab write-locked");
      assert.equal((await storedComments(deckDir))[0].aiStatus, "running");

      net.down = false;
      await page.locator('[data-control="chrome.generation.reconnect"]').click();
      await page.waitForFunction(
        () => !(/** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled),
        null,
        { timeout: 8_000 },
      );
      assert.deepEqual(cancelReplies, [503, 200], "the reconnect retried the release once and it settled");
      const stored = await storedComments(deckDir);
      assert.equal(stored.length, 1, "the comment is kept");
      assert.notEqual(stored[0].aiStatus, "running", "the comment left running");
      assert.equal(stored[0].resolved, false);

      await page.locator("#chat-close").click();
      await page.locator("#btn-versions").click();
      await page.locator("#version-save").waitFor({ state: "visible" });
      const saved = page.waitForResponse(
        (/** @type {any} */ res) =>
          new URL(res.url()).pathname === "/api/versions" && res.request().method() === "POST",
      );
      await page.locator("#version-save").click();
      assert.equal((await saved).status(), 200, "a manual snapshot is no longer refused with 423");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
