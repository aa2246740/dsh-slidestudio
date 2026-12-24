/** @import {EditorElement} from "../types/app/editor-dom.js" */
/** Optional chrome lookup. The static IDs keep their native input/dialog/event types.
 * @template {string} Id @param {Id} id
 * @returns {EditorElement<Id> | null} */
export function editorElement(id) {
  return /** @type {EditorElement<Id> | null} */ (document.getElementById(id));
}

/** Only at sites that already required the node; never turn optional UI into required UI.
 * @template {string} Id @param {Id} id */
export function requireEditorElement(id) {
  const element = editorElement(id);
  if (!element) throw new Error(`Missing editor element: ${id}`);
  return element;
}

/** Returns true only when `target` is `#slide` or a descendant inside `#slide`.
 * @param {EventTarget | null | undefined} target
 * @returns {boolean} */
export function isCanvasKeyboardTarget(target) {
  const slide = editorElement("slide");
  if (!slide || !target) return false;
  if (target === slide) return true;
  const NodeCtor = slide.ownerDocument?.defaultView?.Node ?? (typeof Node === "function" ? Node : null);
  return Boolean(NodeCtor && target instanceof NodeCtor && slide.contains(target));
}
