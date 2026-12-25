/** @typedef {HTMLElement | null | undefined} Target */

/** Open overlays, topmost last. @type {{surface: HTMLElement, returnTo: Target[], close: () => void}[]} */
let stack = [];

/** @param {HTMLElement} node */
const isShown = (node) => node.checkVisibility?.({ visibilityProperty: true }) ?? !node.closest("[hidden]");

/** @param {HTMLElement} surface @returns {HTMLElement[]} */
const tabStops = (surface) =>
  [.../** @type {NodeListOf<HTMLElement>} */ (surface.querySelectorAll("*"))].filter(
    (node) => node.tabIndex >= 0 && !node.matches(":disabled,[type=hidden]") && isShown(node),
  );

/** Focus the first target that accepts it. @param {Target[]} targets */
export const focusFirst = (...targets) =>
  targets.some((node) => {
    if (node?.isConnected && isShown(node)) node.focus();
    return node && node === document.activeElement && node !== document.body;
  });

/** @param {KeyboardEvent} event @param {HTMLElement} surface @param {number} index @param {number} last */
function trapTab({ key, shiftKey }, surface, index, last) {
  if (key !== "Tab" || !surface.hasAttribute("open")) return;
  if (shiftKey && index < 1) return last;
  if (!shiftKey && (index < 0 || index === last)) return 0;
}

/** @param {KeyboardEvent} event */
function onKeydown(event) {
  stack = stack.filter(({ surface }) => document.contains(surface));
  const top = stack.at(-1);
  if (!top || event.defaultPrevented || event.isComposing) return;
  const { key } = event;
  // Not left to native `cancel`: Chrome makes a second Escape uncancelable, which skips close guards.
  if (key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    return top.close();
  }
  const stops = tabStops(top.surface);
  const index = stops.findIndex((node) => node === document.activeElement);
  const last = stops.length - 1;
  const isMenu = top.surface.getAttribute("role") === "menu";
  if (isMenu && key === "Tab") return top.close();
  const next = isMenu
    ? { ArrowDown: index < last ? index + 1 : 0, ArrowUp: index > 0 ? index - 1 : last, Home: 0, End: last }[key]
    : trapTab(event, top.surface, index, last);
  if (next === undefined) return;
  event.preventDefault();
  stops[next]?.focus();
}

/** @param {HTMLElement} surface @param {Target[]} returnTo @param {() => void} close */
function show(surface, returnTo, close) {
  document.addEventListener("keydown", onKeydown);
  stack.push({ surface, returnTo, close });
  surface.hidden = false;
  returnTo[0]?.setAttribute("aria-expanded", "true");
}

/** @param {HTMLElement} surface @param {Target} [initialFocus] */
function focusInside(surface, initialFocus) {
  if (focusFirst(initialFocus, ...tabStops(surface))) return;
  surface.tabIndex = -1;
  surface.focus();
}

/**
 * @param {Target} surface
 * @param {{trigger?: Target, initialFocus?: Target, onRequestClose?: () => void}} [options]
 *   `onRequestClose` replaces the default close on Escape and backdrop clicks.
 */
export function openModalDialog(surface, { trigger, initialFocus, onRequestClose } = {}) {
  const dialog = /** @type {HTMLDialogElement} */ (surface);
  if (!dialog || stack.some((item) => item.surface === dialog)) return;
  const close = onRequestClose ?? (() => closeOverlay(dialog));
  show(dialog, [trigger, /** @type {HTMLElement} */ (document.activeElement)], close);
  let pressed = false;
  // A text drag released on the backdrop also fires `click` on the dialog.
  dialog.onmousedown = ({ target }) => (pressed = target === dialog);
  dialog.onclick = ({ target }) => pressed && target === dialog && close();
  dialog.oncancel = (event) => {
    // A dismissed file picker bubbles `cancel` too.
    if (event.target !== dialog) return;
    event.preventDefault();
    close();
  };
  // Queued by the browser, so it can arrive after a reopen.
  dialog.onclose = () => dialog.open || closeOverlay(dialog);
  if (!dialog.showModal) dialog.setAttribute("open", "");
  else if (!dialog.open) dialog.showModal();
  focusInside(dialog, initialFocus);
}

/** Open a non-modal popover or menu. @param {Target} surface @param {Target} trigger */
export function openDisclosureSurface(surface, trigger) {
  if (!surface) return;
  show(surface, [trigger], () => closeOverlay(surface));
  focusInside(surface);
}

/**
 * Focus returns to the opener, else `fallback`, else the surface below.
 * @param {Target} surface
 * @param {{restoreFocus?: boolean, fallback?: Target}} [options]
 */
export function closeOverlay(surface, { restoreFocus = true, fallback } = {}) {
  if (!surface) return;
  const entry = stack.find((item) => item.surface === surface);
  stack = stack.filter((item) => item !== entry);
  surface.hidden = true;
  const dialog = /** @type {HTMLDialogElement} */ (surface);
  if (dialog.open) dialog.close?.();
  dialog.removeAttribute("open");
  if (!entry) return;
  entry.returnTo[0]?.setAttribute("aria-expanded", "false");
  if (restoreFocus) focusFirst(...entry.returnTo, fallback, ...tabStops(stack.at(-1)?.surface ?? document.body));
}
