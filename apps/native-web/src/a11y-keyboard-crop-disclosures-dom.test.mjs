import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import YAML from "yaml";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import { server } from "./server.mjs";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** @param {import("node:test").TestContext} t */
async function createEditorFixture(t, locale = "zh-CN") {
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
        {
          elementId: "data-link",
          elementType: "text",
          bounds: [420, 490, 250, 32],
          content: { text: "Data", href: "data:text/plain,test" },
        },
        {
          elementId: "locked",
          elementType: "text",
          locked: true,
          bounds: [740, 40, 180, 48],
          content: { text: "Locked", href: "https://example.com/locked" },
        },
        {
          elementId: "locked-image",
          elementType: "image",
          locked: true,
          bounds: [740, 110, 180, 100],
          src: "media/hero.png",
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
  const page = await browser.newPage({ locale, viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => {
    /** @type {any} */ (window).__openedUrls = [];
    window.open = (url, target, features) => {
      /** @type {any} */ (window).__openedUrls.push({ url: String(url || ""), target, features });
      return null;
    };
  });
  await page.goto(`${baseUrl}/index.html?project=${encodeURIComponent(project)}`, { waitUntil: "domcontentloaded" });
  await page.locator('#slide .el[data-id="title"]').waitFor({ state: "visible" });
  page.setDefaultTimeout(5000);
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

  await page.click('#slide .el[data-id="title"]');
  await page.locator('#slide .selected[data-id="title"]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), "slide");
  await page.keyboard.press("Enter");
  await page.waitForSelector('#slide .el[data-id="title"].is-editing[contenteditable="true"]');
  const focusedAfterEnter = await page.evaluate(() => document.activeElement?.getAttribute("data-id"));
  assert.equal(focusedAfterEnter, "title");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="title"].is-editing'));

  await page.focus("#slide");
  await page.keyboard.press("F2");
  await page.waitForSelector('#slide .el[data-id="title"].is-editing[contenteditable="true"]');
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="title"].is-editing'));

  await openPropertyInspector(page);
  await page.click("#ctx-edit-text");
  await page.waitForSelector('#slide .el[data-id="title"].is-editing[contenteditable="true"]');
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('#slide .el[data-id="title"].is-editing'));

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
  await page.locator('#slide .selected[data-id="caption-link"]').waitFor();
  await page.focus("#slide");
  await page.keyboard.press("Control+Enter");
  await page.click("#ctx-open-link");
  const opened = await page.evaluate(() => /** @type {any} */ (window).__openedUrls);
  assert.equal(opened.length, 2);
  assert.equal(opened[0].url, "https://example.com/report");
  assert.equal(opened[1].url, "https://example.com/report");
  assert.equal(opened[0].features, "noopener,noreferrer");
  assert.equal(opened[0].target, "_blank");

  await page.click('#slide .el[data-id="unsafe-link"]');
  await page.locator('#slide .selected[data-id="unsafe-link"]').waitFor();
  await page.focus("#slide");
  await page.keyboard.press("Control+Enter");
  const openedAfterUnsafe = await page.evaluate(() => /** @type {any} */ (window).__openedUrls.length);
  assert.equal(openedAfterUnsafe, 2);
  await page.click('#slide [data-id="data-link"]');
  await page.locator('#slide .selected[data-id="data-link"]').waitFor();
  await page.focus("#slide");
  await page.keyboard.press("Meta+Enter");
  await page.click("#ctx-open-link");
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__openedUrls.length), 2);
});

test("only the focused canvas can activate one editable text, not IME, other controls or overlays", async (t) => {
  const page = await createEditorFixture(t);
  const link = page.locator('#slide [data-id="caption-link"]');
  await link.click();
  await openPropertyInspector(page);
  const opens = () => page.evaluate(() => /** @type {any} */ (window).__openedUrls.length);
  assert.equal(await page.getAttribute("#ctx-edit-text", "data-control"), "element.text.content.set");
  assert.equal(await page.getAttribute("#ctx-open-link", "data-control"), "element.text.toolbar.link.set");
  await page.focus("#slide");
  await page.keyboard.press("Meta+Enter");
  assert.equal(await opens(), 1);
  await page.evaluate(() => {
    const slide = document.getElementById("slide");
    for (const flags of [
      { isComposing: true },
      { keyCode: 229 },
      { altKey: true },
      { shiftKey: true },
      { repeat: true },
    ]) {
      for (const key of ["Enter", "F2"])
        slide?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...flags }));
      slide?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, ...flags }));
    }
    for (const node of document.querySelectorAll(
      "input, textarea, select, button, a[href], [contenteditable], #work-chat, #comment-panel, #notes-text, body",
    )) {
      node.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
    }
  });
  assert.equal(await opens(), 1);
  assert.equal(await page.locator("#slide .is-editing").count(), 0);
  await page.click("#btn-versions");
  await page.locator("#version-menu").waitFor();
  await page.focus("#slide");
  await page.keyboard.press("Control+Enter");
  assert.equal(await opens(), 1);
  await page.keyboard.press("Escape");
  await page.focus("#slide");
  await page.keyboard.press("Enter");
  assert.equal(await link.getAttribute("contenteditable"), "true");
  assert.equal(await link.getAttribute("aria-label"), null);
  assert.equal(await link.getAttribute("data-tip"), null);
  assert.equal(await opens(), 1);
  await page.focus("#slide");
  await page.waitForFunction(
    () => document.querySelector('#slide [data-id="caption-link"]')?.getAttribute("role") === "link",
  );
  await page.locator('#slide [data-id="title"]').click({ modifiers: ["Shift"] });
  await page.waitForFunction(() => document.querySelectorAll("#slide .selected").length === 2);
  await page.focus("#slide");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("F2");
  assert.equal(await opens(), 1);
  assert.equal(await page.locator("#slide .is-editing").count(), 0);
});

test("locked objects, version previews and live generation refuse activation", async (t) => {
  const page = await createEditorFixture(t);
  const check = async () => {
    await page.focus("#slide");
    for (const key of ["Control+Enter", "Enter", "F2"]) await page.keyboard.press(key);
    assert.equal(await page.evaluate(() => /** @type {any} */ (window).__openedUrls.length), 0);
    assert.equal(await page.locator("#slide .is-editing").count(), 0);
  };
  await page.click('#slide [data-id="locked"]');
  await openPropertyInspector(page);
  assert.equal(await page.isDisabled("#ctx-edit-text"), true);
  await check();
  await page.click('#slide [data-id="locked-image"]');
  assert.equal(await page.isDisabled("#crop-start"), true);
  await page.click('#slide [data-id="title"]');
  await page.locator("#ctx-edit-text").click();
  await page.keyboard.insertText("Edited title");
  await page.keyboard.press("Tab");
  await page.locator("#slide .is-editing").waitFor({ state: "hidden" });
  await page.click('#slide [data-id="caption-link"]');
  await page.locator("#ctx-open-link").waitFor();
  await page.click("#btn-versions");
  await page.click('#versions-list [data-version-id="v1"]');
  await page.locator("#history-readonly").waitFor();
  await check();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.click('#slide [data-id="caption-link"]');
  await page.locator("#ctx-open-link").waitFor({ state: "attached" });
  await page.click("#btn-export");
  await page.locator("#export-dialog[open]").waitFor();
  await page.keyboard.press("F2");
  assert.equal(await page.locator("#slide .is-editing").count(), 0);
  await page.keyboard.press("Escape");
  await page.click("#btn-play");
  await page.locator("#present").waitFor();
  await page.keyboard.press("F2");
  assert.equal(await page.locator("#slide .is-editing").count(), 0);
  await page.keyboard.press("Escape");
  await page.locator("#present").waitFor({ state: "hidden" });
  await page.click("#btn-comments");
  await page.locator(".app.is-comment").waitFor();
  await check();
  await page.keyboard.press("Escape");
  await page.locator(".app.is-comment").waitFor({ state: "hidden" });
  await page.click('#slide [data-id="caption-link"]');
  await page.locator("#ctx-open-link").waitFor({ state: "attached" });
  await page.evaluate(() => history.replaceState(null, "", location.href + "&live=1&session=waiting"));
  await check();
});

/** @param {import("node:test").TestContext} t */
async function cropEditor(t, locale = "zh-CN") {
  const page = await createEditorFixture(t, locale);
  await page.click('#slide [data-id="hero"]');
  await openPropertyInspector(page);
  await page.click("#crop-start");
  return page;
}

test("image crop inspector numeric inputs, keyboard crop handles, pointer drag, and undo work together", async (t) => {
  const page = await cropEditor(t, "en-US");
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll("#ctx-crop-grid label > span")].map((el) =>
      el.scrollWidth > el.clientWidth ? "clipped" : el.textContent,
    ),
  );
  assert.deepEqual(labels, ["Left %", "Top %", "Right %", "Bottom %"]);
  assert.equal(await page.getAttribute("#ctx-crop-left", "data-control"), "element.image.crop.set");
  for (const [side, value] of Object.entries({ left: 10, top: 5, right: 10, bottom: 15 })) {
    await page.fill(`#ctx-crop-${side}`, String(value));
    await page.keyboard.press("Tab");
  }
  await page.waitForFunction(() => {
    const frame = /** @type {HTMLElement | null} */ (document.querySelector('#slide .el[data-id="hero"] .crop-frame'));
    return (
      frame?.style.left === "10%" &&
      frame?.style.top === "5%" &&
      frame?.style.right === "10%" &&
      frame?.style.bottom === "15%"
    );
  });

  await page.focus('#slide .el[data-id="hero"] button.handle-crop[data-crop="w"]');
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(
    () => /** @type {HTMLInputElement | null} */ (document.querySelector("#ctx-crop-left"))?.value === "11",
  );
  const focusedCropDir = await page.evaluate(() => document.activeElement?.getAttribute("data-crop"));
  assert.equal(focusedCropDir, "w", "focus remains on the active crop handle after keyboard nudge");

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
  await page.focus("#slide");
  await page.keyboard.press("Control+Shift+z");
  await page.waitForFunction(
    (/** @type {string} */ value) =>
      /** @type {HTMLInputElement | null} */ (document.querySelector("#ctx-crop-right"))?.value === value,
    rightBeforeUndo,
  );
});

test("crop handles keep native Tab order; rapid field changes and key repeats compose on disk", async (t) => {
  const page = await cropEditor(t);
  await page.focus("#slide");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-crop")), "nw");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "ctx-crop-left");
  await page.focus('#slide [data-crop="nw"]');
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-crop")), "n");
  await page.keyboard.press("Shift+Tab");
  await page.evaluate(() => {
    const dispatch = (/** @type {string} */ side, /** @type {string} */ value) => {
      const input = /** @type {HTMLInputElement} */ (document.getElementById("ctx-crop-" + side));
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    dispatch("left", "10");
    dispatch("top", "8");
    dispatch("right", "101");
    dispatch("bottom", "-2");
    for (const flags of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { repeat: true }]) {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...flags }),
      );
    }
  });
  await page.waitForFunction(() =>
    document.querySelector("#slide .crop-frame")?.getAttribute("style")?.includes("16%"),
  );
  await page.click("#btn-versions");
  await page.locator("#version-menu").waitFor();
  const project = new URL(page.url()).searchParams.get("project");
  assert.ok(project);
  const pageFile = path.join(project, "pages/01.page");
  const crop = YAML.parse(fs.readFileSync(pageFile, "utf8")).elements[1].crop;
  assert.deepEqual(crop, { left: 0.16, top: 0.08, right: 0.45, bottom: 0 });
  await page.keyboard.press("Escape");
  await page.fill("#ctx-crop-left", "");
  await page.keyboard.press("Tab");
  assert.equal(await page.inputValue("#ctx-crop-left"), "16");
  assert.equal(await page.getAttribute("#ctx-crop-left", "aria-invalid"), "true");
  await page.fill("#ctx-crop-left", "45");
  await page.keyboard.press("Tab");
  await page.waitForFunction(
    () => /** @type {HTMLElement | null} */ (document.querySelector("#slide .crop-frame"))?.style.left === "45%",
  );
  assert.equal(await page.inputValue("#ctx-crop-right"), "45");
});

test("a crop reply does not replace a sibling field while the user is typing", async (t) => {
  const page = await cropEditor(t);
  const gate = Promise.withResolvers();
  await page.route("**/api/command**", async (/** @type {{continue:()=>Promise<void>}} */ route) => {
    await gate.promise;
    await route.continue();
  });
  await page.fill("#ctx-crop-left", "9");
  await page.keyboard.press("Tab");
  await page.fill("#ctx-crop-top", "1");
  const saved = page.waitForResponse("**/api/command**");
  gate.resolve(undefined);
  await saved;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press("2");
  assert.equal(await page.inputValue("#ctx-crop-top"), "12");
  await page.keyboard.press("Tab");
  await page.waitForFunction(
    () => /** @type {HTMLElement | null} */ (document.querySelector("#slide .crop-frame"))?.style.top === "12%",
  );
});

test("crop rejects blocked keyboard nudges and restores the saved frame after a failed write", async (t) => {
  const page = await cropEditor(t);
  const west = page.locator('#slide [data-crop="w"]');
  /** @type {string[]} */
  const requests = [];
  page.on("request", (/** @type {{url:()=>string,postDataJSON:()=>{cmd:string}}} */ request) => {
    if (request.url().includes("/api/command")) requests.push(request.postDataJSON().cmd);
  });
  await page.click("#btn-versions");
  await page.locator("#version-menu").waitFor();
  await west.press("ArrowRight");
  await page.keyboard.press("Escape");
  await west.press("ArrowLeft");
  await west.press("ArrowUp");
  await page.evaluate(() => {
    const popover = document.createElement("div");
    popover.popover = "manual";
    document.body.append(popover);
    popover.showPopover();
  });
  await west.press("ArrowRight");
  await page.evaluate(() => document.querySelector(":popover-open")?.remove());
  await page.evaluate(() => history.replaceState(null, "", location.href + "&live=1&session=waiting"));
  await west.press("Shift+ArrowRight");
  await page.evaluate(() => history.replaceState(null, "", location.href.split("&live=")[0]));
  await page.route("**/api/command**", (/** @type {{ fulfill:(options: object)=>Promise<void> }} */ route) =>
    route.fulfill({ status: 500, json: { error: "crop refused" } }),
  );
  await west.press("ArrowRight");
  await page.waitForFunction(() => document.getElementById("app-toast")?.textContent?.includes("crop refused"));
  assert.deepEqual(requests, ["setImageCrop"]);
  assert.equal(await page.inputValue("#ctx-crop-left"), "0");
  assert.equal(
    await page.locator("#slide .crop-frame").evaluate((/** @type {HTMLElement} */ el) => el.style.left),
    "0%",
  );
});

test("AI reasoning rows render native disclosure buttons synced with aria-expanded and toggle via Enter and Space", async (t) => {
  const page = await createEditorFixture(t);

  if (await page.locator("#work-chat").isHidden()) await page.click("#btn-sparkles");
  const buttons = page.locator("#work-thread .tool-row button.tool-main");
  await buttons.first().waitFor();
  const ids = new Set();
  for (const button of await buttons.all()) {
    const id = await button.getAttribute("aria-controls");
    assert.ok(id && !ids.has(id));
    ids.add(id);
    assert.equal(await button.getAttribute("type"), "button");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator(`#${id}`).count(), 1);
  }
  assert.ok(ids.size >= 2);
  const first = buttons.first();
  for (const theme of ["warm", "ink"]) {
    await page.evaluate((/** @type {string} */ id) => (document.documentElement.dataset.theme = id), theme);
    await first.press("Space");
    assert.equal(await first.getAttribute("aria-expanded"), "false");
    assert.equal(await first.evaluate((/** @type {Element} */ el) => getComputedStyle(el).outlineWidth), "2px");
    await page.keyboard.press("Enter");
    assert.equal(await first.getAttribute("aria-expanded"), "true");
  }
});
