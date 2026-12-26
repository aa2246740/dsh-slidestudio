import { buildChartFallbackDescription, iconA11y, imageA11y, tableA11y } from "./canvas-a11y.js";
import { t } from "./i18n.js";

/** @typedef {import("@open-slidestudio/canvas-session").RenderElement} RenderElement */

/**
 * @typedef {{
 *   allowed: (controlId: string) => boolean;
 *   command: (cmd: string, body?: Record<string, unknown>) => Promise<unknown>;
 *   propertyInput: (labelText: string, input: HTMLElement, hint?: string) => HTMLLabelElement;
 *   propertySwitch: (labelText: string, description: string, checked: boolean, control: string, onChange: (checked: boolean) => void) => HTMLLabelElement;
 *   propertyStateNote: (text: string, tone?: string) => HTMLParagraphElement;
 *   appendPropertyDisclosure: (bar: HTMLElement, key: string, title: string, nodes: HTMLElement[], description?: string, defaultOpen?: boolean) => HTMLDetailsElement | null;
 *   disableForLockedSelection: <T extends HTMLElement>(control: T, anyLocked: boolean) => T;
 * }} A11yInspectorDeps
 */

/**
 * @param {HTMLElement | null} bar
 * @param {RenderElement} el
 * @param {A11yInspectorDeps} deps
 */
export function appendA11yInspectorSection(bar, el, deps) {
  const { type } = el;
  if (!bar || !["image", "icon", "chart", "table"].includes(type)) return;
  const control = `element.${type}.a11y.set`;
  const canEdit = deps.allowed(control);
  const nodes = [];

  /**
   * @param {string} id
   * @param {"alt" | "description" | "caption"} field
   * @param {string} label
   * @param {string} placeholder
   * @param {string} cmd
   * @param {boolean} [disabled]
   */
  function textField(id, field, label, placeholder, cmd, disabled = false) {
    const input = document.createElement(field === "caption" ? "input" : "textarea");
    if (input instanceof HTMLTextAreaElement) input.rows = field === "alt" ? 2 : 3;
    input.id = id;
    input.className = "ctx-input a11y-field";
    input.value = el[field] || "";
    input.placeholder = placeholder;
    input.dataset.control = control;
    input.disabled = disabled || !canEdit;
    input.addEventListener("change", () => {
      const value = input.value.trim();
      if (value !== (el[field] || "")) void deps.command(cmd, { [field]: value || null });
    });
    const row = deps.propertyInput(label, input);
    row.classList.add("is-stacked");
    return row;
  }

  /**
   * @param {string} id
   * @param {string} label
   * @param {string} hint
   * @param {boolean} checked
   * @param {(checked: boolean) => void} change
   */
  function toggle(id, label, hint, checked, change) {
    const row = deps.propertySwitch(label, hint, checked, control, change);
    const input = row.querySelector("input");
    if (input) input.id = id;
    return row;
  }

  if (type === "table") {
    nodes.push(
      textField(
        "ctx-a11y-table-caption",
        "caption",
        t("表格标题"),
        t("仅对屏幕阅读器可见的表格说明"),
        "setTableCaption",
      ),
      toggle(
        "ctx-a11y-table-header",
        t("首行作为标题行"),
        t("开启后，首行将作为列标题供屏幕阅读器关联数据单元格。"),
        tableA11y(el).hasHeaderRow,
        (headerRow) => void deps.command("setTableHeaderRow", { headerRow }),
      ),
    );
  } else if (type === "chart") {
    nodes.push(
      textField(
        "ctx-a11y-chart-desc",
        "description",
        t("图表描述"),
        buildChartFallbackDescription(el),
        "setChartDescription",
      ),
      deps.propertyStateNote(t("留空时将根据图表标题、系列与数据自动生成摘要。")),
    );
  } else {
    const icon = type === "icon";
    const { decorative } = icon ? iconA11y(el) : imageA11y(el);
    const hint = icon ? t("描述图标含义，留空时朗读图标名称") : t("描述图片内容，供屏幕阅读器朗读");
    nodes.push(
      textField("ctx-a11y-alt", "alt", t("替代文本"), hint, "setElementAlt", decorative),
      toggle(
        "ctx-a11y-decorative",
        t("标记为装饰性"),
        t("开启后，屏幕阅读器会跳过此对象。"),
        decorative,
        (decorative) => void deps.command("setElementDecorative", { decorative }),
      ),
    );
  }
  if (el.locked) nodes.forEach((node) => deps.disableForLockedSelection(node, true));
  return deps.appendPropertyDisclosure(bar, "accessibility", t("无障碍"), nodes, "", true);
}
