import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  actWhileVersionLoads,
  heldLockHarness,
  replaceTitle,
  routeIdleSession,
  runtimeInfo,
  waitTitle,
} from "./testlib/held-lock-harness.mjs";

// A read-only editor command (select) is a read, not a write: it must never take the canvas from a concurrent
// restore of V1, and a late select reply must never repaint the pre-restore deck or move the edit base back.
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

/**
 * Route an idle session; hold the restore request on `net.restoreGate`. With `holdSelect`, the first select reaches
 * the server at once but its reply is delivered only after `net.selectGate` opens.
 * @param {any} page @param {string} sessionId @param {string} deckDir @param {{ holdSelect?: boolean }} opts
 */
async function routeSession(page, sessionId, deckDir, opts) {
  const net = { restoreHeld: false, selectFetched: false, restoreGate: gate(), selectGate: gate() };
  await routeIdleSession(page, sessionId, deckDir);
  await page.route("**/api/versions/restore**", async (/** @type {any} */ route) => {
    net.restoreHeld = true;
    await net.restoreGate.promise;
    return route.continue();
  });
  await page.route("**/api/command**", async (/** @type {any} */ route) => {
    if (!opts.holdSelect || net.selectFetched || commandName(route.request()) !== "select") return route.fallback();
    // The server answers this select with the pre-restore deck; the browser only sees that reply later.
    const response = await route.fetch();
    net.selectFetched = true;
    await net.selectGate.promise;
    return route.fulfill({ response }).catch(() => undefined);
  });
  return net;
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

/** @param {any} page @param {string} cmd */
function commandReply(page, cmd) {
  return page.waitForResponse(
    (/** @type {any} */ res) =>
      res.url().includes("/api/command") && res.request().method() === "POST" && commandName(res.request()) === cmd,
  );
}

/**
 * Store V1, move the disk past it, open the editor, select on the canvas while the V1 preview is still loading
 * (a restore in flight keeps the preview, so the select must leave first), then click Restore V1 (held).
 * @param {ReturnType<typeof heldLockHarness>} harness @param {any} page @param {string} name
 * @param {{ holdSelect?: boolean }} opts
 */
async function restoreThenSelect(harness, page, name, opts) {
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
  replaceTitle(coverPath, V1_TITLE, HUMAN_TITLE);
  const sessionId = `s-read-order-${name}`;
  const net = await routeSession(page, sessionId, deckDir, opts);

  await harness.openSession(page, deckDir, sessionId);
  await waitTitle(page, HUMAN_TITLE);
  await page.locator("#chat-close").click();
  await actWhileVersionLoads(page, v1.id, async () => {
    const selected = opts.holdSelect ? null : commandReply(page, "select");
    // A held select is a single one, from a click on the empty area beside the page: an element click's second
    // select would leave after the restore and carry its revision, hiding a late reply that moved the edit base back.
    if (opts.holdSelect) {
      await page.keyboard.press("Escape");
      await page.locator("#version-menu").waitFor({ state: "hidden" });
      await page.locator("#viewport").click({ position: { x: 8, y: 8 } });
    } else await page.locator(`#slide .el[data-id="cover-title"]`).click();
    if (selected) assert.equal((await selected).status(), 200, "the select answers before the restore commits");
    else assert.equal(await waitUntil(() => net.selectFetched, page), true, "the select reached the server");
  });
  await page.locator("#history-restore").click();
  assert.equal(await waitUntil(() => net.restoreHeld, page), true, "the restore request is held");
  return { coverPath, net };
}

/** The canvas and the disk are on V1 and the next structural edit uses the restored revision. @param {any} page @param {string} coverPath */
async function assertOnV1AndEditable(page, coverPath) {
  await waitTitle(page, V1_TITLE);
  await page.waitForTimeout(1_500);
  const title = await coverTitle(page);
  assert.equal(title.includes(V1_TITLE), true, `the restored V1 must own the canvas: ${title}`);
  assert.equal(title.includes(HUMAN_TITLE), false);
  const disk = fs.readFileSync(coverPath, "utf8");
  assert.equal(disk.includes(`text: ${V1_TITLE}\n`), true, "disk is on V1");
  assert.equal(disk.includes(HUMAN_TITLE), false);
  const added = commandReply(page, "addPage");
  await page.locator("#btn-rail-add").click();
  const addReply = await added;
  assert.equal(addReply.status(), 200, `新建页面 must not hit 409: ${await addReply.text()}`);
}

describe("read-only editor commands never take the canvas from a restore", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-command-read-order-");

  before(() => harness.start());
  after(() => harness.stop());

  it("a select answered while Restore V1 is held does not drop the restore reply", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      const { coverPath, net } = await restoreThenSelect(harness, page, "select-first", {});
      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      net.restoreGate.release();
      assert.equal((await restored).status(), 200);
      await assertOnV1AndEditable(page, coverPath);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("a select reply that arrives after the restore committed does not repaint the older deck", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      const { coverPath, net } = await restoreThenSelect(harness, page, "select-late", { holdSelect: true });
      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      net.restoreGate.release();
      assert.equal((await restored).status(), 200);
      await waitTitle(page, V1_TITLE);

      // The select read the pre-restore deck; its reply lands only now.
      const lateSelect = commandReply(page, "select");
      net.selectGate.release();
      assert.equal((await lateSelect).status(), 200);
      await assertOnV1AndEditable(page, coverPath);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
