/**
 * Shared vanilla-JS ARIA state helpers for SlideStudio hub and editor controls.
 * Keeps visual active classes (.on, .is-on, .selected) synchronized with
 * standard ARIA 1.2 roles and state attributes.
 */

/**
 * Resolve an optional `aria-controls` ID from either a static string or callback.
 * @param {Element} element
 * @param {string | undefined} controlsId
 * @param {((el: Element) => string | null | undefined) | undefined} getControlsId
 * @returns {string}
 */
function resolveControlsId(element, controlsId, getControlsId) {
  const raw = typeof getControlsId === "function" ? getControlsId(element) : controlsId;
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * Synchronize a disclosure trigger button (`aria-expanded`, optional `aria-controls`,
 * and optional visual active class).
 * @param {Element | null | undefined} button
 * @param {boolean} expanded
 * @param {{ activeClass?: string; controlsId?: string }} [options]
 */
export function syncDisclosureButton(button, expanded, options = {}) {
  if (!button) return;
  const isOpen = Boolean(expanded);
  button.setAttribute("aria-expanded", String(isOpen));
  if (options.controlsId) {
    button.setAttribute("aria-controls", options.controlsId);
  }
  if (options.activeClass) {
    button.classList.toggle(options.activeClass, isOpen);
  }
}

/**
 * Synchronize a tablist container and its tab buttons (`role="tablist"`, `role="tab"`,
 * `aria-selected`, optional `aria-controls`, and active class).
 * @param {Element | null | undefined} tablist
 * @param {Iterable<Element | null | undefined>} tabs
 * @param {(tab: Element) => boolean} isSelected
 * @param {{
 *   activeClass?: string;
 *   controlsId?: string;
 *   getControlsId?: (tab: Element) => string | null | undefined;
 * }} [options]
 */
export function syncTabGroup(tablist, tabs, isSelected, options = {}) {
  if (tablist && tablist.getAttribute("role") !== "tablist") {
    tablist.setAttribute("role", "tablist");
  }
  const activeClass = options.activeClass ?? "on";
  for (const tab of tabs) {
    if (!tab) continue;
    const selected = Boolean(isSelected(tab));
    if (tab.getAttribute("role") !== "tab") {
      tab.setAttribute("role", "tab");
    }
    tab.setAttribute("aria-selected", String(selected));
    const controls = resolveControlsId(tab, options.controlsId, options.getControlsId);
    if (controls) {
      tab.setAttribute("aria-controls", controls);
    }
    if (activeClass) {
      tab.classList.toggle(activeClass, selected);
    }
  }
}

/**
 * Synchronize a group of toggle/filter buttons (`aria-pressed`, optional `aria-controls`,
 * and active class).
 * @param {Iterable<Element | null | undefined>} buttons
 * @param {(button: Element) => boolean} isPressed
 * @param {{
 *   activeClass?: string;
 *   controlsId?: string;
 *   getControlsId?: (button: Element) => string | null | undefined;
 * }} [options]
 */
export function syncPressedGroup(buttons, isPressed, options = {}) {
  const activeClass = options.activeClass ?? "on";
  for (const button of buttons) {
    if (!button) continue;
    const pressed = Boolean(isPressed(button));
    button.setAttribute("aria-pressed", String(pressed));
    const controls = resolveControlsId(button, options.controlsId, options.getControlsId);
    if (controls) {
      button.setAttribute("aria-controls", controls);
    }
    if (activeClass) {
      button.classList.toggle(activeClass, pressed);
    }
  }
}

/**
 * Synchronize a navigation item group (`aria-current`, optional `aria-controls`,
 * and active class).
 * @param {Iterable<Element | null | undefined>} items
 * @param {(item: Element) => boolean} isCurrent
 * @param {{
 *   activeClass?: string;
 *   currentValue?: string;
 *   controlsId?: string;
 *   getControlsId?: (item: Element) => string | null | undefined;
 * }} [options]
 */
export function syncCurrentGroup(items, isCurrent, options = {}) {
  const activeClass = options.activeClass ?? "is-on";
  const currentValue = options.currentValue ?? "page";
  for (const item of items) {
    if (!item) continue;
    const active = Boolean(isCurrent(item));
    if (active) {
      item.setAttribute("aria-current", currentValue);
    } else {
      item.removeAttribute("aria-current");
    }
    const controls = resolveControlsId(item, options.controlsId, options.getControlsId);
    if (controls) {
      item.setAttribute("aria-controls", controls);
    }
    if (activeClass) {
      item.classList.toggle(activeClass, active);
    }
  }
}
