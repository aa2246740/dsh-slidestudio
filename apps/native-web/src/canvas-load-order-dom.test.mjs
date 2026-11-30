import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  heldLockHarness,
  replaceTitle,
  runtimeInfo,
  waitTitle,
} from "./testlib/held-lock-harness.mjs";

// Every canvas model load takes a ticket before its request leaves; only the newest may paint. A comment batch's
// post-apply /api/open issued before a manual restore must never put the pre-restore deck back over V1.
const V1_TITLE = "小米 YU7";
const HUMAN_TITLE = "人工改过的标题";
const AI_TITLE = "AI 改过的标题";
const BEFORE_PAGES = [{ pageId: "1_cover", revision: 1, pageSha256: "a".repeat(64), visualReview: "pass" }];
const AFTER_PAGES = [{ pageId: "1_cover", revision: 2, pageSha256: "b".repeat(64), visualReview: "pass" }];

/** @returns {{promise: Promise<void>, release: () => void}} */
function gate() {
  /** @type {() => void} */
  let release = () => {};
  const promise = new Promise((resolve) => (release = () => resolve(undefined)));
  return { promise, release };
}

/**
 * Route a session whose comment turn rewrites the cover title on disk. `net.applied` flips once batch/apply answers;
 * the first /api/open after it waits on `net.heldOpen` and `net.previewGate` holds the V1 preview read. With
 * `holdApplyAndRestore`, the batch/apply reply waits on `net.applyGate`, the restore request on `net.restoreGate`
 * (it reaches the real server only once released) and no /api/open is held.
 * @param {any} page @param {string} sessionId @param {string} deckDir @param {string} coverPath @param {string} v1Id
 * @param {{ holdApplyAndRestore?: boolean }} [opts]
 */
async function routeBatchAndPreview(page, sessionId, deckDir, coverPath, v1Id, opts = {}) {
  const holdBoth = Boolean(opts.holdApplyAndRestore);
  const net = {
    turned: false,
    applied: false,
    applyHeld: false,
    restoreHeld: false,
    heldOpens: 0,
    previewHeld: false,
    heldOpen: gate(),
    previewGate: gate(),
    applyGate: gate(),
    restoreGate: gate(),
  };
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
        inspection: { pages: BEFORE_PAGES, composed: true },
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
        inspection: { pages: net.turned ? AFTER_PAGES : BEFORE_PAGES, composed: true },
        execution: { sessionId, status: { kind: "delivered" }, recovery: { kind: "none" } },
        questions: [],
      },
    }),
  );
  /** @type {any[]} */
  let lockedItems = [];
  await page.route("**/api/reviews/ai-lock/**", async (/** @type {any} */ route) => {
    const url = route.request().url();
    if (url.includes("/renew") || url.includes("/batch/cancel")) return route.fulfill({ json: { ok: true } });
    if (url.includes("/batch/apply")) {
      if (holdBoth) {
        net.applyHeld = true;
        await net.applyGate.promise;
      }
      net.applied = true;
      return route.fulfill({ json: { ok: true } });
    }
    lockedItems = route
      .request()
      .postDataJSON()
      .items.map((/** @type {any} */ item) => ({
        ...item,
        pageId: "1_cover",
        pageRevision: 1,
        pageSha256: "a".repeat(64),
        kind: "page",
      }));
    return route.fulfill({
      json: { ok: true, token: "tok-order", items: lockedItems, submission: { id: "sub-order", items: lockedItems } },
    });
  });
  await page.route("**/api/versions**", async (/** @type {any} */ route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST" && pathname === "/api/versions") {
      return route.fulfill({ json: { ok: true, version: { id: "v-pre-ai", label: "AI 修改前" } } });
    }
    if (holdBoth && request.method() === "POST" && pathname === "/api/versions/restore") {
      net.restoreHeld = true;
      await net.restoreGate.promise;
      return route.continue();
    }
    if (request.method() !== "GET" || pathname !== `/api/versions/${v1Id}` || net.previewHeld) return route.fallback();
    net.previewHeld = true;
    const response = await route.fetch();
    await net.previewGate.promise;
    return route.fulfill({ response }).catch(() => undefined);
  });
  await page.route("**/api/open**", async (/** @type {any} */ route) => {
    if (holdBoth || !net.applied || net.heldOpens > 0) return route.fallback();
    net.heldOpens += 1;
    // Read the AI-edited disk now, deliver it only after V1 has been restored.
    const response = await route.fetch();
    await net.heldOpen.promise;
    return route.fulfill({ response }).catch(() => undefined);
  });
  await page.route(`**/slides/sessions/${sessionId}/turn`, (/** @type {any} */ route) => {
    replaceTitle(coverPath, HUMAN_TITLE, AI_TITLE);
    net.turned = true;
    const userMessage = { id: "u-order", at: new Date().toISOString(), text: "批注 1：标题改短", mode: "edit" };
    return route.fulfill({ json: { ok: true, userMessage } });
  });
  await page.route(`**/slides/sessions/${sessionId}/stop`, (/** @type {any} */ route) =>
    route.fulfill({ json: { ok: true } }),
  );
  return net;
}

/**
 * Store V1, move the disk past it, open the session with one comment drafted and hold the V1 preview read.
 * @param {ReturnType<typeof heldLockHarness>} harness @param {any} page @param {string} name
 * @param {{ holdApplyAndRestore?: boolean }} [opts]
 */
async function prepareBatchWithPreview(harness, page, name, opts) {
  await accelerateBackoff(page, 40);
  const deckDir = harness.freshDeck(name);
  const coverPath = path.join(deckDir, "pages", "1_cover.page");
  const created = await fetch(`${harness.baseUrl}/api/versions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: deckDir }),
  });
  assert.equal(created.status, 200, "V1 is stored before the editor opens");
  const v1 = (await created.json()).version;
  assert.ok(v1?.id, "the stored V1 has an id");
  // A later human edit makes V1 a past version that can be previewed and restored.
  replaceTitle(coverPath, V1_TITLE, HUMAN_TITLE);
  const sessionId = `s-canvas-${name}`;
  const net = await routeBatchAndPreview(page, sessionId, deckDir, coverPath, v1.id, opts);

  await harness.openSession(page, deckDir, sessionId);
  await page.waitForFunction(() => document.getElementById("editor-generation-status")?.textContent === "已完成");
  await waitTitle(page, HUMAN_TITLE);
  await page.locator("#btn-comments").click();
  await page.locator(`#slide .el[data-id="cover-title"]`).click();
  await page.locator("#comment-draft").fill("标题改短");
  await page.keyboard.press("Control+Enter");
  await page.locator("#work-comment-items .comment-attachment").waitFor();

  // Open the V1 preview and hold its reply.
  await page.locator("#chat-close").click();
  await page.locator("#btn-versions").click();
  await page.locator(`.version-row[data-version-id="${v1.id}"]`).click();
  while (!net.previewHeld) await page.waitForTimeout(20);
  return { coverPath, net };
}

/** @param {() => boolean} done @param {any} page */
async function waitUntil(done, page) {
  const deadline = Date.now() + 8_000;
  while (!done() && Date.now() < deadline) await page.waitForTimeout(20);
  return done();
}

/** @param {any} page */
function coverTitle(page) {
  return page.locator(`#slide .el[data-id="cover-title"]`).innerText();
}

describe("canvas model loads adopt only the newest reply", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-canvas-order-");

  before(() => harness.start());
  after(() => harness.stop());

  it("a held post-apply /api/open released after restoring V1 leaves canvas and disk on V1", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      const { coverPath, net } = await prepareBatchWithPreview(harness, page, "order");

      // Send the batch; the AI edit lands, apply answers 200 and the reopen after it is held.
      await page.locator("#btn-sparkles").click();
      const applied = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/batch/apply"));
      await page.locator("#work-form .composer-send").click();
      assert.equal((await applied).status(), 200);
      assert.equal(await waitUntil(() => net.heldOpens >= 1, page), true, "the post-apply /api/open is held");
      assert.ok(fs.readFileSync(coverPath, "utf8").includes(AI_TITLE), "the AI edit is on disk");

      // Release the preview, then restore V1.
      net.previewGate.release();
      const restore = page.locator("#history-restore");
      await restore.waitFor({ state: "visible" });
      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      await restore.click();
      assert.equal((await restored).status(), 200);
      await waitTitle(page, V1_TITLE);

      // The older post-apply reply now lands; it must not repaint the AI deck.
      const lateOpen = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/open") && res.request().method() === "POST",
      );
      net.heldOpen.release();
      await lateOpen;
      await page.waitForTimeout(2_000);
      const title = await coverTitle(page);
      assert.equal(title.includes(V1_TITLE), true, `the older /api/open must not win: ${title}`);
      assert.equal(title.includes(AI_TITLE), false);
      const disk = fs.readFileSync(coverPath, "utf8");
      assert.equal(disk.includes(`text: ${V1_TITLE}\n`), true, "disk stays on V1");
      assert.equal(disk.includes(AI_TITLE), false);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("a restore that commits after a newer post-apply /api/open still owns the canvas, and edits stay current", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      const { coverPath, net } = await prepareBatchWithPreview(harness, page, "reverse", {
        holdApplyAndRestore: true,
      });

      // Send the batch; the AI edit lands and the batch/apply reply is held.
      await page.locator("#btn-sparkles").click();
      await page.locator("#work-form .composer-send").click();
      assert.equal(await waitUntil(() => net.applyHeld, page), true, "batch/apply is held");
      assert.ok(fs.readFileSync(coverPath, "utf8").includes(AI_TITLE), "the AI edit is on disk");

      // Restore V1 first; its request is held before it reaches the disk.
      net.previewGate.release();
      const restore = page.locator("#history-restore");
      await restore.waitFor({ state: "visible" });
      await restore.click();
      assert.equal(await waitUntil(() => net.restoreHeld, page), true, "the restore request is held");

      // The apply and its newer /api/open read the AI deck and land first.
      const aiOpen = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/open") && res.request().method() === "POST",
      );
      net.applyGate.release();
      assert.equal((await aiOpen).status(), 200);
      await page.waitForTimeout(300);

      // Only then does the restore commit V1 to disk and answer 200.
      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      net.restoreGate.release();
      assert.equal((await restored).status(), 200);
      await waitTitle(page, V1_TITLE);
      await page.waitForTimeout(1_500);
      const title = await coverTitle(page);
      assert.equal(title.includes(V1_TITLE), true, `the committed restore must own the canvas: ${title}`);
      assert.equal(title.includes(AI_TITLE), false);
      const disk = fs.readFileSync(coverPath, "utf8");
      assert.equal(disk.includes(`text: ${V1_TITLE}\n`), true, "disk is on V1");
      assert.equal(disk.includes(AI_TITLE), false);

      // The canvas carries V1's revision, so the next edit is not refused as stale.
      const added = page.waitForResponse(
        (/** @type {any} */ res) => res.url().includes("/api/command") && res.request().method() === "POST",
      );
      await page.locator("#btn-rail-add").click();
      const addReply = await added;
      assert.equal(addReply.status(), 200, `新建页面 must not hit 409: ${await addReply.text()}`);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
