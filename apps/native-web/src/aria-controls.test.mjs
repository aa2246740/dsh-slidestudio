import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { syncCurrentGroup, syncDisclosureButton, syncPressedGroup, syncTabGroup } from "../public/aria-controls.js";

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

test("syncDisclosureButton updates aria-expanded, aria-controls, and optional activeClass", () => {
  const dom = new JSDOM('<button id="btn" type="button">Notes</button>');
  const btn = dom.window.document.getElementById("btn");

  syncDisclosureButton(btn, true, { controlsId: "notes-panel", activeClass: "on" });
  assert.equal(btn?.getAttribute("aria-expanded"), "true");
  assert.equal(btn?.getAttribute("aria-controls"), "notes-panel");
  assert.equal(btn?.classList.contains("on"), true);

  syncDisclosureButton(btn, false, { controlsId: "notes-panel", activeClass: "on" });
  assert.equal(btn?.getAttribute("aria-expanded"), "false");
  assert.equal(btn?.classList.contains("on"), false);

  // Null-safe no-op
  syncDisclosureButton(null, true);
});

test("syncTabGroup updates role=tablist, role=tab, aria-selected, aria-controls, and activeClass", () => {
  const dom = new JSDOM(
    '<div id="tabs"><button data-lib="shape">Shape</button><button data-lib="line">Line</button></div>',
  );
  const tablist = dom.window.document.getElementById("tabs");
  const buttons = tablist ? [...tablist.querySelectorAll("button")] : [];

  syncTabGroup(tablist, buttons, (/** @type {Element} */ el) => el.getAttribute("data-lib") === "line", {
    activeClass: "on",
    getControlsId: (/** @type {Element} */ el) => `lib-${el.getAttribute("data-lib")}`,
  });

  assert.equal(tablist?.getAttribute("role"), "tablist");
  assert.equal(buttons[0].getAttribute("role"), "tab");
  assert.equal(buttons[0].getAttribute("aria-selected"), "false");
  assert.equal(buttons[0].getAttribute("aria-controls"), "lib-shape");
  assert.equal(buttons[0].classList.contains("on"), false);

  assert.equal(buttons[1].getAttribute("role"), "tab");
  assert.equal(buttons[1].getAttribute("aria-selected"), "true");
  assert.equal(buttons[1].getAttribute("aria-controls"), "lib-line");
  assert.equal(buttons[1].classList.contains("on"), true);
});

test("syncPressedGroup updates aria-pressed, aria-controls, and activeClass", () => {
  const dom = new JSDOM(
    '<div id="cats"><button data-group="">All</button><button data-group="basic">Basic</button></div>',
  );
  const buttons = [...dom.window.document.querySelectorAll("#cats button")];

  syncPressedGroup(buttons, (/** @type {Element} */ el) => el.getAttribute("data-group") === "basic", {
    activeClass: "on",
    controlsId: "shape-grid",
  });

  assert.equal(buttons[0].getAttribute("aria-pressed"), "false");
  assert.equal(buttons[0].getAttribute("aria-controls"), "shape-grid");
  assert.equal(buttons[0].classList.contains("on"), false);

  assert.equal(buttons[1].getAttribute("aria-pressed"), "true");
  assert.equal(buttons[1].getAttribute("aria-controls"), "shape-grid");
  assert.equal(buttons[1].classList.contains("on"), true);
});

test("syncCurrentGroup updates aria-current, aria-controls, and activeClass", () => {
  const dom = new JSDOM(
    '<nav class="settings-nav"><button data-settings-pane="models">Models</button><button data-settings-pane="tools">Tools</button></nav>',
  );
  const items = [...dom.window.document.querySelectorAll("[data-settings-pane]")];

  syncCurrentGroup(items, (/** @type {Element} */ el) => el.getAttribute("data-settings-pane") === "tools", {
    activeClass: "is-on",
    currentValue: "page",
    getControlsId: (/** @type {Element} */ el) => `pane-${el.getAttribute("data-settings-pane")}`,
  });

  assert.equal(items[0].getAttribute("aria-current"), null);
  assert.equal(items[0].getAttribute("aria-controls"), "pane-models");
  assert.equal(items[0].classList.contains("is-on"), false);

  assert.equal(items[1].getAttribute("aria-current"), "page");
  assert.equal(items[1].getAttribute("aria-controls"), "pane-tools");
  assert.equal(items[1].classList.contains("is-on"), true);
});

test("index.html satisfies static label, role, and ARIA state contracts", () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  const { document } = new JSDOM(html).window;

  const slide = document.getElementById("slide");
  assert.equal(slide?.getAttribute("role"), "region");
  assert.ok(slide?.getAttribute("aria-label"));

  const shapeSearch = document.getElementById("shape-search");
  assert.ok(shapeSearch?.getAttribute("aria-label"));
  assert.ok(shapeSearch?.getAttribute("data-i18n-aria-label"));

  const sparkles = document.getElementById("btn-sparkles");
  assert.equal(sparkles?.getAttribute("aria-label"), null);
  assert.equal(sparkles?.getAttribute("aria-controls"), "work-chat");
  assert.equal(sparkles?.getAttribute("aria-expanded"), "false");

  const zoomLabel = document.getElementById("zoom-label");
  assert.ok(zoomLabel?.getAttribute("aria-label")?.includes(zoomLabel.textContent?.trim() || ""));

  for (const glyph of document.querySelectorAll(".insert-btn .insert-glyph")) {
    assert.equal(glyph.getAttribute("aria-hidden"), "true");
  }

  const notesLink = document.getElementById("btn-notes-link");
  assert.equal(notesLink?.getAttribute("aria-expanded"), "false");
  assert.equal(notesLink?.getAttribute("aria-controls"), "notes-panel");

  const libTabs = document.getElementById("lib-tabs");
  assert.equal(libTabs?.getAttribute("role"), "tablist");
  assert.equal(document.querySelector('#lib-tabs [data-lib="shape"]')?.getAttribute("role"), "tab");
  assert.equal(document.querySelector('#lib-tabs [data-lib="shape"]')?.getAttribute("aria-selected"), "true");
  assert.equal(document.querySelector('#lib-tabs [data-lib="line"]')?.getAttribute("aria-selected"), "false");

  assert.equal(document.getElementById("export-pptx")?.getAttribute("aria-pressed"), "true");
  assert.equal(document.getElementById("export-pdf")?.getAttribute("aria-pressed"), "false");
  assert.equal(document.getElementById("export-png")?.getAttribute("aria-pressed"), "false");
});

test("hub.html satisfies static disabled-control, tablist, and settings-nav ARIA contracts", () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, "hub.html"), "utf8");
  const { document } = new JSDOM(html).window;

  assert.equal(document.querySelectorAll("span[aria-label]").length, 0);
  assert.equal(document.querySelectorAll("span.disabled-menu-option").length, 0);

  const disabledButtons = [
    ...document.querySelectorAll("#kind-menu button.disabled-menu-option, #layout-menu button.disabled-menu-option"),
  ];
  assert.equal(disabledButtons.length, 3);
  for (const btn of disabledButtons) {
    assert.equal(btn.getAttribute("aria-disabled"), "true");
    assert.equal(btn.hasAttribute("disabled"), false);
    assert.ok(btn.getAttribute("data-tip"));
  }

  const tabs = document.getElementById("tabs");
  assert.equal(tabs?.getAttribute("role"), "tablist");

  const activeSettingsBtn = document.querySelector('.settings-nav [data-settings-pane="models"]');
  assert.equal(activeSettingsBtn?.getAttribute("aria-current"), "page");
  assert.equal(activeSettingsBtn?.getAttribute("aria-controls"), "pane-models");
});
