/**
 * Server-side command dispatch for element accessibility controls.
 * Kept in its own module so server.mjs stays within its complexity baseline.
 */

export const A11Y_MUTATING_COMMANDS = [
  "setElementAlt",
  "setElementDecorative",
  "setChartDescription",
  "setTableCaption",
  "setTableHeaderRow",
];

/**
 * Resolve an accessibility command to an executable thunk, or null if not handled here.
 * @param {any} native
 * @param {Record<string, any>} body
 * @param {any} session
 * @param {string} cmd
 * @returns {(() => void) | null}
 */
export function a11yCommandAction(native, body, session, cmd) {
  if (cmd === "setElementAlt") {
    return () => {
      const selected = native.canvas.getSelectedElement(session);
      const controlId = selected?.elementType === "icon" ? "element.icon.a11y.set" : "element.image.a11y.set";
      native.canvas.setElementAlt(session, controlId, body.alt == null ? null : String(body.alt));
    };
  }
  if (cmd === "setElementDecorative") {
    return () => {
      const selected = native.canvas.getSelectedElement(session);
      const controlId = selected?.elementType === "icon" ? "element.icon.a11y.set" : "element.image.a11y.set";
      native.canvas.setElementDecorative(session, controlId, Boolean(body.decorative));
    };
  }
  if (cmd === "setChartDescription") {
    return () => {
      native.canvas.setChartDescription(
        session,
        "element.chart.a11y.set",
        body.description == null ? null : String(body.description),
      );
    };
  }
  if (cmd === "setTableCaption") {
    return () => {
      native.canvas.setTableCaption(
        session,
        "element.table.a11y.set",
        body.caption == null ? null : String(body.caption),
      );
    };
  }
  if (cmd === "setTableHeaderRow") {
    return () => {
      native.canvas.setTableHeaderRow(session, "element.table.a11y.set", Boolean(body.headerRow));
    };
  }
  return null;
}
