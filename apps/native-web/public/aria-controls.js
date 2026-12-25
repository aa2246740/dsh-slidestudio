/** Shared ARIA state helpers: keep visual active classes (.on/.is-on/.selected) in sync with ARIA 1.2 states.
 * @typedef {{activeClass?: string, controlsId?: string, getControlsId?: (el: Element) => string | null | undefined, currentValue?: string}} SyncOptions
 */

/** @param {Element} el @param {SyncOptions} options */
const controlsOf = (el, { controlsId, getControlsId }) =>
  (getControlsId ? getControlsId(el) : controlsId)?.trim() || "";

/** @param {Element | null | undefined} button @param {boolean} expanded @param {SyncOptions} [options] */
export function syncDisclosureButton(button, expanded, options = {}) {
  if (!button) return;
  const on = Boolean(expanded);
  button.setAttribute("aria-expanded", String(on));
  if (options.controlsId) button.setAttribute("aria-controls", options.controlsId);
  if (options.activeClass) button.classList.toggle(options.activeClass, on);
}

/** @param {Iterable<Element | null | undefined>} items @param {(item: Element) => boolean} isOn @param {SyncOptions} options @param {(item: Element, on: boolean) => void} paint */
const syncGroup = (items, isOn, { activeClass, ...options }, paint) => {
  for (const item of items) {
    if (!item) continue;
    const on = Boolean(isOn(item));
    paint(item, on);
    const controls = controlsOf(item, options);
    if (controls) item.setAttribute("aria-controls", controls);
    if (activeClass) item.classList.toggle(activeClass, on);
  }
};

/** @param {Element | null | undefined} tablist @param {Iterable<Element | null | undefined>} tabs @param {(tab: Element) => boolean} isSelected @param {SyncOptions} [options] */
export function syncTabGroup(tablist, tabs, isSelected, options = {}) {
  if (tablist) tablist.setAttribute("role", "tablist");
  syncGroup(tabs, isSelected, { activeClass: "on", ...options }, (tab, on) => {
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(on));
  });
}

/** @param {Iterable<Element | null | undefined>} buttons @param {(button: Element) => boolean} isPressed @param {SyncOptions} [options] */
export function syncPressedGroup(buttons, isPressed, options = {}) {
  syncGroup(buttons, isPressed, { activeClass: "on", ...options }, (btn, on) =>
    btn.setAttribute("aria-pressed", String(on)),
  );
}

/** @param {Iterable<Element | null | undefined>} items @param {(item: Element) => boolean} isCurrent @param {SyncOptions} [options] */
export function syncCurrentGroup(items, isCurrent, options = {}) {
  const value = options.currentValue ?? "page";
  syncGroup(items, isCurrent, { activeClass: "is-on", ...options }, (item, on) => {
    if (on) item.setAttribute("aria-current", value);
    else item.removeAttribute("aria-current");
  });
}
