import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import { isCanvasKeyboardTarget } from "../public/editor-dom.js";
import { server } from "./server.mjs";

test("isCanvasKeyboardTarget returns true only for #slide and its descendants", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="toolbar"><button id="btn-undo" type="button">Undo</button></div>
    <div id="version-menu"><button id="version-save" type="button">Save</button></div>
    <div id="shape-palette"><button id="shape-tab" type="button">Shape</button></div>
    <aside id="work-chat"><button id="composer-plus" type="button">+</button></aside>
    <div id="slide" tabindex="0"><svg><path /></svg>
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
    assert.equal(isCanvasKeyboardTarget(cell?.firstChild), true);
    assert.equal(isCanvasKeyboardTarget(slide?.querySelector("svg path")), true);
    assert.equal(isCanvasKeyboardTarget(dom.window.document), false);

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

/** @param {import("node:test").TestContext} t */
async function editorPage(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-tab-nav-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const project = path.join(scratch, "project");
  fs.mkdirSync(path.join(project, "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(project, "deck.pptd"),
    JSON.stringify({
      version: "v2",
      title: "Tab navigation",
      size: [960, 540],
      theme: {},
      pages: ["pages/01.page", "pages/02.page", "pages/03.page", "pages/04.page"],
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
            [{ text: "R0C0" }, { text: "R0C1" }],
            [{ text: "R1C0", colSpan: 2 }, { text: "" }],
          ],
        },
      ],
    }),
  );

  fs.writeFileSync(
    path.join(project, "pages/04.page"),
    JSON.stringify({
      pageType: "content",
      elements: [
        {
          elementId: "hidden",
          elementType: "text",
          bounds: [30, 30, 100, 40],
          hidden: true,
          content: { text: "Hidden" },
        },
      ],
    }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await launchPinnedChromium({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  const base = `http://127.0.0.1:${address.port}`;
  await page.goto(`${base}/index.html?project=${encodeURIComponent(project)}&workspace=0`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator('#slide .el[data-id="title"]').waitFor({ state: "visible" });
  const activeId = () =>
    page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute("data-insert") || "");
  const selectedId = () =>
    page.evaluate(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") || null);
  return { page, activeId, selectedId };
}

test("Tab and Shift+Tab are not prevented on toolbar buttons, #shape-palette, #version-menu, and #work-chat", async (t) => {
  const { page, activeId, selectedId } = await editorPage(t);

  // Toolbar buttons: native forward and backward Tab traversal
  await page.locator('#insert-toolbar [data-insert="text"]').focus();
  assert.equal(await activeId(), "text");
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "shape", "Tab on toolbar button must move to next toolbar button");
  assert.equal(await selectedId(), null, "Tab on toolbar must not select canvas elements");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await activeId(), "text", "Shift+Tab on toolbar button must move to previous toolbar button");
  assert.equal(await selectedId(), null);

  await page.locator('#slide .el[data-id="title"]').click();
  await page.locator("#ctx-fontsize").waitFor();
  await page.locator("#ctx-fontsize").focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.matches("#ctx-bar select")), true);
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "ctx-fontsize");

  await page.locator('#insert-toolbar [data-insert="shape"]').click();
  await page.locator("#shape-palette").waitFor({ state: "visible" });
  await page.locator('#lib-tabs button[data-lib="shape"]').focus();
  await page.keyboard.press("Tab");
  const shapeNext = await page.evaluate(() => document.activeElement?.getAttribute("data-lib") || "");
  assert.equal(shapeNext, "line", "Tab inside #shape-palette must move to next palette control");
  await page.keyboard.press("Shift+Tab");
  const shapePrev = await page.evaluate(() => document.activeElement?.getAttribute("data-lib") || "");
  assert.equal(shapePrev, "shape", "Shift+Tab inside #shape-palette must move to previous palette control");
  assert.equal(await selectedId(), "title");
  await page.keyboard.press("Escape");
  await page.locator("#shape-palette").waitFor({ state: "hidden" });

  // #version-menu: Tab / Shift+Tab not prevented
  await page.locator("#btn-versions").click();
  await page.locator("#version-menu").waitFor({ state: "visible" });
  await page.locator("#version-save").focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.matches("#versions-list .version-row")), true);
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "version-save");
  assert.equal(await selectedId(), "title");
  await page.keyboard.press("Escape");
  await page.locator("#version-menu").waitFor({ state: "hidden" });

  // #work-chat: native Tab / Shift+Tab across composer controls
  await page.locator("#btn-sparkles").click();
  await page.locator("#work-chat").waitFor({ state: "visible" });
  await page.locator("#work-brief").focus();
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "composer-plus");
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "assistant-model", "Tab inside #work-chat must move to next chat control");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await activeId(), "composer-plus", "Shift+Tab inside #work-chat must move to previous chat control");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await activeId(), "work-brief");
  assert.equal(await selectedId(), "title");
});

test("text editing keeps native Tab, restores focus on Escape, and releases Tab in a version preview", async (t) => {
  const { page, activeId, selectedId } = await editorPage(t);
  const title = page.locator('#slide .el[data-id="title"]');
  await title.dblclick();
  await page.locator("#slide .is-editing").waitFor();
  await page.keyboard.insertText("Discard me");
  await page.keyboard.press("Escape");
  assert.equal(await activeId(), "slide");
  assert.equal(await title.textContent(), "First element");

  await title.dblclick();
  await page.locator("#slide .is-editing").waitFor();
  await page.keyboard.press("Shift+Tab");
  await page.locator("#slide .is-editing").waitFor({ state: "hidden" });
  assert.equal(await activeId(), "slide");

  await title.dblclick();
  await page.locator("#slide .is-editing").waitFor();
  await page.keyboard.insertText("Saved with Tab");
  await page.keyboard.press("Tab");
  await page.locator("#slide .is-editing").waitFor({ state: "hidden" });
  assert.equal(await activeId(), "btn-notes-link");
  assert.equal(await title.textContent(), "Saved with Tab");
  assert.equal(await selectedId(), "title");

  await page.locator("#btn-versions").click();
  await page.locator('#versions-list [data-version-id="v1"]').click();
  await page.locator("#history-readonly").waitFor();
  await page.locator("#slide").focus();
  await page.keyboard.press("Tab");
  // Preview hides the notes link and toolbar, so the slide is the last tab stop.
  assert.equal(await page.evaluate(() => document.hasFocus()), false);
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "doc-title");
  await page.locator("#slide").focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.matches("#rail .thumb")), true);
});

test("Tab exits the canvas after a merged cell spanning the last column", async (t) => {
  const { page, activeId } = await editorPage(t);
  await page.locator('#rail .thumb[data-page-index="2"]').click();
  const merged = page.locator('#slide .el[data-id="tbl1"] td[colspan="2"]');
  await merged.dblclick();
  await page.locator("td.is-editing-cell").waitFor();
  await page.keyboard.insertText("Merged");
  await page.keyboard.press("Tab");
  await page.locator("td.is-editing-cell").waitFor({ state: "hidden" });
  assert.equal(await merged.textContent(), "Merged");
  assert.equal(await activeId(), "slide");
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "btn-notes-link");
  await page.locator("#slide").focus();
  await page.keyboard.press("Shift+Tab");
  assert.notEqual(await activeId(), "slide");
});

test("Tab cycles slide elements inside #slide, exits at boundaries and empty slides, and preserves table cell editing", async (t) => {
  const { page, activeId, selectedId } = await editorPage(t);

  // Focusing #slide with no selection: Shift+Tab exits immediately backwards
  await page.locator("#slide").focus();
  assert.equal(await activeId(), "slide");
  await page.keyboard.press("Shift+Tab");
  assert.notEqual(await activeId(), "slide", "Shift+Tab on #slide before first element must exit #slide");
  assert.equal(await selectedId(), null);

  // Focusing #slide: Tab cycles none -> title -> body -> exits to #btn-notes-link
  await page.locator("#slide").focus();
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "title");
  assert.equal(await activeId(), "slide");

  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "body");
  assert.equal(await activeId(), "slide");

  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "btn-notes-link", "Tab after last slide element must exit #slide");

  // Shift+Tab cycles backward body -> title -> exits before first element
  await page.locator("#slide").focus();
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "title");
  assert.equal(await activeId(), "slide");

  await page.keyboard.press("Shift+Tab");
  assert.notEqual(await activeId(), "slide", "Shift+Tab at first slide element must exit #slide");

  // Mouse click on canvas element keeps focus on #slide so mouse-then-Tab cycles elements
  await page.locator('#slide .el[data-id="title"]').click();
  await page.waitForFunction(() => document.querySelector("#slide .el.selected")?.getAttribute("data-id") === "title");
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
  const cells = page.locator('#slide .el[data-id="tbl1"] table th, #slide .el[data-id="tbl1"] table td');
  await cells.first().dblclick();
  await page.locator("#slide .is-editing-cell").waitFor();
  await page.keyboard.insertText("Updated");
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.querySelector("#slide .is-cell")?.textContent === "R0C1");
  assert.equal(await activeId(), "slide");
  assert.equal(await cells.first().textContent(), "Updated");
  await page.keyboard.press("Enter");
  await page.locator("#slide .is-editing-cell").waitFor();
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() => document.querySelector("#slide .is-cell")?.textContent === "Updated");
  assert.equal(await activeId(), "slide");
  await page.keyboard.press("Enter");
  await page.locator("#slide .is-editing-cell").waitFor();
  await page.keyboard.insertText("Discard me");
  await page.keyboard.press("Escape");
  assert.equal(await cells.first().textContent(), "Updated");
  assert.equal(await activeId(), "slide");

  await page.keyboard.press("Shift+Tab");
  assert.notEqual(await activeId(), "slide");
  await page.locator("#slide").focus();
  await page.keyboard.press("Tab");
  assert.equal(await cells.nth(1).evaluate((/** @type {Element} */ td) => td.classList.contains("is-cell")), true);
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "btn-notes-link");

  await cells.first().dblclick();
  await page.locator("#slide .is-editing-cell").waitFor();
  await page.locator('#insert-toolbar [data-insert="text"]').focus();
  await page.keyboard.press("Tab");
  assert.equal(await activeId(), "shape");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await activeId(), "text");
  assert.equal(await selectedId(), "tbl1");

  for (const index of [1, 3]) {
    await page.locator(`#rail .thumb[data-page-index="${index}"]`).click();
    await page.locator(`#rail .thumb.active[data-page-index="${index}"]`).waitFor();
    await page.locator("#slide").focus();
    await page.keyboard.press("Tab");
    assert.equal(await activeId(), "btn-notes-link", "a previous table must not trap focus");
    await page.locator("#slide").focus();
    await page.keyboard.press("Shift+Tab");
    assert.notEqual(await activeId(), "slide");
  }
});
