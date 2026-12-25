import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import { server } from "./server.mjs";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** @param {import("node:test").TestContext} t */
async function createEditorFixture(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-a11y-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const project = path.join(scratch, "project");
  fs.mkdirSync(path.join(project, "pages"), { recursive: true });
  fs.mkdirSync(path.join(project, "media"), { recursive: true });
  fs.writeFileSync(path.join(project, "media/hero.png"), TINY_PNG);
  fs.writeFileSync(
    path.join(project, "deck.pptd"),
    JSON.stringify({
      version: "v2",
      title: "Q4 Strategy Deck",
      size: [960, 540],
      theme: {},
      pages: ["pages/01.page"],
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
          bounds: [60, 40, 480, 48],
          content: { text: "Q4 Executive Summary", fontSize: 28 },
        },
        {
          elementId: "hero",
          elementType: "image",
          bounds: [80, 110, 640, 300],
          src: "media/hero.png",
          fit: "cover",
        },
        {
          elementId: "caption-link",
          elementType: "text",
          bounds: [80, 440, 640, 40],
          content: {
            text: "Q4 Strategic Growth & Market Expansion — Read Full Report",
            fontSize: 16,
            href: "https://example.com/report",
          },
        },
        {
          elementId: "unsafe-link",
          elementType: "text",
          bounds: [80, 490, 320, 32],
          content: {
            text: "Unsafe Link",
            fontSize: 14,
            href: "javascript:alert(1)",
          },
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(project, "generate-reason.json"),
    JSON.stringify({
      think: {
        summary: "2s",
        detail: "Analyzing 16:9 focal balance and golden ratio crop insets.",
      },
      plan: {
        summary: "3 steps",
        detail: "1. Lock crop frame: L 10%, T 5%, R 10%, B 15%\n2. Anchor linked caption below frame",
      },
    }),
  );

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const browser = await launchPinnedChromium({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => {
    /** @type {any} */ (window).__openedUrls = [];
    window.open = (url, target, features) => {
      /** @type {any} */ (window).__openedUrls.push({ url: String(url || ""), target, features });
      return null;
    };
  });
  await page.goto(`${baseUrl}/index.html?project=${encodeURIComponent(project)}`, { waitUntil: "domcontentloaded" });
  await page.locator('#slide .el[data-id="title"]').waitFor({ state: "visible" });
  return page;
}

/** @param {Awaited<ReturnType<typeof createEditorFixture>>} page */
async function openPropertyInspector(page) {
  await page.waitForFunction(() => !document.getElementById("property-panel")?.hidden);
  if (await page.locator("#property-panel.is-collapsed").count()) {
    await page.click("#property-toggle");
  }
}

test("keyboard Enter/F2 and inspector button enter text edit; linked text opens safely via Ctrl+Enter and inspector button", async (t) => {
  const page = await createEditorFixture(t);

  // Select title text box and activate editing with Enter.
  await page.click('#slide .el[data-id="title"]');
  await openPropertyInspector(page);
  await page.focus("#slide");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#slide .el[data-id="title"].is-editing[contenteditable="true"]');
  const focusedAfterEnter = await page.evaluate(() => document.activeElement?.getAttribute("data-id"));
  assert.equal(focusedAfterEnter, "title");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="title"].is-editing'));

  // Activate editing with F2.
  await page.focus("#slide");
  await page.keyboard.press("F2");
  await page.waitForSelector('#slide .el[data-id="title"].is-editing[contenteditable="true"]');
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="title"].is-editing'));

  // Activate editing via property inspector button.
  await page.click("#ctx-edit-text");
  await page.waitForSelector('#slide .el[data-id="title"].is-editing[contenteditable="true"]');
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="title"].is-editing'));

  // Verify linked text semantics and keyboard/inspector opening.
  const linkInfo = await page.evaluate(() => {
    const node = document.querySelector('#slide .el[data-id="caption-link"]');
    return {
      role: node?.getAttribute("role"),
      ariaLabel: node?.getAttribute("aria-label"),
      href: node?.getAttribute("data-href"),
    };
  });
  assert.equal(linkInfo.role, "link");
  assert.match(linkInfo.ariaLabel || "", /Q4 Strategic Growth/);
  assert.match(linkInfo.ariaLabel || "", /https:\/\/example\.com\/report/);
  assert.equal(linkInfo.href, "https://example.com/report");

  await page.click('#slide .el[data-id="caption-link"]');
  await page.focus("#slide");
  await page.keyboard.press("Control+Enter");
  await page.click("#ctx-open-link");
  const opened = await page.evaluate(() => /** @type {any} */ (window).__openedUrls);
  assert.equal(opened.length, 2);
  assert.equal(opened[0].url, "https://example.com/report");
  assert.equal(opened[1].url, "https://example.com/report");

  // Unsafe javascript: link must be blocked by validateTextLink.
  await page.click('#slide .el[data-id="unsafe-link"]');
  await page.focus("#slide");
  await page.keyboard.press("Control+Enter");
  const openedAfterUnsafe = await page.evaluate(() => /** @type {any} */ (window).__openedUrls.length);
  assert.equal(openedAfterUnsafe, 2);
});

test("image crop inspector numeric inputs, keyboard crop handles, pointer drag, and undo work together", async (t) => {
  const page = await createEditorFixture(t);

  await page.click('#slide .el[data-id="hero"]');
  await openPropertyInspector(page);
  await page.click("#crop-start");
  await page.waitForSelector("#ctx-crop-left");

  /** @param {string} selector @param {string} value */
  const setNumber = async (selector, value) => {
    await page.fill(selector, value);
    await page.dispatchEvent(selector, "change");
  };

  await setNumber("#ctx-crop-left", "10");
  await page.waitForFunction(
    () =>
      document.querySelector("#ctx-crop-left")?.getAttribute("value") === "10" ||
      /** @type {HTMLInputElement | null} */ (document.querySelector("#ctx-crop-left"))?.value === "10",
  );
  await setNumber("#ctx-crop-top", "5");
  await setNumber("#ctx-crop-right", "10");
  await setNumber("#ctx-crop-bottom", "15");
  await page.waitForFunction(() => {
    const frame = /** @type {HTMLElement | null} */ (document.querySelector('#slide .el[data-id="hero"] .crop-frame'));
    return (
      frame?.style.left === "10%" &&
      frame?.style.top === "5%" &&
      frame?.style.right === "10%" &&
      frame?.style.bottom === "15%"
    );
  });

  // Keyboard arrow key on focused west crop handle increments left crop to 11%.
  await page.focus('#slide .el[data-id="hero"] button.handle-crop[data-crop="w"]');
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(
    () => /** @type {HTMLInputElement | null} */ (document.querySelector("#ctx-crop-left"))?.value === "11",
  );
  const focusedCropDir = await page.evaluate(() => document.activeElement?.getAttribute("data-crop"));
  assert.equal(focusedCropDir, "w", "focus remains on the active crop handle after keyboard nudge");

  // Pointer drag on east crop handle updates numeric right crop input.
  const eastHandle = page.locator('#slide .el[data-id="hero"] button.handle-crop[data-crop="e"]');
  const box = await eastHandle.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const value = Number(
      /** @type {HTMLInputElement | null} */ (document.querySelector("#ctx-crop-right"))?.value || "0",
    );
    return value > 10;
  });

  // Exit crop mode and undo restores prior crop.
  const rightBeforeUndo = await page.inputValue("#ctx-crop-right");
  await page.click("#crop-done");
  await page.waitForSelector("#crop-start");
  await page.focus("#slide");
  await page.keyboard.press("Control+z");
  await page.click("#crop-start");
  await page.waitForFunction(
    (/** @type {string} */ prev) =>
      /** @type {HTMLInputElement | null} */ (document.querySelector("#ctx-crop-right"))?.value !== prev,
    rightBeforeUndo,
  );
});

test("AI reasoning rows render native disclosure buttons synced with aria-expanded and toggle via Enter and Space", async (t) => {
  const page = await createEditorFixture(t);

  // Open AI panel if collapsed so persisted reason rows are visible.
  const workBtn = page.locator("#btn-work-ai");
  if ((await workBtn.count()) > 0 && (await workBtn.getAttribute("aria-pressed")) !== "true") {
    await workBtn.click();
  }
  await page.waitForSelector("#work-thread .tool-row button.tool-main");

  const initial = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("#work-thread .tool-row button.tool-main")];
    return buttons.map((btn) => ({
      tag: btn.tagName,
      type: btn.getAttribute("type"),
      expanded: btn.getAttribute("aria-expanded"),
      controls: btn.getAttribute("aria-controls"),
      controlsExists: Boolean(
        btn.getAttribute("aria-controls") && document.getElementById(btn.getAttribute("aria-controls") || ""),
      ),
    }));
  });
  assert.ok(initial.length >= 2);
  for (const item of initial) {
    assert.equal(item.tag, "BUTTON");
    assert.equal(item.type, "button");
    assert.equal(item.expanded, "true");
    assert.equal(item.controlsExists, true);
  }

  const firstButton = page.locator("#work-thread .tool-row button.tool-main").first();
  await firstButton.focus();
  await page.keyboard.press("Space");
  assert.equal(await firstButton.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Enter");
  assert.equal(await firstButton.getAttribute("aria-expanded"), "true");
});
