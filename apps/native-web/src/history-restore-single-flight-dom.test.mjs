import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  forceClick,
  heldLockHarness,
  replaceTitle,
  routeIdleSession,
  runtimeInfo,
  waitTitle,
} from "./testlib/held-lock-harness.mjs";

// A version restore is single flight: while Restore V1 is in flight no other version preview, restore or snapshot
// starts, so a second restore can never land after an edit made once the first one settled.
const V1_TITLE = "小米 YU7";
const V2_TITLE = "第二版标题";
const DRAFT_TITLE = "人工改过的标题";

/** @returns {{promise: Promise<void>, release: () => void}} */
function gate() {
  /** @type {() => void} */
  let release = () => {};
  const promise = new Promise((resolve) => (release = () => resolve(undefined)));
  return { promise, release };
}

/** @param {() => boolean | Promise<boolean>} done @param {any} page */
async function waitUntil(done, page) {
  const deadline = Date.now() + 8_000;
  while (!(await done()) && Date.now() < deadline) await page.waitForTimeout(20);
  return done();
}

/** @param {{ id: string }} version */
function label(version) {
  return String(version.id).toUpperCase();
}

/** @param {{ baseUrl: string }} harness @param {string} deckDir */
async function storeVersion(harness, deckDir) {
  const reply = await fetch(`${harness.baseUrl}/api/versions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: deckDir }),
  });
  assert.equal(reply.status, 200);
  return /** @type {{ id: string }} */ ((await reply.json()).version);
}

/** Count the editor's restore and snapshot writes. @param {any} page */
function countWrites(page) {
  const writes = { restore: 0, snapshot: 0, previews: /** @type {string[]} */ ([]) };
  page.on("request", (/** @type {any} */ req) => {
    const { pathname } = new URL(req.url());
    if (req.method() === "POST" && pathname === "/api/versions/restore") writes.restore += 1;
    if (req.method() === "POST" && pathname === "/api/versions") writes.snapshot += 1;
    if (req.method() === "GET" && pathname.startsWith("/api/versions/")) writes.previews.push(pathname);
  });
  return writes;
}

/** Hold every restore on `net.gate` until released. @param {any} page */
async function holdRestores(page) {
  const net = { held: false, gate: gate() };
  await page.route("**/api/versions/restore**", async (/** @type {any} */ route) => {
    net.held = true;
    await net.gate.promise;
    return route.continue();
  });
  return net;
}

/** @param {any} page */
function previewState(page) {
  return page.evaluate(() => ({
    shown: !document.getElementById("history-bar")?.hidden,
    readonly: document.getElementById("history-readonly")?.textContent || "",
    restoreDisabled: /** @type {HTMLButtonElement} */ (document.getElementById("history-restore")).disabled,
  }));
}

/** @param {any} page @param {{ id: string }} version */
async function openPreview(page, version) {
  await page.locator("#btn-versions").click();
  await page.locator(`.version-row[data-version-id="${version.id}"]`).click();
  await page.locator("#history-restore").waitFor({ state: "visible" });
  assert.equal(await waitUntil(async () => (await previewState(page)).readonly.includes(label(version)), page), true);
}

/** The cover title stored on disk. @param {string} deckDir */
function diskCover(deckDir) {
  return fs.readFileSync(path.join(deckDir, "pages", "1_cover.page"), "utf8");
}

describe("a version restore is single flight", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-restore-single-flight-");

  before(() => harness.start());
  after(() => harness.stop());

  /**
   * Store V1 and V2, move the draft past both and open the editor.
   * @param {string} name @param {(ctx: any) => Promise<void>} body
   */
  async function withDeck(name, body) {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck(name);
      const cover = path.join(deckDir, "pages", "1_cover.page");
      const v1 = await storeVersion(harness, deckDir);
      replaceTitle(cover, V1_TITLE, V2_TITLE);
      const v2 = await storeVersion(harness, deckDir);
      replaceTitle(cover, V2_TITLE, DRAFT_TITLE);
      const sessionId = `s-restore-single-flight-${name}`;
      await routeIdleSession(page, sessionId, deckDir);
      const writes = countWrites(page);
      await harness.openSession(page, deckDir, sessionId);
      await waitTitle(page, DRAFT_TITLE);
      await page.locator("#chat-close").click();
      await body({ page, deckDir, v1, v2, writes });
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  }

  it("while Restore V1 is in flight the version menu, a second restore and a snapshot stay locked", () =>
    withDeck("menu-locked", async ({ page, deckDir, v1, v2, writes }) => {
      await openPreview(page, v1);
      const net = await holdRestores(page);
      await page.locator("#history-restore").click();
      assert.equal(await waitUntil(() => net.held, page), true, "Restore V1 is held");
      assert.equal(await page.locator("#version-menu").isHidden(), true, "the restore closes the version menu");

      await page.locator("#btn-versions").click();
      const rows = page.locator("#versions-list .version-row");
      await rows.first().waitFor({ state: "visible" });
      const states = await rows.evaluateAll((/** @type {HTMLButtonElement[]} */ all) => all.map((row) => row.disabled));
      assert.ok(states.length >= 3, "the draft, V2 and V1 are listed");
      assert.deepEqual(
        states,
        states.map(() => true),
        "every version row is disabled during a restore",
      );
      assert.equal(await page.locator("#version-save").isDisabled(), true, "保存当前为新版本 is disabled");

      // Even a forced click opens no V2 preview and re-enables nothing.
      const previewsBefore = writes.previews.length;
      await forceClick(page, `#versions-list .version-row[data-version-id="${v2.id}"]`);
      await page.waitForTimeout(300);
      assert.equal(writes.previews.length, previewsBefore, "no V2 preview is requested");
      let state = await previewState(page);
      assert.equal(state.shown, true);
      assert.ok(state.readonly.includes(label(v1)), `the V1 preview stays: ${state.readonly}`);
      assert.equal(state.restoreDisabled, true, "恢复 stays disabled");

      await forceClick(page, "#version-save");
      await forceClick(page, "#history-restore");
      await page.waitForTimeout(300);
      assert.equal(writes.restore, 1, "no second restore is sent");
      assert.equal(writes.snapshot, 0, "no snapshot is sent during a restore");
      state = await previewState(page);
      assert.ok(state.readonly.includes(label(v1)));
      await page.keyboard.press("Escape");

      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      net.gate.release();
      assert.equal((await restored).status(), 200);
      await waitTitle(page, V1_TITLE);
      assert.equal(await waitUntil(async () => !(await previewState(page)).shown, page), true, "the preview closes");
      assert.ok(diskCover(deckDir).includes(V1_TITLE), "the disk is on restored V1");
      assert.equal(writes.restore, 1);

      // Once settled the menu is usable again: snapshot, edit, then restore V2.
      await page.locator("#btn-versions").click();
      await rows.first().waitFor({ state: "visible" });
      const after = await rows.evaluateAll((/** @type {HTMLButtonElement[]} */ all) => all.map((row) => row.disabled));
      assert.deepEqual(
        after,
        after.map(() => false),
        "every version row is enabled again",
      );
      assert.equal(await page.locator("#version-save").isEnabled(), true);
      const saved = page.waitForResponse(
        (/** @type {any} */ res) =>
          new URL(res.url()).pathname === "/api/versions" && res.request().method() === "POST",
      );
      await page.locator("#version-save").click();
      assert.equal((await saved).status(), 200, "a snapshot works after the restore");
      await page.keyboard.press("Escape");

      const pages = await page.locator("#rail .thumb").count();
      await page.locator("#btn-rail-add").click();
      assert.equal(await waitUntil(async () => (await page.locator("#rail .thumb").count()) === pages + 1, page), true);

      await openPreview(page, v2);
      const restoredV2 = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      await page.locator("#history-restore").click();
      assert.equal((await restoredV2).status(), 200);
      await waitTitle(page, V2_TITLE);
      assert.ok(diskCover(deckDir).includes(V2_TITLE), "a later restore works");
    }));

  it("a V2 preview requested before Restore V1 never lands on the restoring preview", () =>
    withDeck("preview-race", async ({ page, deckDir, v1, v2, writes }) => {
      await openPreview(page, v1);
      const v2Path = `/api/versions/${encodeURIComponent(v2.id)}`;
      const previewGate = gate();
      let previewHeld = false;
      await page.route(
        (/** @type {URL} */ url) => url.pathname === v2Path,
        async (/** @type {any} */ route) => {
          previewHeld = true;
          await previewGate.promise;
          return route.continue();
        },
      );
      await page.locator("#btn-versions").click();
      await page.locator(`.version-row[data-version-id="${v2.id}"]`).click();
      assert.equal(await waitUntil(() => previewHeld, page), true, "the V2 preview is loading");
      await page.keyboard.press("Escape");

      const net = await holdRestores(page);
      await page.locator("#history-restore").click();
      assert.equal(await waitUntil(() => net.held, page), true, "Restore V1 is held");

      const previewReply = page.waitForResponse((/** @type {any} */ res) => new URL(res.url()).pathname === v2Path);
      previewGate.release();
      assert.equal((await previewReply).status(), 200);
      await page.waitForTimeout(400);
      const state = await previewState(page);
      assert.ok(state.readonly.includes(label(v1)), `the V2 preview does not replace V1: ${state.readonly}`);
      assert.equal(state.restoreDisabled, true, "the late preview does not re-enable 恢复");

      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      net.gate.release();
      assert.equal((await restored).status(), 200);
      await waitTitle(page, V1_TITLE);
      assert.equal(await waitUntil(async () => !(await previewState(page)).shown, page), true);
      await page.waitForTimeout(400);
      assert.equal((await previewState(page)).shown, false, "the stale V2 preview never reopens");
      assert.ok(diskCover(deckDir).includes(V1_TITLE));
      assert.equal(writes.restore, 1);
    }));
});
