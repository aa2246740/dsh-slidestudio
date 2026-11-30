import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  actWhileVersionLoads,
  forceClick,
  heldLockHarness,
  replaceTitle,
  routeIdleSession,
  runtimeInfo,
  waitTitle,
} from "./testlib/held-lock-harness.mjs";

// Two writes race: Restore V1 and 新建页面. The server's commit clock (serverEpoch, commitSeq) decides which one
// owns the canvas — the later disk commit — whatever order the browser sent the requests or received the replies.
const V1_TITLE = "小米 YU7";
const HUMAN_TITLE = "人工改过的标题";

/** @returns {{promise: Promise<void>, release: () => void}} */
function gate() {
  /** @type {() => void} */
  let release = () => {};
  const promise = new Promise((resolve) => (release = () => resolve(undefined)));
  return { promise, release };
}

/** @param {any} request */
function commandName(request) {
  try {
    return String(request.postDataJSON()?.cmd || "");
  } catch {
    return "";
  }
}

/** @param {() => boolean | Promise<boolean>} done @param {any} page */
async function waitUntil(done, page) {
  const deadline = Date.now() + 8_000;
  while (!(await done()) && Date.now() < deadline) await page.waitForTimeout(20);
  return done();
}

/** @param {any} page @returns {Promise<number>} */
function railCount(page) {
  return page.locator("#rail .thumb").count();
}

/** @param {any} page @param {string} cmd */
function commandReply(page, cmd) {
  return page.waitForResponse(
    (/** @type {any} */ res) =>
      res.url().includes("/api/command") && res.request().method() === "POST" && commandName(res.request()) === cmd,
  );
}

/**
 * Route the restore (held on `net.restoreGate` when `holdRestore`) and the first addPage. `holdAdd: "send"` keeps
 * that addPage away from the server until `net.addGate` opens; `holdAdd: "reply"` lets it commit at once but
 * delivers its reply only after `net.addGate` opens.
 * @param {any} page @param {string} sessionId @param {string} deckDir
 * @param {{ holdAdd: "send" | "reply", holdRestore?: boolean }} opts
 */
async function routeRace(page, sessionId, deckDir, opts) {
  const net = { restoreHeld: false, addSeen: false, addFetched: false, restoreGate: gate(), addGate: gate() };
  if (!opts.holdRestore) net.restoreGate.release();
  await routeIdleSession(page, sessionId, deckDir);
  await page.route("**/api/versions/restore**", async (/** @type {any} */ route) => {
    net.restoreHeld = true;
    await net.restoreGate.promise;
    return route.continue();
  });
  await page.route("**/api/command**", async (/** @type {any} */ route) => {
    if (net.addSeen || commandName(route.request()) !== "addPage") return route.fallback();
    net.addSeen = true;
    if (opts.holdAdd === "send") {
      await net.addGate.promise;
      return route.continue();
    }
    const response = await route.fetch();
    net.addFetched = true;
    await net.addGate.promise;
    return route.fulfill({ response }).catch(() => undefined);
  });
  return net;
}

/**
 * Store V1, move the disk past it, open the editor and click 新建页面 while the V1 preview is still loading, so the
 * addPage is in flight when Restore V1 is clicked. `beforePreview` runs once the addPage left (e.g. a restart).
 * @param {ReturnType<typeof heldLockHarness>} harness @param {any} page @param {string} name
 * @param {{ holdAdd: "send" | "reply", holdRestore?: boolean, beforePreview?: () => Promise<void> }} opts
 */
async function addPageThenRestoreV1(harness, page, name, opts) {
  await accelerateBackoff(page, 40);
  const deckDir = harness.freshDeck(name);
  const created = await fetch(`${harness.baseUrl}/api/versions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: deckDir }),
  });
  assert.equal(created.status, 200, "V1 is stored before the editor opens");
  const v1 = (await created.json()).version;
  replaceTitle(path.join(deckDir, "pages", "1_cover.page"), V1_TITLE, HUMAN_TITLE);
  const sessionId = `s-commit-clock-${name}`;
  const net = await routeRace(page, sessionId, deckDir, opts);

  await harness.openSession(page, deckDir, sessionId);
  await waitTitle(page, HUMAN_TITLE);
  const basePages = await railCount(page);
  assert.ok(basePages > 1, "the fixture deck has several pages");
  await page.locator("#chat-close").click();
  await actWhileVersionLoads(page, v1.id, async () => {
    await page.locator("#btn-rail-add").click();
    const left = () => (opts.holdAdd === "send" ? net.addSeen : net.addFetched);
    assert.equal(await waitUntil(left, page), true, "新建页面 left before the preview opened");
    await opts.beforePreview?.();
  });
  await page.locator("#history-restore").click();
  if (opts.holdRestore) assert.equal(await waitUntil(() => net.restoreHeld, page), true, "the restore is held");
  return { deckDir, net, basePages };
}

/** Whether the read-only history preview is still shown. @param {any} page */
function inHistoryPreview(page) {
  return page.evaluate(() => !document.getElementById("history-bar")?.hidden);
}

/**
 * Page count of the deck on disk, read by a separate tab session of the server.
 * @param {{ baseUrl: string }} harness @param {string} deckDir
 */
async function diskPages(harness, deckDir) {
  const query = `project=${encodeURIComponent(deckDir)}&tab=disk-probe`;
  const reply = await fetch(`${harness.baseUrl}/api/model?${query}`);
  return Number((await reply.json()).model.pageCount);
}

/**
 * The canvas and the disk both hold restored V1; the next 新建页面 lands on the restored revision (no 409).
 * @param {{ baseUrl: string }} harness @param {any} page @param {string} deckDir @param {number} basePages
 */
async function assertOnV1ThenAdd(harness, page, deckDir, basePages) {
  await waitTitle(page, V1_TITLE);
  assert.equal(await waitUntil(async () => (await railCount(page)) === basePages, page), true);
  await page.waitForTimeout(1_200);
  assert.equal(await railCount(page), basePages, "the canvas stays on restored V1");
  assert.equal((await page.locator(`#slide .el[data-id="cover-title"]`).innerText()).includes(V1_TITLE), true);
  assert.equal(await diskPages(harness, deckDir), basePages, "the disk is on restored V1");

  const added = commandReply(page, "addPage");
  await page.locator("#btn-rail-add").click();
  const addReply = await added;
  assert.equal(addReply.status(), 200, `新建页面 must not hit 409: ${await addReply.text()}`);
  assert.equal(await waitUntil(async () => (await railCount(page)) === basePages + 1, page), true);
  assert.equal(await diskPages(harness, deckDir), basePages + 1);
}

describe("the server commit clock orders a restore against a concurrent edit", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-commit-clock-");

  before(() => harness.start());
  after(() => harness.stop());

  /** @param {(page: any) => Promise<void>} body */
  async function withPage(body) {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await body(page);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  }

  it("a restore sent first but committed after 新建页面 owns the canvas; the preview stays until it settles", () =>
    withPage(async (page) => {
      const { deckDir, net, basePages } = await addPageThenRestoreV1(harness, page, "restore-commits-last", {
        holdAdd: "send",
        holdRestore: true,
      });
      const added = commandReply(page, "addPage");
      net.addGate.release();
      assert.equal((await added).status(), 200, "新建页面 commits while the restore is held");
      assert.equal(await diskPages(harness, deckDir), basePages + 1);

      // While the restore is in flight neither 回到最新 nor the version menu's current draft leaves the preview.
      assert.equal(await page.locator("#history-back").isDisabled(), true);
      await page.locator("#btn-versions").click();
      const currentDraft = page.locator("#versions-list .version-row.is-current");
      await currentDraft.first().waitFor({ state: "visible" });
      assert.equal(await currentDraft.first().isDisabled(), true, "当前稿 is disabled during a restore");
      await forceClick(page, "#versions-list .version-row.is-current");
      await forceClick(page, "#history-back");
      await page.waitForTimeout(200);
      assert.equal(await inHistoryPreview(page), true, "the preview stays while the restore is in flight");
      await page.keyboard.press("Escape");

      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      net.restoreGate.release();
      assert.equal((await restored).status(), 200);
      await assertOnV1ThenAdd(harness, page, deckDir, basePages);
      assert.equal(await inHistoryPreview(page), false, "the settled restore leaves the preview");
    }));

  it("a 新建页面 reply delivered after a later restore commit never repaints its older deck", () =>
    withPage(async (page) => {
      const { deckDir, net, basePages } = await addPageThenRestoreV1(harness, page, "add-reply-late", {
        holdAdd: "reply",
      });
      // 新建页面 committed before the restore was clicked; Restore V1 committed after it and owns the canvas.
      await waitTitle(page, V1_TITLE);

      // The addPage reply carries the earlier commit; it reaches the browser only now.
      const lateAdd = commandReply(page, "addPage");
      net.addGate.release();
      assert.equal((await lateAdd).status(), 200);
      await assertOnV1ThenAdd(harness, page, deckDir, basePages);
    }));

  it("a 新建页面 reply from the process a restart replaced never repaints the restored deck", () =>
    withPage(async (page) => {
      // The addPage commits on the old process (epoch A); its reply is held while the editor really restarts.
      const { deckDir, net, basePages } = await addPageThenRestoreV1(harness, page, "add-reply-old-epoch", {
        holdAdd: "reply",
        beforePreview: () => harness.restartServer(),
      });
      // Restore V1 committed on the new process (epoch B) and owns the canvas.
      await waitTitle(page, V1_TITLE);
      assert.equal(await diskPages(harness, deckDir), basePages);

      const lateAdd = commandReply(page, "addPage");
      net.addGate.release();
      assert.equal((await lateAdd).status(), 200, "the retired process answered 200");
      await assertOnV1ThenAdd(harness, page, deckDir, basePages);
    }));
});
