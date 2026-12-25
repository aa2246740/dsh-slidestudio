import assert from "node:assert/strict";
import { test } from "node:test";
import { closeOverlay, focusFirst, openDisclosureSurface, openModalDialog } from "../public/overlay-manager.js";
import { installDom, required } from "./attachment-dom-harness.test.mjs";

test("overlay-manager: modal focus movement, Tab trap, nested confirmation, disclosure, and view switch", async () => {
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
    closeOverlay(menu, { restoreFocus: false });
    assert.equal(menu.hidden, true);
    assert.equal(menuTrigger.getAttribute("aria-expanded"), "false");

    // View switch focus transfer.
    required("home").hidden = true;
    required("settings").hidden = false;
    focusFirst(required("open-settings"), required("settings-title"));
    assert.equal(document.activeElement, required("settings-title"));
    required("settings").hidden = true;
    required("home").hidden = false;
    focusFirst(required("open-settings"));
    assert.equal(document.activeElement, required("open-settings"));

    // Clean close of already-closed dialog is a safe no-op.
    closeOverlay(parent);
    assert.equal(document.activeElement, required("open-settings"));
  } finally {
    await env.restore();
  }
});

test("overlay-manager: menu keys, dynamic tab stops, vanished openers, and IME composition", async () => {
  const env = installDom(`
    <button id="page-first" type="button">First on page</button>
    <button id="opener" type="button">Open</button>
    <button id="menu-opener" type="button">Menu</button>
    <div id="menu" role="menu" hidden>
      <button id="item-1" type="button" role="menuitem">One</button>
      <button id="item-2" type="button" role="menuitem">Two</button>
      <button id="item-3" type="button" role="menuitem">Three</button>
    </div>
    <dialog id="dialog" hidden>
      <button id="first" type="button">First</button>
      <input id="hidden-input" type="hidden" />
      <button id="middle" type="button">Middle</button>
      <button id="last" type="button">Last</button>
      <button id="roving" type="button" tabindex="-1">Not a tab stop</button>
    </dialog>
    <dialog id="empty" hidden><p>Working</p></dialog>
  `);
  /** @param {string} key @param {KeyboardEventInit} [init] */
  const press = (key, init = {}) => {
    const event = new env.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    (document.activeElement || document).dispatchEvent(event);
    return event;
  };
  const activeId = () => document.activeElement?.id;
  try {
    openDisclosureSurface(required("menu"), required("menu-opener"));
    for (const [key, id] of [
      ["ArrowUp", "item-3"],
      ["ArrowDown", "item-1"],
      ["ArrowDown", "item-2"],
      ["End", "item-3"],
      ["Home", "item-1"],
    ]) {
      press(key ?? "");
      assert.equal(activeId(), id, key);
    }
    assert.equal(press("Tab").defaultPrevented, false, "Tab leaves the menu through the trigger");
    assert.equal(required("menu").hidden, true);
    assert.equal(activeId(), "menu-opener");

    required("opener").focus();
    openModalDialog(required("dialog"));
    press("Tab", { shiftKey: true });
    assert.equal(activeId(), "last", "tabindex=-1 is not a tab stop");
    /** @type {HTMLButtonElement} */ (required("last")).disabled = true;
    required("middle").focus();
    press("Tab");
    assert.equal(activeId(), "first", "a control disabled while open leaves the loop");
    press("Escape", { isComposing: true });
    assert.equal(required("dialog").hidden, false, "Escape during IME composition belongs to the IME");
    required("opener").remove();
    press("Escape");
    assert.equal(required("dialog").hidden, true);
    assert.equal(activeId(), "page-first", "focus never drops to body when the opener is gone");

    openModalDialog(required("empty"));
    assert.equal(activeId(), "empty");
    assert.equal(press("Tab").defaultPrevented, true);
    assert.equal(activeId(), "empty");
    closeOverlay(required("empty"), { restoreFocus: false });
  } finally {
    await env.restore();
  }
});
