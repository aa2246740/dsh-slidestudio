export const A11Y_MUTATING_COMMANDS = [
  "setElementAlt",
  "setElementDecorative",
  "setChartDescription",
  "setTableCaption",
  "setTableHeaderRow",
];

/** @param {unknown} value @param {string} key */
function text(value, key) {
  if (value !== null && typeof value !== "string") throw new Error(`${key} must be a string or null`);
  return value;
}

/** @param {unknown} value @param {string} key */
function flag(value, key) {
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean`);
  return value;
}

/**
 * Resolve an accessibility command to an executable thunk, or null if not handled here.
 * @param {{canvas: typeof import("@open-slidestudio/canvas-session")}} native
 * @param {Record<string, unknown>} body
 * @param {import("@open-slidestudio/canvas-session").CanvasSession | null} session
 * @param {string} cmd
 * @returns {(() => void) | null}
 */
export function a11yCommandAction(native, body, session, cmd) {
  if (!session) return null;
  const { canvas } = native;
  if (cmd === "setElementAlt" || cmd === "setElementDecorative") {
    return () => {
      const type = canvas.getSelectedElement(session)?.elementType;
      if (type !== "image" && type !== "icon") throw new Error("selection does not support image or icon metadata");
      const controlId = `element.${type}.a11y.set`;
      if (cmd === "setElementAlt") canvas.setElementAlt(session, controlId, text(body.alt, "alt"));
      else canvas.setElementDecorative(session, controlId, flag(body.decorative, "decorative"));
    };
  }
  if (cmd === "setChartDescription") {
    return () => canvas.setChartDescription(session, "element.chart.a11y.set", text(body.description, "description"));
  }
  if (cmd === "setTableCaption") {
    return () => canvas.setTableCaption(session, "element.table.a11y.set", text(body.caption, "caption"));
  }
  if (cmd === "setTableHeaderRow") {
    return () => canvas.setTableHeaderRow(session, "element.table.a11y.set", flag(body.headerRow, "headerRow"));
  }
  return null;
}
