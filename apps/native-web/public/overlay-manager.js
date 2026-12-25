/**
 * Shared native `<dialog>`, non-modal disclosure (popover/menu), and view-switch
 * focus manager for `apps/native-web/public/`.
 */

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

/**
 * @typedef {object} DialogEntry
 * @property {HTMLElement} dialog
 * @property {HTMLElement | null} trigger
 * @property {HTMLElement | null} previousFocus
 * @property {(() => void) | undefined} onRequestClose
 * @property {(() => void) | undefined} onAfterClose
 * @property {boolean} closeOnBackdrop
 * @property {boolean} nativeModal
 * @property {boolean} syncHidden
 * @property {boolean} syncExpanded
 * @property {(event: Event) => void} onCancel
 * @property {(event: Event) => void} onNativeClose
 * @property {(event: MouseEvent) => void} onBackdropClick
 * @property {(event: KeyboardEvent) => void} onDialogKeydown
 */

/**
 * @typedef {object} DisclosureEntry
 * @property {HTMLElement} surface
 * @property {HTMLElement | null} trigger
 * @property {(() => void) | undefined} onClose
 * @property {(event: KeyboardEvent) => void} onKeydown
 */

/** @type {DialogEntry[]} */
const dialogStack = [];
/** @type {Map<HTMLElement, DisclosureEntry>} */
const openDisclosures = new Map();
/** @type {WeakSet<Document>} */
const boundDocuments = new WeakSet();

/** @param {HTMLElement | null | undefined} node */
function isElementVisible(node) {
  if (!node || !node.isConnected) return false;
  if (node.hidden || node.closest("[hidden]")) return false;
  if (node.getAttribute("aria-hidden") === "true") return false;
  return true;
}

/**
 * Return visible, enabled focusable elements inside a container.
 * @param {ParentNode | null | undefined} container
 * @returns {HTMLElement[]}
 */
export function getFocusableElements(container) {
  if (!container) return [];
  const candidates = [...container.querySelectorAll(FOCUSABLE_SELECTOR)];
  return /** @type {HTMLElement[]} */ (
    candidates.filter((node) => node instanceof HTMLElement && isElementVisible(node))
  );
}

/** @param {HTMLElement | null | undefined} target */
function focusElement(target) {
  if (!target || !target.isConnected) return false;
  if (typeof target.focus !== "function") return false;
  target.focus();
  return document.activeElement === target;
}

/**
 * Focus the preferred target inside a container, falling back to the first
 * focusable descendant or the container itself (`tabindex="-1"`).
 * @param {HTMLElement} container
 * @param {HTMLElement | null} [preferred]
 */
function focusInside(container, preferred = null) {
  if (preferred && isElementVisible(preferred) && focusElement(preferred)) return;
  const focusables = getFocusableElements(container);
  if (focusables.length > 0) {
    focusElement(focusables[0]);
    return;
  }
  if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
  focusElement(container);
}

/** @param {HTMLElement} dialog */
function supportsShowModal(dialog) {
  return (
    typeof HTMLDialogElement !== "undefined" &&
    dialog instanceof HTMLDialogElement &&
    typeof dialog.showModal === "function"
  );
}

/**
 * Check whether a modal `<dialog>` (or fallback container) is currently open.
 * @param {HTMLElement | null | undefined} dialog
 * @returns {boolean}
 */
export function isModalDialogOpen(dialog) {
  if (!dialog) return false;
  if (supportsShowModal(dialog)) return /** @type {HTMLDialogElement} */ (dialog).open;
  return !dialog.hidden || dialog.hasAttribute("open");
}

/** @param {KeyboardEvent} event @param {HTMLElement} container */
function trapTabWithin(event, container) {
  if (event.key !== "Tab") return;
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    focusElement(container);
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/** @param {DialogEntry} entry */
function requestCloseEntry(entry) {
  if (entry.onRequestClose) {
    entry.onRequestClose();
    return;
  }
  closeModalDialog(entry.dialog, { restoreFocus: true });
}

function ensureGlobalEscapeListener() {
  if (typeof document === "undefined" || boundDocuments.has(document)) return;
  boundDocuments.add(document);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    while (dialogStack.length && !dialogStack[dialogStack.length - 1].dialog.isConnected) {
      dialogStack.pop();
    }
    const topDialog = dialogStack[dialogStack.length - 1];
    if (topDialog) {
      // Native `<dialog>` opened via `showModal()` emits a `cancel` event on Escape.
      // Only handle document-level Escape here for non-native (e.g. jsdom) fallbacks.
      if (!topDialog.nativeModal) {
        event.preventDefault();
        requestCloseEntry(topDialog);
      }
      return;
    }
    const entries = [...openDisclosures.values()].filter((item) => item.surface.isConnected && !item.surface.hidden);
    const topDisclosure = entries[entries.length - 1];
    if (topDisclosure) {
      event.preventDefault();
      closeDisclosureSurface(topDisclosure.surface, topDisclosure.trigger, { restoreFocus: true });
    }
  });
}

/** @param {DialogEntry} entry */
function detachDialogEntry(entry) {
  entry.dialog.removeEventListener("cancel", entry.onCancel);
  entry.dialog.removeEventListener("close", entry.onNativeClose);
  entry.dialog.removeEventListener("click", entry.onBackdropClick);
  entry.dialog.removeEventListener("keydown", entry.onDialogKeydown);
  const idx = dialogStack.indexOf(entry);
  if (idx >= 0) dialogStack.splice(idx, 1);
}

/** @param {DialogEntry} entry @param {boolean} restoreFocus */
function finalizeDialogClose(entry, restoreFocus) {
  detachDialogEntry(entry);
  if (entry.syncHidden) entry.dialog.hidden = true;
  entry.dialog.removeAttribute("open");
  if (entry.syncExpanded) {
    entry.trigger?.setAttribute("aria-expanded", "false");
  }
  entry.onAfterClose?.();
  if (!restoreFocus) return;
  const fallback = entry.trigger ?? entry.previousFocus;
  const preferred = entry.previousFocus && entry.previousFocus.isConnected ? entry.previousFocus : fallback;
  if (preferred && isElementVisible(preferred)) {
    focusElement(preferred);
  } else if (fallback && isElementVisible(fallback)) {
    focusElement(fallback);
  }
}

/**
 * Open a modal `<dialog>` using `showModal()` (with jsdom fallback), move focus
 * inside, trap Tab, and restore focus to the trigger when closed.
 * @param {HTMLElement | null | undefined} dialog
 * @param {{
 *   trigger?: HTMLElement | null,
 *   initialFocus?: HTMLElement | null,
 *   closeOnBackdrop?: boolean,
 *   syncHidden?: boolean,
 *   syncExpanded?: boolean,
 *   onRequestClose?: () => void,
 *   onAfterClose?: () => void,
 * }} [options]
 */
export function openModalDialog(dialog, options = {}) {
  if (!dialog) return;
  ensureGlobalEscapeListener();
  const existing = dialogStack.find((item) => item.dialog === dialog);
  if (existing) {
    focusInside(dialog, options.initialFocus ?? null);
    return;
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const trigger = options.trigger ?? null;
  const previousFocus = active && active !== document.body ? active : trigger;
  const nativeModal = supportsShowModal(dialog);
  const syncHidden = options.syncHidden ?? (!nativeModal || dialog.hasAttribute("hidden"));
  const syncExpanded =
    options.syncExpanded ??
    Boolean(trigger?.hasAttribute("aria-expanded") || trigger?.getAttribute("aria-haspopup") === "dialog");

  /** @type {DialogEntry} */
  const entry = {
    dialog,
    trigger,
    previousFocus,
    onRequestClose: options.onRequestClose,
    onAfterClose: options.onAfterClose,
    closeOnBackdrop: options.closeOnBackdrop ?? true,
    nativeModal,
    syncHidden,
    syncExpanded,
    onCancel: (event) => {
      event.preventDefault();
      requestCloseEntry(entry);
    },
    onNativeClose: () => {
      finalizeDialogClose(entry, true);
    },
    onBackdropClick: (event) => {
      if (entry.closeOnBackdrop && event.target === dialog) {
        requestCloseEntry(entry);
      }
    },
    onDialogKeydown: (event) => {
      if (event.key === "Tab") {
        trapTabWithin(event, dialog);
      } else if (event.key === "Escape" && !entry.nativeModal) {
        event.preventDefault();
        event.stopPropagation();
        requestCloseEntry(entry);
      }
    },
  };

  dialogStack.push(entry);
  dialog.addEventListener("cancel", entry.onCancel);
  dialog.addEventListener("close", entry.onNativeClose);
  dialog.addEventListener("click", entry.onBackdropClick);
  dialog.addEventListener("keydown", entry.onDialogKeydown);

  dialog.hidden = false;
  if (syncExpanded) {
    trigger?.setAttribute("aria-expanded", "true");
  }
  if (nativeModal) {
    const nativeDialog = /** @type {HTMLDialogElement} */ (dialog);
    if (!nativeDialog.open) nativeDialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
  focusInside(dialog, options.initialFocus ?? null);
}

/**
 * Close a managed modal `<dialog>` and optionally restore focus.
 * @param {HTMLElement | null | undefined} dialog
 * @param {{ restoreFocus?: boolean }} [options]
 */
export function closeModalDialog(dialog, { restoreFocus = true } = {}) {
  if (!dialog) return;
  const entry = dialogStack.find((item) => item.dialog === dialog);
  if (!entry) {
    if (supportsShowModal(dialog) && /** @type {HTMLDialogElement} */ (dialog).open) {
      /** @type {HTMLDialogElement} */ (dialog).close();
    }
    dialog.hidden = true;
    dialog.removeAttribute("open");
    return;
  }
  if (entry.nativeModal && /** @type {HTMLDialogElement} */ (dialog).open) {
    // Detach before `close()` so `onNativeClose` does not double-run with forced restoreFocus=true.
    detachDialogEntry(entry);
    /** @type {HTMLDialogElement} */ (dialog).close();
    finalizeDialogClose(entry, restoreFocus);
    return;
  }
  finalizeDialogClose(entry, restoreFocus);
}

/**
 * Open a non-modal popover or dropdown menu (`#style-pop`, `#kind-menu`, `#layout-menu`),
 * update `aria-expanded`, move focus inside, and bind Escape dismissal.
 * @param {HTMLElement | null | undefined} surface
 * @param {HTMLElement | null | undefined} trigger
 * @param {{ initialFocus?: HTMLElement | null, onClose?: () => void }} [options]
 */
export function openDisclosureSurface(surface, trigger = null, options = {}) {
  if (!surface) return;
  ensureGlobalEscapeListener();
  const existing = openDisclosures.get(surface);
  if (existing) {
    surface.removeEventListener("keydown", existing.onKeydown);
    openDisclosures.delete(surface);
  }
  /** @type {DisclosureEntry} */
  const entry = {
    surface,
    trigger: trigger ?? null,
    onClose: options.onClose,
    onKeydown: (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeDisclosureSurface(surface, trigger ?? null, { restoreFocus: true });
    },
  };
  openDisclosures.set(surface, entry);
  surface.addEventListener("keydown", entry.onKeydown);
  surface.hidden = false;
  trigger?.setAttribute("aria-expanded", "true");
  focusInside(surface, options.initialFocus ?? null);
}

/**
 * Close a non-modal popover or dropdown menu and update `aria-expanded`.
 * @param {HTMLElement | null | undefined} surface
 * @param {HTMLElement | null | undefined} [trigger]
 * @param {{ restoreFocus?: boolean }} [options]
 */
export function closeDisclosureSurface(surface, trigger = null, { restoreFocus = false } = {}) {
  if (!surface) return;
  const entry = openDisclosures.get(surface);
  if (entry) {
    surface.removeEventListener("keydown", entry.onKeydown);
    openDisclosures.delete(surface);
  }
  const wasOpen = !surface.hidden;
  surface.hidden = true;
  const resolvedTrigger = trigger ?? entry?.trigger ?? null;
  resolvedTrigger?.setAttribute("aria-expanded", "false");
  if (wasOpen) entry?.onClose?.();
  if (restoreFocus && resolvedTrigger && isElementVisible(resolvedTrigger)) {
    focusElement(resolvedTrigger);
  }
}

/**
 * Move focus predictably during a view switch (such as `showSettings`) so focus
 * never drops to `document.body`.
 * @param {HTMLElement | null | undefined} target
 * @param {{ fallbackContainer?: HTMLElement | null }} [options]
 */
export function transferViewFocus(target, { fallbackContainer = null } = {}) {
  if (target && isElementVisible(target)) {
    if (!target.hasAttribute("tabindex") && !target.matches(FOCUSABLE_SELECTOR)) {
      target.setAttribute("tabindex", "-1");
    }
    if (focusElement(target)) return;
  }
  if (fallbackContainer && isElementVisible(fallbackContainer)) {
    focusInside(fallbackContainer);
  }
}
