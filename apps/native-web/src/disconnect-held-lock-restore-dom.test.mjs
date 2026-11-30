import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  accelerateBackoff,
  heldLockHarness,
  replaceTitle,
  routeHeldBatch,
  runtimeInfo,
  sendBatchUntilOffline,
  waitTitle,
} from "./testlib/held-lock-harness.mjs";

// A manual version restore owns the canvas: post-unlock /api/open replies still in flight from before it must never
// repaint the pre-restore deck over the restored one.
const V1_TITLE = "小米 YU7";
const DISK_TITLE = "恢复前的磁盘标题";

describe("manual restore after a held comment batch lock", { skip: !runtimeInfo.ready }, () => {
  const harness = heldLockHarness("openslides-held-restore-");

  before(() => harness.start());
  after(() => harness.stop());

  it("held post-unlock /api/open replies released after restoring V1 leave the canvas on V1", async () => {
    const page = await harness.browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    /** @type {string[]} */
    const pageErrors = [];
    page.on("pageerror", (/** @type {Error} */ err) => pageErrors.push(err.message));
    try {
      await accelerateBackoff(page, 40);
      const deckDir = harness.freshDeck("restore");
      const coverPath = path.join(deckDir, "pages", "1_cover.page");
      const sessionId = "s-held-restore";
      const net = await routeHeldBatch(
        page,
        sessionId,
        deckDir,
        () => 200,
        () => replaceTitle(coverPath, V1_TITLE, DISK_TITLE),
      );
      // The real restore runs on disk; only the AI snapshot POST stays stubbed.
      await page.route("**/api/versions/restore**", (/** @type {any} */ route) => route.continue());
      /** @type {() => void} */
      let releaseHeld = () => {};
      const heldReleased = new Promise((resolve) => (releaseHeld = () => resolve(undefined)));
      let heldOpens = 0;
      net.onSettledOpen = async (route, n) => {
        if (n > 2) return route.fallback();
        // Read the pre-restore disk now, deliver it only after the restore.
        const response = await route.fetch();
        heldOpens += 1;
        await heldReleased;
        await route.fulfill({ response }).catch(() => undefined);
      };
      const created = await fetch(`${harness.baseUrl}/api/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: deckDir }),
      });
      assert.equal(created.status, 200, "V1 is stored before the editor opens");
      const v1 = (await created.json()).version;
      assert.ok(v1?.id, "the stored V1 has an id");

      await harness.openSession(page, deckDir, sessionId);
      const reconnectBtn = await sendBatchUntilOffline(page);
      assert.ok(fs.readFileSync(coverPath, "utf8").includes(DISK_TITLE));
      net.down = false;
      await reconnectBtn.click();
      const holdDeadline = Date.now() + 8_000;
      while (heldOpens < 2 && Date.now() < holdDeadline) await page.waitForTimeout(50);
      assert.equal(heldOpens, 2, "both post-unlock /api/open replies are held");

      await page.locator("#chat-close").click();
      await page.locator("#btn-versions").click();
      await page.locator(`.version-row[data-version-id="${v1.id}"]`).click();
      const restore = page.locator("#history-restore");
      await restore.waitFor({ state: "visible" });
      const restored = page.waitForResponse((/** @type {any} */ res) => res.url().includes("/api/versions/restore"));
      await restore.click();
      assert.equal((await restored).status(), 200);
      await waitTitle(page, V1_TITLE);

      releaseHeld();
      await page.waitForTimeout(4_500);
      const title = await page.locator(`#slide .el[data-id="cover-title"]`).innerText();
      assert.equal(title.includes(V1_TITLE), true, `the held pre-restore open must not win: ${title}`);
      assert.equal(title.includes(DISK_TITLE), false);
      const disk = fs.readFileSync(coverPath, "utf8");
      assert.equal(disk.includes(`text: ${V1_TITLE}\n`), true, "disk stays on V1");
      assert.equal(disk.includes(DISK_TITLE), false);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  });
});
