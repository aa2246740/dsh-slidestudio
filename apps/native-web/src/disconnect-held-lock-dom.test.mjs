import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  heldLockHarness,
  notesDisabled,
  replaceTitle,
  routeHeldBatch,
  runtimeInfo,
  sendBatchUntilOffline,
  waitTitle,
} from "./testlib/held-lock-harness.mjs";

// A comment batch whose rollback failed holds its lock across a reconnect; settling it must survive a transient
// failure and must repaint the edits that already reached disk.
const DISK_TITLE = "磁盘上的新标题";

describe("held comment batch lock settles after reconnect", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-held-lock-");
  const freshDeck = harness.freshDeck;
  const openSession = harness.openSession;

  before(() => harness.start());
  after(() => harness.stop());

  it("a transient 503 on batch/cancel keeps slow-polling until a later cancel settles the lock", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = freshDeck("transient");
      const sessionId = "s-held-transient";
      const net = await routeHeldBatch(page, sessionId, deckDir, (n) => (n === 1 ? 503 : 200));
      await openSession(page, deckDir, sessionId);
      const reconnectBtn = await sendBatchUntilOffline(page);
      assert.equal(net.cancels, 0, "nothing is settled while the service is unreachable");

      net.down = false;
      await reconnectBtn.click();
      await page.waitForFunction(
        () => !(/** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled),
        null,
        { timeout: 8_000 },
      );
      assert.equal(net.cancels, 2, "the failed cancel was retried by the next slow poll, then stopped");
      assert.equal(await reconnectBtn.isVisible(), false);
      const settledCancels = net.cancels;
      await page.waitForTimeout(300);
      assert.equal(net.cancels, settledCancels, "no further cancels once the lock is settled");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("a settled cancel reopens the project so edits already on disk reach the canvas", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = freshDeck("reopen");
      const sessionId = "s-held-reopen";
      const coverPath = path.join(deckDir, "pages", "1_cover.page");
      // The Agent's edit reached disk just before the service went away.
      const writeDiskEdit = () =>
        fs.writeFileSync(
          coverPath,
          fs.readFileSync(coverPath, "utf8").replace("text: 小米 YU7\n", `text: ${DISK_TITLE}\n`),
        );
      const net = await routeHeldBatch(page, sessionId, deckDir, () => 200, writeDiskEdit);
      await openSession(page, deckDir, sessionId);
      const title = page.locator(`#slide .el[data-id="cover-title"]`);
      assert.equal((await title.innerText()).includes(DISK_TITLE), false);
      const reconnectBtn = await sendBatchUntilOffline(page);
      assert.ok(fs.readFileSync(coverPath, "utf8").includes(DISK_TITLE));

      net.down = false;
      await reconnectBtn.click();
      await page.waitForFunction(
        () => !(/** @type {HTMLTextAreaElement | null} */ (document.getElementById("notes-text"))?.disabled),
      );
      await page.waitForFunction(
        (/** @type {string} */ text) =>
          document.querySelector(`#slide .el[data-id="cover-title"]`)?.textContent?.includes(text),
        DISK_TITLE,
        { timeout: 8_000 },
      );
      assert.equal(net.cancels, 1);
      assert.ok(net.opensAfterSettle >= 1, `/api/open ran after the lock settled (${net.opensAfterSettle})`);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
  it("a late post-unlock /api/open never puts an older snapshot back over a newer reopen", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = freshDeck("late-open");
      const coverPath = path.join(deckDir, "pages", "1_cover.page");
      const sessionId = "s-held-late-open";
      const net = await routeHeldBatch(
        page,
        sessionId,
        deckDir,
        () => 200,
        () => replaceTitle(coverPath, "小米 YU7", "STALE-SNAPSHOT-A"),
      );
      /** @type {() => void} */
      let diskAdvancedDone = () => {};
      const diskAdvanced = new Promise((resolve) => (diskAdvancedDone = () => resolve(undefined)));
      /** @type {() => void} */
      let newerOpenDone = () => {};
      const newerOpen = new Promise((resolve) => (newerOpenDone = () => resolve(undefined)));
      /** @type {() => void} */
      let releaseLate = () => {};
      const lateReleased = new Promise((resolve) => (releaseLate = () => resolve(undefined)));
      net.onSettledOpen = async (route, n) => {
        if (n > 1) await diskAdvanced;
        const response = await route.fetch();
        if (n === 1) {
          // The unlock's reopen reads snapshot A, then the disk moves on to B before its reply lands.
          replaceTitle(coverPath, "STALE-SNAPSHOT-A", "LATEST-DISK-B");
          diskAdvancedDone();
          await newerOpen;
          await lateReleased;
        }
        await route.fulfill({ response });
        if (n > 1) newerOpenDone();
      };
      await openSession(page, deckDir, sessionId);
      const reconnectBtn = await sendBatchUntilOffline(page);

      net.down = false;
      await reconnectBtn.click();
      await waitTitle(page, "LATEST-DISK-B");
      releaseLate();
      await page.waitForTimeout(400);
      const title = await page.locator(`#slide .el[data-id="cover-title"]`).innerText();
      assert.equal(title.includes("LATEST-DISK-B"), true, `the late snapshot must not win: ${title}`);
      assert.equal(net.cancels, 1);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });

  it("a 503 on the first post-unlock /api/open keeps slow-polling until a reopen shows the disk", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = freshDeck("open-503");
      const coverPath = path.join(deckDir, "pages", "1_cover.page");
      const sessionId = "s-held-open-503";
      const net = await routeHeldBatch(
        page,
        sessionId,
        deckDir,
        () => 200,
        () => replaceTitle(coverPath, "小米 YU7", DISK_TITLE),
      );
      net.onSettledOpen = (route, n) =>
        n === 1 ? route.fulfill({ status: 503, json: { error: "unavailable" } }) : route.fallback();
      await openSession(page, deckDir, sessionId);
      const reconnectBtn = await sendBatchUntilOffline(page);

      net.down = false;
      await reconnectBtn.click();
      await waitTitle(page, DISK_TITLE);
      assert.ok(net.opensAfterSettle >= 2, `the failed reopen was retried (${net.opensAfterSettle})`);
      assert.equal(await notesDisabled(page), false, "the settled lock lifted the write lock");
      const opens = net.opensAfterSettle;
      await page.waitForTimeout(300);
      assert.equal(net.opensAfterSettle, opens, "no further reopens once the canvas shows the disk");
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
