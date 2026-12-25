import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import {
  closeDisclosureSurface,
  closeModalDialog,
  openDisclosureSurface,
  openModalDialog,
  transferViewFocus,
} from "../public/overlay-manager.js";
import { installDom, required } from "./attachment-dom-harness.test.mjs";

/** @typedef {{ json?: unknown; contentType?: string; body?: Uint8Array; status?: number }} MockFulfillOptions */
/** @typedef {{ request: () => { url: () => string }; fulfill: (options: MockFulfillOptions) => Promise<void> }} MockRoute */
/** @typedef {{ isVisible: () => Promise<boolean>; isHidden: () => Promise<boolean>; getAttribute: (name: string) => Promise<string | null>; evaluate: <T>(fn: (element: HTMLElement) => T) => Promise<T>; focus: () => Promise<void>; click: () => Promise<void> }} TestLocator */
/** @typedef {{ route: (url: string, handler: (route: MockRoute) => unknown) => Promise<void>; goto: (url: string, options?: Record<string, unknown>) => Promise<unknown>; waitForFunction: (predicate: () => unknown, argument?: unknown, options?: Record<string, unknown>) => Promise<unknown>; click: (selector: string) => Promise<void>; waitForSelector: (selector: string) => Promise<unknown>; locator: (selector: string) => TestLocator; keyboard: { press: (key: string) => Promise<void> }; evaluate: <T>(fn: () => T) => Promise<T>; setContent: (html: string) => Promise<void>; screenshot: (options: { path: string }) => Promise<unknown> }} TestPage */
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

test("overlay-manager unit: modal focus movement, Tab trap, nested confirmation, disclosure, and view switch", async () => {
  const env = installDom(`
    <main id="home">
      <button id="open-parent" type="button" aria-haspopup="dialog" aria-expanded="false">Open</button>
      <button id="open-menu" type="button" aria-haspopup="menu" aria-controls="menu" aria-expanded="false">Menu</button>
      <div id="menu" role="menu" hidden>
        <button id="menu-item-1" type="button" role="menuitem">One</button>
        <button id="menu-item-2" type="button" role="menuitem">Two</button>
      </div>
      <button id="open-settings" type="button">Settings</button>
    </main>
    <section id="settings" hidden>
      <h1 id="settings-title" tabindex="-1">Settings</h1>
      <button id="settings-back" type="button">Back</button>
    </section>
    <dialog id="parent-dialog" aria-labelledby="parent-title" hidden>
      <h2 id="parent-title">Parent</h2>
      <button id="parent-first" type="button">First</button>
      <button id="parent-last" type="button">Last</button>
    </dialog>
    <dialog id="child-dialog" aria-labelledby="child-title" hidden>
      <h2 id="child-title">Confirm</h2>
      <button id="child-cancel" type="button">Cancel</button>
      <button id="child-ok" type="button">OK</button>
    </dialog>
  `);
  try {
    const trigger = required("open-parent");
    const parent = required("parent-dialog");
    const child = required("child-dialog");
    trigger.focus();

    openModalDialog(parent, { trigger });
    assert.equal(parent.hidden, false);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(document.activeElement, required("parent-first"));

    // Tab wrap inside parent dialog.
    required("parent-last").focus();
    parent.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    assert.equal(document.activeElement, required("parent-first"));
    parent.dispatchEvent(
      new env.win.KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
    );
    assert.equal(document.activeElement, required("parent-last"));

    // Nested confirmation dialog: Escape closes only child and restores focus inside parent.
    openModalDialog(child, { trigger: required("parent-last"), initialFocus: required("child-cancel") });
    assert.equal(child.hidden, false);
    assert.equal(document.activeElement, required("child-cancel"));
    document.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    assert.equal(child.hidden, true);
    assert.equal(parent.hidden, false);
    assert.equal(document.activeElement, required("parent-last"));

    // Escape closes parent and restores focus to trigger.
    document.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    assert.equal(parent.hidden, true);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, trigger);

    // Disclosure surface (menu): aria-expanded, initial focus, Escape dismissal + restore.
    const menuTrigger = required("open-menu");
    const menu = required("menu");
    menuTrigger.focus();
    openDisclosureSurface(menu, menuTrigger);
    assert.equal(menu.hidden, false);
    assert.equal(menuTrigger.getAttribute("aria-expanded"), "true");
    assert.equal(document.activeElement, required("menu-item-1"));
    menu.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    assert.equal(menu.hidden, true);
    assert.equal(menuTrigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, menuTrigger);

    // Close disclosure explicitly without focus steal when requested.
    openDisclosureSurface(menu, menuTrigger);
    closeDisclosureSurface(menu, menuTrigger, { restoreFocus: false });
    assert.equal(menu.hidden, true);
    assert.equal(menuTrigger.getAttribute("aria-expanded"), "false");

    // View switch focus transfer.
    required("home").hidden = true;
    required("settings").hidden = false;
    transferViewFocus(required("settings-title"), { fallbackContainer: required("settings") });
    assert.equal(document.activeElement, required("settings-title"));
    required("settings").hidden = true;
    required("home").hidden = false;
    transferViewFocus(required("open-settings"), { fallbackContainer: required("home") });
    assert.equal(document.activeElement, required("open-settings"));

    // Clean close of already-closed dialog is a safe no-op.
    closeModalDialog(parent);
  } finally {
    await env.restore();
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
    await page.keyboard.press("Escape");
    const afterChartEsc = await page.evaluate(() => {
      const dlg = /** @type {HTMLDialogElement | null} */ (document.getElementById("chart-overlay"));
      return {
        open: Boolean(dlg?.open),
        hidden: Boolean(dlg?.hidden),
        focusRestored: document.activeElement !== document.body && !dlg?.contains(document.activeElement),
      };
    });
    assert.deepEqual(afterChartEsc, { open: false, hidden: true, focusRestored: true });
  } finally {
    await browser.close();
    server.kill("SIGTERM");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
