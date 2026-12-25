const FOCUSABLE =
  "a[href],area[href],button:not([disabled]),input:not([disabled]):not([type='hidden']),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])";

/** @type {any[]} */
const dialogs = [];
/** @type {Map<HTMLElement, HTMLElement | null>} */
const disclosures = new Map();
/** @type {WeakSet<Document>} */
const boundDocs = new WeakSet();

/** @param {HTMLElement | null | undefined} el */
const isVisible = (el) =>
  Boolean(el?.isConnected && !el.hidden && !el.closest("[hidden]") && el.getAttribute("aria-hidden") !== "true");

/** @param {ParentNode} root @returns {HTMLElement[]} */
const focusables = (root) =>
  /** @type {HTMLElement[]} */ (
    [...root.querySelectorAll(FOCUSABLE)].filter((n) => n instanceof HTMLElement && isVisible(n))
  );

/** @param {HTMLElement | null | undefined} el */
function focusEl(el) {
  if (!el?.isConnected || typeof el.focus !== "function") return false;
  el.focus();
  return document.activeElement === el;
}

/** @param {HTMLElement} root @param {HTMLElement | null} [preferred] */
function focusInside(root, preferred = null) {
  if (preferred && isVisible(preferred) && focusEl(preferred)) return;
  const list = focusables(root);
  if (list.length) {
    focusEl(list[0]);
    return;
  }
  if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
  focusEl(root);
}

/** @param {HTMLElement} el @returns {el is HTMLDialogElement} */
const isNative = (el) =>
  typeof HTMLDialogElement !== "undefined" && el instanceof HTMLDialogElement && typeof el.showModal === "function";

/** @param {HTMLElement | null | undefined} dialog */
export const isModalDialogOpen = (dialog) =>
  Boolean(dialog && (isNative(dialog) ? dialog.open : !dialog.hidden || dialog.hasAttribute("open")));

/** @param {KeyboardEvent} ev @param {HTMLElement} root */
function trapTab(ev, root) {
  const list = focusables(root);
  if (!list.length) {
    ev.preventDefault();
    focusEl(root);
    return;
  }
  const active = document.activeElement;
  const first = list[0];
  const last = list[list.length - 1];
  if (ev.shiftKey && (active === first || !root.contains(active))) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && (active === last || !root.contains(active))) {
    ev.preventDefault();
    first.focus();
  }
}

/** @param {any} entry */
const requestClose = (entry) =>
  entry.onRequestClose ? entry.onRequestClose() : closeModalDialog(entry.dialog, { restoreFocus: true });

function bindEscape() {
  if (typeof document === "undefined" || boundDocs.has(document)) return;
  boundDocs.add(document);
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || ev.defaultPrevented) return;
    while (dialogs.length && !dialogs[dialogs.length - 1].dialog.isConnected) dialogs.pop();
    const top = dialogs[dialogs.length - 1];
    if (top) {
      if (!top.nativeModal) {
        ev.preventDefault();
        requestClose(top);
      }
      return;
    }
    const open = [...disclosures.entries()].filter(([s]) => s.isConnected && !s.hidden);
    const last = open[open.length - 1];
    if (last) {
      ev.preventDefault();
      closeDisclosureSurface(last[0], last[1], { restoreFocus: true });
    }
  });
}

/** @param {any} entry */
function detach(entry) {
  for (const [t, fn] of entry.on) entry.dialog.removeEventListener(t, fn);
  const i = dialogs.indexOf(entry);
  if (i >= 0) dialogs.splice(i, 1);
}

/** @param {any} entry @param {boolean} restoreFocus */
function finishClose(entry, restoreFocus) {
  detach(entry);
  if (entry.syncHidden) entry.dialog.hidden = true;
  entry.dialog.removeAttribute("open");
  if (entry.syncExpanded) entry.trigger?.setAttribute("aria-expanded", "false");
  if (!restoreFocus) return;
  const target = entry.prev?.isConnected && isVisible(entry.prev) ? entry.prev : (entry.trigger ?? entry.prev);
  if (target && isVisible(target)) focusEl(target);
}

/**
 * @param {HTMLElement | null | undefined} dialog
 * @param {{ trigger?: HTMLElement | null, initialFocus?: HTMLElement | null, syncHidden?: boolean, syncExpanded?: boolean, onRequestClose?: () => void }} [opts]
 */
export function openModalDialog(dialog, opts = {}) {
  if (!dialog) return;
  bindEscape();
  if (dialogs.some((d) => d.dialog === dialog)) {
    focusInside(dialog, opts.initialFocus ?? null);
    return;
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const trigger = opts.trigger ?? null;
  const nativeModal = isNative(dialog);
  const syncExpanded =
    opts.syncExpanded ??
    Boolean(trigger?.hasAttribute("aria-expanded") || trigger?.getAttribute("aria-haspopup") === "dialog");
  /** @type {any} */
  const entry = {
    dialog,
    trigger,
    prev: active && active !== document.body ? active : trigger,
    onRequestClose: opts.onRequestClose,
    nativeModal,
    syncHidden: opts.syncHidden ?? (!nativeModal || dialog.hasAttribute("hidden")),
    syncExpanded,
    on: [],
  };
  entry.on = [
    [
      "cancel",
      /** @param {Event} ev */ (ev) => {
        ev.preventDefault();
        requestClose(entry);
      },
    ],
    ["close", () => finishClose(entry, true)],
    [
      "click",
      /** @param {MouseEvent} ev */ (ev) => {
        if (ev.target === dialog) requestClose(entry);
      },
    ],
    [
      "keydown",
      /** @param {KeyboardEvent} ev */ (ev) => {
        if (ev.key === "Tab") trapTab(ev, dialog);
      },
    ],
  ];
  dialogs.push(entry);
  for (const [t, fn] of entry.on) dialog.addEventListener(t, fn);
  dialog.hidden = false;
  if (syncExpanded) trigger?.setAttribute("aria-expanded", "true");
  if (nativeModal) {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
  focusInside(dialog, opts.initialFocus ?? null);
}

/** @param {HTMLElement | null | undefined} dialog @param {{ restoreFocus?: boolean }} [opts] */
export function closeModalDialog(dialog, { restoreFocus = true } = {}) {
  if (!dialog) return;
  const entry = dialogs.find((d) => d.dialog === dialog);
  if (!entry) {
    if (isNative(dialog) && dialog.open) dialog.close();
    dialog.hidden = true;
    dialog.removeAttribute("open");
    return;
  }
  if (entry.nativeModal && isNative(dialog) && dialog.open) {
    detach(entry);
    dialog.close();
  }
  finishClose(entry, restoreFocus);
}

/** @param {HTMLElement | null | undefined} surface @param {HTMLElement | null | undefined} [trigger] @param {{ initialFocus?: HTMLElement | null }} [opts] */
export function openDisclosureSurface(surface, trigger = null, opts = {}) {
  if (!surface) return;
  bindEscape();
  disclosures.set(surface, trigger ?? null);
  surface.hidden = false;
  trigger?.setAttribute("aria-expanded", "true");
  focusInside(surface, opts.initialFocus ?? null);
}

/** @param {HTMLElement | null | undefined} surface @param {HTMLElement | null | undefined} [trigger] @param {{ restoreFocus?: boolean }} [opts] */
export function closeDisclosureSurface(surface, trigger = null, { restoreFocus = false } = {}) {
  if (!surface) return;
  const prevTrigger = disclosures.get(surface) ?? null;
  disclosures.delete(surface);
  surface.hidden = true;
  const target = trigger ?? prevTrigger;
  target?.setAttribute("aria-expanded", "false");
  if (restoreFocus && target && isVisible(target)) focusEl(target);
}

/** @param {HTMLElement | null | undefined} target @param {{ fallbackContainer?: HTMLElement | null }} [opts] */
export function transferViewFocus(target, { fallbackContainer = null } = {}) {
  if (target && isVisible(target)) {
    if (!target.hasAttribute("tabindex") && !target.matches(FOCUSABLE)) target.setAttribute("tabindex", "-1");
    if (focusEl(target)) return;
  }
  if (fallbackContainer && isVisible(fallbackContainer)) focusInside(fallbackContainer);
}
