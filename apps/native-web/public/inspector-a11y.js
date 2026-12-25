import { buildChartFallbackDescription } from "./canvas-a11y.js";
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
 * @param {string} id
 * @param {string} value
 * @param {string} placeholder
 * @param {string} control
 * @param {string} ariaLabel
 * @param {boolean} disabled
 * @param {number} rows
 * @param {(next: string) => void} onChange
 */
function a11yTextarea(id, value, placeholder, control, ariaLabel, disabled, rows, onChange) {
  const area = document.createElement("textarea");
  area.id = id;
  area.rows = rows;
  area.className = "ctx-input a11y-textarea";
  area.value = value;
  area.placeholder = placeholder;
  area.setAttribute("data-control", control);
  area.setAttribute("aria-label", ariaLabel);
  area.disabled = disabled;
  area.addEventListener("change", () => onChange(area.value));
  return area;
}

/**
 * @param {RenderElement} el
 * @param {A11yInspectorDeps} deps
 * @returns {HTMLElement[]}
 */
function buildImageOrIconNodes(el, deps) {
  const isIcon = el.type === "icon";
  const control = isIcon ? "element.icon.a11y.set" : "element.image.a11y.set";
  const canEdit = deps.allowed(control);
  const decorative = isIcon ? el.decorative !== false && !el.alt : Boolean(el.decorative);
  const altInput = a11yTextarea(
    "ctx-a11y-alt",
    el.alt || "",
    isIcon ? t("描述图标含义，留空时将作为装饰图标隐藏") : t("描述图片内容，供屏幕阅读器朗读"),
    control,
    t("替代文本"),
    !canEdit || decorative,
    2,
    (next) => {
      void deps.command("setElementAlt", { alt: next.trim() || null });
    },
  );
  const altField = deps.propertyInput(t("替代文本"), altInput);
  altField.classList.add("is-stacked");
  const decorativeRow = document.createElement("label");
  decorativeRow.className = "a11y-checkbox-row";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.id = "ctx-a11y-decorative";
  checkbox.checked = decorative;
  checkbox.setAttribute("data-control", control);
  checkbox.setAttribute("aria-label", t("标记为装饰性"));
  checkbox.disabled = !canEdit;
  checkbox.addEventListener("change", () => {
    void deps.command("setElementDecorative", { decorative: checkbox.checked });
  });
  const labelSpan = document.createElement("span");
  labelSpan.textContent = t("标记为装饰性");
  decorativeRow.append(checkbox, labelSpan);
  const note = deps.propertyStateNote(t("在编辑和演示视图中由屏幕阅读器朗读。"));
  return [altField, decorativeRow, note];
}

/**
 * @param {RenderElement} el
 * @param {A11yInspectorDeps} deps
 * @returns {HTMLElement[]}
 */
function buildChartNodes(el, deps) {
  const control = "element.chart.a11y.set";
  const canEdit = deps.allowed(control);
  const fallback = buildChartFallbackDescription(el);
  const descInput = a11yTextarea(
    "ctx-a11y-chart-desc",
    el.description || "",
    fallback,
    control,
    t("图表描述"),
    !canEdit,
    3,
    (next) => {
      void deps.command("setChartDescription", { description: next.trim() || null });
    },
  );
  const descField = deps.propertyInput(t("图表描述"), descInput);
  descField.classList.add("is-stacked");
  const note = deps.propertyStateNote(t("留空时将根据图表标题、系列与数据自动生成摘要。"));
  return [descField, note];
}

/**
 * @param {RenderElement} el
 * @param {A11yInspectorDeps} deps
 * @returns {HTMLElement[]}
 */
function buildTableNodes(el, deps) {
  const control = "element.table.a11y.set";
  const canEdit = deps.allowed(control);
  const caption = document.createElement("input");
  caption.type = "text";
  caption.id = "ctx-a11y-table-caption";
  caption.className = "ctx-input";
  caption.value = el.caption || "";
  caption.placeholder = t("仅对屏幕阅读器可见的表格说明");
  caption.setAttribute("data-control", control);
  caption.setAttribute("aria-label", t("表格标题"));
  caption.disabled = !canEdit;
  caption.addEventListener("change", () => {
    void deps.command("setTableCaption", { caption: caption.value.trim() || null });
  });
  const captionField = deps.propertyInput(t("表格标题"), caption);
  captionField.classList.add("is-stacked");
  const headerToggle = deps.propertySwitch(
    t("首行作为标题行"),
    t("开启后，首行将作为列标题供屏幕阅读器关联数据单元格。"),
    el.headerRow !== false,
    control,
    (checked) => {
      void deps.command("setTableHeaderRow", { headerRow: checked });
    },
  );
  const toggleInput = headerToggle.querySelector("input");
  if (toggleInput) toggleInput.id = "ctx-a11y-table-header";
  return [captionField, headerToggle];
}

/**
 * Append a compact Accessibility section in the right-hand inspector for image, icon, chart, and table elements.
 * @param {HTMLElement | null} bar
 * @param {RenderElement} el
 * @param {A11yInspectorDeps} deps
 */
export function appendA11yInspectorSection(bar, el, deps) {
  if (!bar) return null;
  /** @type {HTMLElement[]} */
  let nodes = [];
  if (el.type === "image" || el.type === "icon") {
    nodes = buildImageOrIconNodes(el, deps);
  } else if (el.type === "chart") {
    nodes = buildChartNodes(el, deps);
  } else if (el.type === "table") {
    nodes = buildTableNodes(el, deps);
  } else {
    return null;
  }
  const locked = Boolean(el.locked);
  const sectionNodes = locked ? nodes.map((node) => deps.disableForLockedSelection(node, true)) : nodes;
  return deps.appendPropertyDisclosure(bar, "accessibility", t("无障碍"), sectionNodes, "", true);
}
