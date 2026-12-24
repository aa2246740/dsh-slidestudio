import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import { isCanvasKeyboardTarget } from "../public/editor-dom.js";

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");

test("isCanvasKeyboardTarget returns true only for #slide and its descendants", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="toolbar"><button id="btn-undo" type="button">Undo</button></div>
    <div id="version-menu"><button id="version-save" type="button">Save</button></div>
    <div id="shape-palette"><button id="shape-tab" type="button">Shape</button></div>
    <aside id="work-chat"><button id="composer-plus" type="button">+</button></aside>
    <div id="slide" tabindex="0">
      <div class="el" data-id="t1"><table><tr><td id="cell">A</td></tr></table></div>
    </div>
  </body></html>`);
  const prevDocument = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const slide = dom.window.document.getElementById("slide");
    const el = slide?.querySelector(".el");
    const cell = dom.window.document.getElementById("cell");
    assert.equal(isCanvasKeyboardTarget(slide), true);
    assert.equal(isCanvasKeyboardTarget(el), true);
    assert.equal(isCanvasKeyboardTarget(cell), true);

    assert.equal(isCanvasKeyboardTarget(dom.window.document.getElementById("btn-undo")), false);
    assert.equal(isCanvasKeyboardTarget(dom.window.document.getElementById("version-save")), false);
    assert.equal(isCanvasKeyboardTarget(dom.window.document.getElementById("shape-tab")), false);
    assert.equal(isCanvasKeyboardTarget(dom.window.document.getElementById("composer-plus")), false);
    assert.equal(isCanvasKeyboardTarget(dom.window.document.body), false);
    assert.equal(isCanvasKeyboardTarget(/** @type {EventTarget} */ (/** @type {unknown} */ (dom.window))), false);
    assert.equal(isCanvasKeyboardTarget(null), false);
    assert.equal(isCanvasKeyboardTarget(undefined), false);

    slide?.remove();
    assert.equal(isCanvasKeyboardTarget(el), false);
  } finally {
    globalThis.document = prevDocument;
    dom.window.close();
  }
});

/**
 * Start a temporary editor server on an ephemeral port for a scratch deck.
 * @param {(ctx: { base: string, project: string, page: any }) => Promise<void>} run
 */
async function withEditorPage(run) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-tab-nav-"));
  const project = path.join(scratch, "project");
  fs.mkdirSync(path.join(project, "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(project, "deck.pptd"),
    JSON.stringify({
      version: "v2",
      title: "Tab navigation",
      size: [960, 540],
      theme: {},
      pages: ["pages/01.page", "pages/02.page", "pages/03.page"],
    }),
  );
  fs.writeFileSync(
    path.join(project, "pages/01.page"),
    JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: "title",
          elementType: "text",
          bounds: [80, 80, 400, 60],
          content: { text: "First element", fontSize: 32 },
        },
        {
          elementId: "body",
          elementType: "text",
          bounds: [80, 200, 400, 60],
          content: { text: "Second element", fontSize: 24 },
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(project, "pages/02.page"),
    JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [],
    }),
  );
  fs.writeFileSync(
    path.join(project, "pages/03.page"),
    JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: "tbl1",
          elementType: "table",
          bounds: [80, 80, 480, 180],
          columnWidths: [0.5, 0.5],
          rows: [
            [{ content: { text: "R0C0" } }, { content: { text: "R0C1" } }],
            [{ content: { text: "R1C0" } }, { content: { text: "R1C1" } }],
          ],
        },
      ],
    }),
  );

  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close(() => reject(new Error("Could not allocate test port")));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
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
  let browser;
  try {
    for (let i = 0; i < 80; i += 1) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {
        if (i === 79) throw new Error("Test server failed to start");
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    browser = await launchPinnedChromium({ headless: true });
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/index.html?project=${encodeURIComponent(project)}&workspace=0`, {
      waitUntil: "domcontentloaded",
    });
    await page.locator('#slide .el[data-id="title"]').waitFor({ state: "visible" });
    await run({ base, project, page });
  } finally {
    await browser?.close();
    if (server.exitCode === null) {
      const done = new Promise((resolve) => server.once("exit", resolve));
      server.kill("SIGTERM");
      await done;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

test("Tab and Shift+Tab are not prevented on toolbar buttons, #shape-palette, #version-menu, and #work-chat", async () => {
  await withEditorPage(async ({ page }) => {
    const activeId = () =>
      page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute("data-insert") || "");
    const selectedId = () =>
      page.evaluate(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") || null);

    // Toolbar buttons: native forward and backward Tab traversal
    await page.locator('#insert-toolbar [data-insert="text"]').focus();
    assert.equal(await activeId(), "text");
    await page.keyboard.press("Tab");
    assert.equal(await activeId(), "shape", "Tab on toolbar button must move to next toolbar button");
    assert.equal(await selectedId(), null, "Tab on toolbar must not select canvas elements");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await activeId(), "text", "Shift+Tab on toolbar button must move to previous toolbar button");
    assert.equal(await selectedId(), null);

    // #shape-palette: native Tab / Shift+Tab inside popover
    await page.locator('#insert-toolbar [data-insert="shape"]').click();
    await page.locator("#shape-palette").waitFor({ state: "visible" });
    await page.locator('#lib-tabs button[data-lib="shape"]').focus();
    await page.keyboard.press("Tab");
    const shapeNext = await page.evaluate(() => document.activeElement?.getAttribute("data-lib") || "");
    assert.equal(shapeNext, "line", "Tab inside #shape-palette must move to next palette control");
    await page.keyboard.press("Shift+Tab");
    const shapePrev = await page.evaluate(() => document.activeElement?.getAttribute("data-lib") || "");
    assert.equal(shapePrev, "shape", "Shift+Tab inside #shape-palette must move to previous palette control");
    assert.equal(await selectedId(), null);
    await page.keyboard.press("Escape");
    await page.locator("#shape-palette").waitFor({ state: "hidden" });

    // #version-menu: Tab / Shift+Tab not prevented
    await page.locator("#btn-versions").click();
    await page.locator("#version-menu").waitFor({ state: "visible" });
    await page.locator("#version-save").focus();
    const versionTabPrevented = await page.evaluate(() => {
      const target = document.getElementById("version-save");
      const fwd = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      const back = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
      target?.dispatchEvent(fwd);
      target?.dispatchEvent(back);
      return { fwd: fwd.defaultPrevented, back: back.defaultPrevented };
    });
    assert.deepEqual(
      versionTabPrevented,
      { fwd: false, back: false },
      "Tab/Shift+Tab in #version-menu must not be prevented",
    );
    assert.equal(await selectedId(), null);
    await page.keyboard.press("Escape");
    await page.locator("#version-menu").waitFor({ state: "hidden" });

    // #work-chat: native Tab / Shift+Tab across composer controls
    await page.locator("#btn-sparkles").click();
    await page.locator("#work-chat").waitFor({ state: "visible" });
    await page.locator("#composer-plus").focus();
    await page.keyboard.press("Tab");
    assert.equal(await activeId(), "assistant-model", "Tab inside #work-chat must move to next chat control");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await activeId(), "composer-plus", "Shift+Tab inside #work-chat must move to previous chat control");
    assert.equal(await selectedId(), null);
  });
});

test("Tab cycles slide elements inside #slide, exits at boundaries and empty slides, and preserves table cell editing", async () => {
  await withEditorPage(async ({ page }) => {
    const activeId = () => page.evaluate(() => document.activeElement?.id || "");
    const selectedId = () =>
      page.evaluate(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") || null);

    // Focusing #slide with no selection: Shift+Tab exits immediately backwards
    await page.locator("#slide").focus();
    assert.equal(await activeId(), "slide");
    await page.keyboard.press("Shift+Tab");
    assert.notEqual(await activeId(), "slide", "Shift+Tab on #slide before first element must exit #slide");
    assert.equal(await selectedId(), null);

    // Focusing #slide: Tab cycles none -> title -> body -> exits to #btn-notes-link
    await page.locator("#slide").focus();
    await page.keyboard.press("Tab");
    await page.waitForFunction(
      () => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "title",
    );
    assert.equal(await activeId(), "slide");

    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "body");
    assert.equal(await activeId(), "slide");

    await page.keyboard.press("Tab");
    assert.equal(await activeId(), "btn-notes-link", "Tab after last slide element must exit #slide");

    // Shift+Tab cycles backward body -> title -> exits before first element
    await page.locator("#slide").focus();
    await page.keyboard.press("Shift+Tab");
    await page.waitForFunction(
      () => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "title",
    );
    assert.equal(await activeId(), "slide");

    await page.keyboard.press("Shift+Tab");
    assert.notEqual(await activeId(), "slide", "Shift+Tab at first slide element must exit #slide");

    // Mouse click on canvas element keeps focus on #slide so mouse-then-Tab cycles elements
    await page.locator('#slide .el[data-id="title"]').click();
    await page.waitForFunction(
      () => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "title",
    );
    assert.equal(await activeId(), "slide", "Clicking a canvas element must keep focus on #slide");
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "body");

    // Empty slide (page 2): Tab and Shift+Tab both exit #slide immediately
    await page.locator('#rail .thumb[data-page-index="1"]').click();
    await page.waitForFunction(() => document.querySelectorAll("#slide .el").length === 0);
    await page.locator("#slide").focus();
    await page.keyboard.press("Tab");
    assert.equal(await activeId(), "btn-notes-link", "Tab on an empty slide must exit #slide forward");
    await page.locator("#slide").focus();
    await page.keyboard.press("Shift+Tab");
    assert.notEqual(await activeId(), "slide", "Shift+Tab on an empty slide must exit #slide backward");

    // Table slide (page 3): Tab moves cells while editingCell is active; Escape returns focus to #slide;
    // Tab on toolbar outside #slide is still native even while a table is selected.
    await page.locator('#rail .thumb[data-page-index="2"]').click();
    const firstCell = page.locator('#slide .el[data-id="tbl1"] table td').nth(0);
    await firstCell.waitFor({ state: "visible" });
    await firstCell.dblclick();
    await page.waitForFunction(() => document.querySelector('#slide .el[data-id="tbl1"] td.is-editing-cell'));
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => {
      const td = document.querySelectorAll('#slide .el[data-id="tbl1"] table td')[1];
      return Boolean(td?.classList.contains("is-cell"));
    });
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('#slide .el[data-id="tbl1"] td.is-editing-cell'));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="tbl1"] td.is-editing-cell'));
    assert.equal(await activeId(), "slide", "Escape from table cell editing must return focus to #slide");

    await page.locator('#insert-toolbar [data-insert="text"]').focus();
    await page.keyboard.press("Tab");
    const toolbarNext = await page.evaluate(() => document.activeElement?.getAttribute("data-insert") || "");
    assert.equal(toolbarNext, "shape", "Tab on toolbar must remain native even when a table is selected");
  });
});
