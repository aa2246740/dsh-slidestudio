import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { test } from "node:test";
import { paintCanvasText } from "../public/canvas-element-paint.js";
import { paintCanvasImage } from "../public/canvas-image-paint.js";
import { createDisclosureRow, createStepPainter } from "../public/step-paint.js";
/** @import { RenderElement } from "@open-slidestudio/canvas-session" */

/** @template T @param {T | null | undefined} value @returns {T} */
function must(value) {
  assert.ok(value);
  return value;
}

test("createDisclosureRow and createStepPainter render native buttons with synced aria-expanded and aria-controls", () => {
  const dom = new JSDOM("<main></main>");
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const card = must(dom.window.document.querySelector("main"));
    const { row, button, pre } = createDisclosureRow({
      icon: "✎",
      label: "思考",
      summary: "2s",
      detail: "Analyzing 16:9 focal balance.",
    });
    card.append(row);

    assert.equal(button.tagName, "BUTTON");
    assert.equal(button.type, "button");
    assert.equal(button.className, "tool-main");
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.equal(button.getAttribute("aria-controls"), pre.id);
    assert.ok(pre.id.startsWith("tool-detail-"));
    assert.equal(row.classList.contains("is-open"), true);

    button.click();
    assert.equal(row.classList.contains("is-open"), false);
    assert.equal(button.getAttribute("aria-expanded"), "false");

    button.click();
    assert.equal(row.classList.contains("is-open"), true);
    assert.equal(button.getAttribute("aria-expanded"), "true");

    const paintStep = createStepPainter(card);
    paintStep({ tool: "plan", label: "规划", status: "running", detail: "" }, 0);
    const liveRow = must(/** @type {HTMLElement | undefined} */ (card.querySelectorAll(".tool-row")[1]));
    const liveBtn = must(/** @type {HTMLButtonElement | null} */ (liveRow.querySelector("button.tool-main")));
    const livePre = must(/** @type {HTMLElement | null} */ (liveRow.querySelector("pre.tool-detail")));
    assert.equal(liveBtn.getAttribute("aria-controls"), livePre.id);
    assert.equal(liveBtn.getAttribute("aria-expanded"), "false");
    assert.equal(liveBtn.disabled, true);
    assert.notEqual(livePre.id, pre.id);

    paintStep({ tool: "plan", label: "规划", status: "done", detail: "1. Lock crop frame" }, 0);
    assert.equal(liveRow.classList.contains("is-open"), true);
    assert.equal(liveBtn.getAttribute("aria-expanded"), "true");
    assert.equal(liveBtn.disabled, false);
    const selection = must(dom.window.document.getSelection());
    selection.setBaseAndExtent(must(livePre.firstChild), 3, must(livePre.firstChild), 7);
    paintStep({ tool: "plan", status: "running", detail: "1. Lock crop frame\n2. Check" }, 0);
    assert.equal(selection.toString(), "Lock");

    liveBtn.click();
    assert.equal(liveRow.classList.contains("is-open"), false);
    assert.equal(liveBtn.getAttribute("aria-expanded"), "false");
    assert.equal(liveRow.dataset.userToggle, "1");
    paintStep({ tool: "plan", status: "done", detail: "Changed" }, 0);
    assert.equal(livePre.hidden, true);
    assert.equal(liveBtn.getAttribute("aria-expanded"), "false");
    const nextTurn = dom.window.document.createElement("section");
    card.append(nextTurn);
    const paintNext = createStepPainter(nextTurn);
    paintNext({ tool: "think", detail: "One" }, 0);
    paintNext({ tool: "plan", detail: "Two" }, 1);
    const ids = Array.from(card.querySelectorAll("pre"), (node) => node.id);
    assert.equal(new Set(ids).size, 4);
  } finally {
    globalThis.document = previous;
    dom.window.close();
  }
});

test("paintCanvasImage renders keyboard-accessible crop handle buttons that preserve pointer drag and support arrow keys", () => {
  const dom = new JSDOM('<main class="el image"></main>');
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const node = must(dom.window.document.querySelector("main"));
    /** @type {Array<{ dir: string; dx: number; dy: number }>} */
    const nudges = [];
    /** @type {string[]} */
    const drags = [];
    /** @type {RenderElement} */
    const el = {
      id: "hero-img",
      type: "image",
      src: "media/hero.png",
      bounds: [40, 40, 400, 240],
      rotation: 0,
      opacity: 1,
      crop: { left: 0.1, top: 0.05, right: 0.1, bottom: 0.15 },
    };

    paintCanvasImage(node, el, {
      cropping: true,
      mediaUrl: (src) => `/media/${src}`,
      startCropDrag(_ev, _el, dir) {
        drags.push(dir);
      },
      nudgeCropHandle(_el, dir, dx, dy) {
        nudges.push({ dir, dx, dy });
      },
    });

    const handles = [...node.querySelectorAll("button.handle-crop")];
    assert.equal(handles.length, 8);
    for (const handle of handles) {
      assert.equal(handle.getAttribute("type"), "button");
      assert.ok(handle.getAttribute("aria-label"), "each crop handle must have an accessible name");
    }

    const win = /** @type {any} */ (dom.window);
    const west = must(
      /** @type {HTMLButtonElement | null} */ (node.querySelector('button.handle-crop[data-crop="w"]')),
    );
    west.dispatchEvent(new win.Event("pointerdown", { bubbles: true }));
    assert.deepEqual(drags, ["w"]);
    for (const flags of [
      { isComposing: true },
      { keyCode: 229 },
      { metaKey: true },
      { ctrlKey: true },
      { altKey: true },
    ]) {
      west.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, ...flags }));
    }
    assert.deepEqual(nudges, []);

    west.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    west.dispatchEvent(
      new win.KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true, cancelable: true }),
    );
    assert.deepEqual(nudges, [
      { dir: "w", dx: 0.01, dy: 0 },
      { dir: "w", dx: -0.05, dy: 0 },
    ]);
  } finally {
    globalThis.document = previous;
    dom.window.close();
  }
});

test("paintCanvasText exposes role=link and ARIA14 aria-label on linked text elements and clears them when unlinked", () => {
  const dom = new JSDOM("<main></main>");
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const node = must(dom.window.document.querySelector("main"));
    /** @type {RenderElement} */
    const base = {
      id: "link-text",
      type: "text",
      bounds: [80, 420, 480, 44],
      rotation: 0,
      opacity: 1,
      text: "Read Full Report",
      href: "https://example.com/report",
    };

    paintCanvasText(node, base, false);
    assert.equal(node.getAttribute("role"), "link");
    assert.match(node.getAttribute("aria-label") || "", /Read Full Report/);
    assert.match(node.getAttribute("aria-label") || "", /https:\/\/example\.com\/report/);
    assert.equal(node.dataset.href, "https://example.com/report");
    assert.equal(node.classList.contains("is-link"), true);

    node.replaceChildren();
    paintCanvasText(node, { ...base, href: undefined }, false);
    assert.equal(node.getAttribute("role"), null);
    assert.equal(node.getAttribute("aria-label"), null);
    assert.equal(node.dataset.href, undefined);
    assert.equal(node.classList.contains("is-link"), false);
  } finally {
    globalThis.document = previous;
    dom.window.close();
  }
});
