import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";

/** @typedef {{ json?: unknown; contentType?: string; body?: Uint8Array; status?: number }} MockFulfillOptions */
/** @typedef {{ request: () => { url: () => string }; fulfill: (options: MockFulfillOptions) => Promise<void> }} MockRoute */
/** @typedef {{ isVisible: () => Promise<boolean>; isHidden: () => Promise<boolean>; getAttribute: (name: string) => Promise<string | null>; evaluate: <T>(fn: (element: HTMLElement) => T) => Promise<T>; focus: () => Promise<void>; click: () => Promise<void>; fill: (value: string) => Promise<void> }} TestLocator */
/** @typedef {{ route: (url: string, handler: (route: MockRoute) => unknown) => Promise<void>; goto: (url: string, options?: Record<string, unknown>) => Promise<unknown>; waitForFunction: (predicate: () => unknown, argument?: unknown, options?: Record<string, unknown>) => Promise<unknown>; click: (selector: string) => Promise<void>; waitForSelector: (selector: string) => Promise<unknown>; locator: (selector: string) => TestLocator; keyboard: { press: (key: string) => Promise<void> }; mouse: { move: (x: number, y: number) => Promise<void>; down: () => Promise<void>; up: () => Promise<void>; click: (x: number, y: number) => Promise<void> }; evaluate: <T>(fn: () => T) => Promise<T>; setContent: (html: string) => Promise<void>; screenshot: (options: { path: string }) => Promise<unknown> }} TestPage */
/** @typedef {{ newPage: (options: { locale: string; viewport: { width: number; height: number } }) => Promise<TestPage>; close: () => Promise<void> }} TestBrowser */

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");

/** @param {string} project */
async function startServer(project) {
  /** @type {Promise<number>} */
  const portPromise = new Promise((resolve, reject) => {
    const p = net.createServer();
    p.listen(0, "127.0.0.1", () => {
      const address = p.address();
      if (address && typeof address !== "string") p.close(() => resolve(address.port));
      else p.close(() => reject(new Error("Server did not bind to a TCP port")));
    });
  });
  const port = await portPromise;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      OPEN_SLIDESTUDIO_PROJECT: project,
      SLIDESTUDIO_RETENTION_DAYS: "0",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, server };
}

/** @param {TestPage} page */
async function mockHubRoutes(page) {
  await page.route("**/plugins/**", (route) =>
    route.fulfill({ json: { ok: true, status: "signed-out", providers: [] } }),
  );
  await page.route("**/slides/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/slides/catalog") {
      return route.fulfill({
        json: {
          version: 1,
          hash: "a".repeat(64),
          formats: [
            { kind: "Slides", layout: "16:9" },
            { kind: "Slides", layout: "4:3" },
          ],
          styles: [],
        },
      });
    }
    if (pathname === "/slides/runtime") return route.fulfill({ json: { phase: "ready" } });
    if (pathname === "/slides/providers") return route.fulfill({ json: { providers: [] } });
    if (pathname === "/slides/tool-settings") return route.fulfill({ json: { settings: {} } });
    return route.fulfill({ json: { ok: true } });
  });
}

test("Hub browser DOM: backdrop drags, in-flight uploads, file-picker cancel, toast layering, and quick reopen", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-overlay-hub-edge-"));
  const { base, server } = await startServer(dir);
  /** @type {TestBrowser} */
  const browser = await launchPinnedChromium();
  try {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1280, height: 800 } });
    await mockHubRoutes(page);
    await page.route("**/api/attachments/demo", (route) =>
      route.fulfill({ status: 500, json: { error: "样例加入失败" } }),
    );
    // Never answered, so the upload stays in flight.
    let uploadStarted = false;
    await page.route("**/api/attachments/upload", () => {
      uploadStarted = true;
    });
    await page.goto(`${base}/hub.html`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-attach");
    const state = () =>
      page.evaluate(() => {
        const isOpen = (/** @type {string} */ id) =>
          /** @type {HTMLDialogElement} */ (document.getElementById(id)).matches(":modal:not([hidden])");
        return { modal: isOpen("attach-modal"), confirm: isOpen("attach-close-confirm") };
      });
    await page.click("#btn-attach");
    const box = await page
      .locator("#attach-modal-title")
      .evaluate((node) => ({ x: node.getBoundingClientRect().x + 5, y: node.getBoundingClientRect().y + 5 }));

    await page.mouse.move(box.x, box.y);
    await page.mouse.down();
    await page.mouse.move(5, 5);
    await page.mouse.up();
    assert.deepEqual(
      await state(),
      { modal: true, confirm: false },
      "a drag released on the backdrop keeps the dialog",
    );

    await page.evaluate(() =>
      document.getElementById("attach-modal-list")?.dispatchEvent(new Event("cancel", { bubbles: true })),
    );
    assert.deepEqual(await state(), { modal: true, confirm: false }, "a bubbled file-picker cancel keeps the dialog");

    await page.click("#btn-demo-ref");
    await page.waitForFunction(() => !document.getElementById("toast")?.hidden);
    assert.equal(
      await page.evaluate(() => {
        const toast = /** @type {HTMLElement} */ (document.getElementById("toast"));
        const rect = toast.getBoundingClientRect();
        return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === toast;
      }),
      true,
      "an error toast paints above the modal it belongs to",
    );

    await page.mouse.click(5, 5);
    assert.deepEqual(await state(), { modal: false, confirm: false }, "a plain backdrop click closes");

    // `close` is queued by the browser and lands after the reopen.
    await page.evaluate(() => {
      const opener = document.getElementById("btn-attach");
      opener?.click();
      document.getElementById("btn-attach-close")?.click();
      opener?.click();
      return new Promise((resolve) => setTimeout(resolve, 100));
    });
    assert.deepEqual(await state(), { modal: true, confirm: false }, "a late close event does not break the reopen");

    await page.evaluate(() => {
      const input = /** @type {HTMLInputElement} */ (document.getElementById("attach-file"));
      const files = new DataTransfer();
      files.items.add(new File(["x"], "slow.txt", { type: "text/plain" }));
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (let round = 0; round < 2; round++) {
      await page.keyboard.press("Escape");
      assert.deepEqual(await state(), { modal: true, confirm: true }, `round ${round + 1}: never skip confirmation`);
      await page.keyboard.press("Escape");
      assert.deepEqual(await state(), { modal: true, confirm: false });
      assert.equal(await page.evaluate(() => document.activeElement?.id), "btn-attach-close");
      assert.equal(await page.locator("#attach-modal #ui-tooltip").isVisible(), true);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#ui-tooltip").isHidden(), true);
      assert.deepEqual(await state(), { modal: true, confirm: false }, "only the restored close button's tip closes");
    }
    assert.equal(
      await page.evaluate(() => Boolean(document.getElementById("attach-modal")?.contains(document.activeElement))),
      true,
    );
    await page.keyboard.press("Escape");
    assert.equal(uploadStarted, true, "the upload is still intercepted");
    assert.deepEqual(await state(), { modal: true, confirm: true });
    await page.click("#btn-attach-confirm");
    assert.deepEqual(await state(), { modal: false, confirm: false });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "btn-attach");
  } finally {
    await browser.close();
    server.kill("SIGTERM");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Hub browser DOM: native dialogs, nested confirm, menus, style popover, settings view switch, and toast live region", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-overlay-hub-"));
  const { base, server } = await startServer(dir);
  /** @type {TestBrowser} */
  const browser = await launchPinnedChromium();
  try {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1280, height: 800 } });
    await mockHubRoutes(page);
    await page.goto(`${base}/hub.html`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-attach");

    // 1. Toast live region semantics.
    assert.equal(await page.locator("#toast").getAttribute("role"), "status");
    assert.equal(await page.locator("#toast").getAttribute("aria-live"), "polite");

    // 2. #attach-modal is a native <dialog> with aria-labelledby, traps focus, closes on Escape, restores focus.
    const attachMeta = await page.evaluate(() => {
      const dlg = document.getElementById("attach-modal");
      const titleId = dlg?.getAttribute("aria-labelledby") || "";
      return {
        tagName: dlg?.tagName,
        titleId,
        titleText: titleId ? document.getElementById(titleId)?.textContent?.trim() : "",
      };
    });
    assert.equal(attachMeta.tagName, "DIALOG");
    assert.equal(attachMeta.titleId, "attach-modal-title");
    assert.ok(attachMeta.titleText && attachMeta.titleText.length > 0);

    await page.locator("#btn-attach").focus();
    await page.click("#btn-attach");
    assert.equal(
      await page.evaluate(() => {
        const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("attach-modal"));
        return Boolean(dlg?.open && dlg.contains(document.activeElement));
      }),
      true,
      "opening #attach-modal must call showModal() and move focus inside",
    );

    // Tab stays inside #attach-modal.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() =>
        Boolean(document.getElementById("attach-modal")?.contains(document.activeElement)),
      );
      assert.equal(inside, true, `Tab #${i + 1} must remain trapped inside #attach-modal`);
    }

    await page.keyboard.press("Escape");
    const afterEscape = await page.evaluate(() => {
      const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("attach-modal"));
      return { open: Boolean(dlg?.open), hidden: Boolean(dlg?.hidden), activeId: document.activeElement?.id };
    });
    assert.deepEqual(afterEscape, { open: false, hidden: true, activeId: "btn-attach" });

    // 3. Layout menu: aria-haspopup, aria-controls, aria-expanded, focus inside, Escape restores trigger.
    assert.equal(await page.locator("#btn-layout").getAttribute("aria-haspopup"), "menu");
    assert.equal(await page.locator("#btn-layout").getAttribute("aria-controls"), "layout-menu");
    assert.equal(await page.locator("#btn-layout").getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#layout-menu").getAttribute("role"), "menu");

    await page.locator("#btn-layout").focus();
    await page.click("#btn-layout");
    assert.equal(await page.locator("#btn-layout").getAttribute("aria-expanded"), "true");
    assert.equal(
      await page.evaluate(() => Boolean(document.getElementById("layout-menu")?.contains(document.activeElement))),
      true,
    );
    assert.equal(await page.locator("#ui-tooltip").isVisible(), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#ui-tooltip").isHidden(), true);
    assert.equal(await page.locator("#layout-menu").isVisible(), true);
    assert.equal(await page.locator('#layout-menu :focus > [data-layout="Adaptive"]').isVisible(), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#layout-menu").isHidden(), true);
    assert.equal(await page.locator("#btn-layout").getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "btn-layout");

    // 4. Kind menu attributes & keyboard behavior.
    assert.equal(await page.locator("#btn-kind").getAttribute("aria-haspopup"), "menu");
    assert.equal(await page.locator("#btn-kind").getAttribute("aria-controls"), "kind-menu");
    assert.equal(await page.locator("#btn-kind").getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#kind-menu").getAttribute("role"), "menu");

    // 5. Style popover: role="dialog", aria-labelledby, aria-expanded, focus inside, Escape restores #style-chip.
    assert.equal(await page.locator("#style-pop").getAttribute("role"), "dialog");
    assert.equal(await page.locator("#style-pop").getAttribute("aria-labelledby"), "style-pop-title");
    await page.locator("#style-chip").focus();
    await page.click("#style-chip");
    assert.equal(await page.locator("#style-chip").getAttribute("aria-expanded"), "true");
    assert.equal(
      await page.evaluate(() => Boolean(document.getElementById("style-pop")?.contains(document.activeElement))),
      true,
    );
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#style-pop").isHidden(), true);
    assert.equal(await page.locator("#style-chip").getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "style-chip");

    // 6. showSettings(true) and showSettings(false) focus transfer.
    await page.locator("#btn-settings").focus();
    await page.click("#btn-settings");
    const inSettings = await page.evaluate(() => ({
      settingsVisible: !document.getElementById("settings-screen")?.hidden,
      activeInsideSettings: Boolean(document.getElementById("settings-screen")?.contains(document.activeElement)),
      isBody: document.activeElement === document.body,
    }));
    assert.deepEqual(inSettings, { settingsVisible: true, activeInsideSettings: true, isBody: false });

    await page.click("#btn-settings-back");
    const afterSettings = await page.evaluate(() => ({
      settingsHidden: Boolean(document.getElementById("settings-screen")?.hidden),
      activeId: document.activeElement?.id,
    }));
    assert.deepEqual(afterSettings, { settingsHidden: true, activeId: "btn-settings" });

    // 7. #dsh-goto-modal is a native <dialog> with aria-labelledby.
    const gotoMeta = await page.evaluate(() => {
      const dlg = document.getElementById("dsh-goto-modal");
      return { tagName: dlg?.tagName, labelledBy: dlg?.getAttribute("aria-labelledby") };
    });
    assert.deepEqual(gotoMeta, { tagName: "DIALOG", labelledBy: "dsh-goto-title" });
  } finally {
    await browser.close();
    server.kill("SIGTERM");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Editor browser DOM: #export-dialog and #chart-overlay native dialog semantics, Escape dismissal, and focus restore", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oss-overlay-editor-"));
  fs.mkdirSync(path.join(dir, "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "deck.pptd"),
    JSON.stringify({ version: "v2", title: "Overlay Deck", size: [960, 540], theme: {}, pages: ["pages/01.page"] }),
  );
  fs.writeFileSync(
    path.join(dir, "pages/01.page"),
    JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: "chart-1",
          elementType: "chart",
          bounds: [80, 90, 520, 320],
          data: {
            cols: ["Quarter", "Revenue"],
            rows: [
              ["Q1", 120],
              ["Q2", 180],
            ],
          },
          series: [{ type: "bar", name: "Revenue", encode: { x: "Quarter", y: "Revenue" } }],
        },
      ],
    }),
  );
  const { base, server } = await startServer(dir);
  /** @type {TestBrowser} */
  const browser = await launchPinnedChromium();
  try {
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/index.html?project=${encodeURIComponent(dir)}`, { waitUntil: "networkidle" });
    await page.waitForSelector("#btn-export");

    // 1. #export-dialog exposes aria-labelledby and restores focus to #btn-export on Escape.
    const exportMeta = await page.evaluate(() => {
      const dlg = document.getElementById("export-dialog");
      const titleId = dlg?.getAttribute("aria-labelledby") || "";
      return {
        tagName: dlg?.tagName,
        titleId,
        titleText: titleId ? document.getElementById(titleId)?.textContent?.trim() : "",
      };
    });
    assert.equal(exportMeta.tagName, "DIALOG");
    assert.equal(exportMeta.titleId, "export-dialog-title");
    assert.ok(exportMeta.titleText && exportMeta.titleText.length > 0);

    await page.locator("#btn-export").focus();
    await page.click("#btn-export");
    await page.waitForFunction(() => {
      const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("export-dialog"));
      return Boolean(dlg?.open);
    });
    await page.keyboard.press("Escape");
    const afterExportEsc = await page.evaluate(() => {
      const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("export-dialog"));
      return { open: Boolean(dlg?.open), activeId: document.activeElement?.id };
    });
    assert.deepEqual(afterExportEsc, { open: false, activeId: "btn-export" });

    // 2. #chart-overlay is a native <dialog> with aria-labelledby, opens via showModal(), and closes on Escape.
    const chartMeta = await page.evaluate(() => {
      const dlg = document.getElementById("chart-overlay");
      const titleId = dlg?.getAttribute("aria-labelledby") || "";
      return {
        tagName: dlg?.tagName,
        titleId,
        titleText: titleId ? document.getElementById(titleId)?.textContent?.trim() : "",
      };
    });
    assert.equal(chartMeta.tagName, "DIALOG");
    assert.equal(chartMeta.titleId, "chart-overlay-title");
    assert.ok(chartMeta.titleText && chartMeta.titleText.length > 0);

    await page.click('#slide .el[data-id="chart-1"]');
    await page.waitForFunction(() => document.getElementById("property-panel")?.dataset.inspectorType === "chart");
    await page.evaluate(() => {
      const panel = document.getElementById("property-panel");
      if (panel?.classList.contains("is-collapsed") || document.getElementById("ctx-bar")?.hidden) {
        document.getElementById("property-toggle")?.click();
      }
    });
    await page.waitForSelector('#ctx-bar [data-control="element.chart.data.set"]');
    await page.click('#ctx-bar [data-control="element.chart.data.set"]');
    await page.waitForFunction(() => {
      const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("chart-overlay"));
      return Boolean(dlg?.open && !dlg.hidden && dlg.contains(document.activeElement));
    });
    const value = page.locator("#chart-grid tr:nth-child(2) td:nth-of-type(2) input");
    const chartFits = await page.evaluate(() => {
      const rect = /** @type {HTMLElement} */ (document.getElementById("chart-overlay")).getBoundingClientRect();
      return rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    });
    assert.equal(chartFits, true);
    await value.fill("bad");
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press("Escape");
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
      assert.equal(
        await page.evaluate(() => document.getElementById("chart-overlay")?.matches(":modal:not([hidden])")),
        true,
        "an invalid draft keeps the dialog open on every Escape",
      );
    }
    await value.fill("240");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("chart-overlay")?.hidden);
    const afterChartEsc = await page.evaluate(() => {
      const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("chart-overlay"));
      return {
        open: Boolean(dlg?.open),
        hidden: Boolean(dlg?.hidden),
        focusRestored: document.activeElement?.getAttribute("data-control"),
      };
    });
    assert.deepEqual(afterChartEsc, { open: false, hidden: true, focusRestored: "element.chart.data.set" });
  } finally {
    await browser.close();
    server.kill("SIGTERM");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
