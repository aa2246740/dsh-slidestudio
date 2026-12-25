const TOOLTIP_ID = "ui-tooltip";
const SHOW_DELAY_MS = 320;
const HIDE_DELAY_MS = 120;
const EDGE_GAP = 8;
const GAP = 10;

/** @param {Node} element */
function prepareTooltipAnchor(element) {
  if (!(element instanceof Element)) return;
  const title = element.getAttribute("title")?.trim();
  if (title) {
    element.setAttribute("data-tip", title);
    element.removeAttribute("title");
    if (!element.getAttribute("aria-label") && !element.textContent?.trim()) {
      element.setAttribute("aria-label", title);
    }
    return;
  }
  if (element.getAttribute("data-tip")?.trim()) return;
  const label = element.getAttribute("aria-label")?.trim();
  if (!label) return;
  const iconOnly =
    element.matches("button, [role='button']") &&
    !element.textContent?.trim() &&
    Boolean(element.querySelector("svg, img, i"));
  if (iconOnly) element.setAttribute("data-tip", label);
}

/** @param {Node} root */
function scanTooltipAnchors(root) {
  if (!(root instanceof Element || root instanceof Document)) return;
  prepareTooltipAnchor(root);
  root.querySelectorAll("[title], [aria-label]").forEach(prepareTooltipAnchor);
}

/** @param {EventTarget | null} target */
function tooltipAnchor(target) {
  return target instanceof Element ? target.closest("[data-tip]") : null;
}

export function installTooltips(root = document) {
  if (document.getElementById(TOOLTIP_ID)) return;

  const tooltip = document.createElement("div");
  tooltip.id = TOOLTIP_ID;
  tooltip.className = "ui-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  document.body.append(tooltip);

  /** @type {Element | null} */
  let active = null;
  let timer = 0;
  let hideTimer = 0;
  let zone = new DOMRect();

  const hide = () => {
    if (!active) return;
    window.clearTimeout(timer);
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    if (active.getAttribute("aria-describedby") === TOOLTIP_ID) {
      active.removeAttribute("aria-describedby");
    }
    active = null;
    tooltip.hidden = true;
    if (tooltip.parentElement !== document.body) document.body.append(tooltip);
    tooltip.textContent = "";
  };

  /** @param {Element} anchor */
  const place = (anchor) => {
    const anchorBox = anchor.getBoundingClientRect();
    const tipBox = tooltip.getBoundingClientRect();
    const prefersAbove = anchor.closest(".insert-pill, .ctx-bar");
    const roomAbove = anchorBox.top >= tipBox.height + 14;
    const roomBelow = innerHeight - anchorBox.bottom >= tipBox.height + 14;
    const above = roomAbove && (prefersAbove || !roomBelow);
    const center = anchorBox.left + anchorBox.width / 2;
    const left = Math.min(innerWidth - tipBox.width - EDGE_GAP, Math.max(EDGE_GAP, center - tipBox.width / 2));
    const top = above ? anchorBox.top - tipBox.height - GAP : anchorBox.bottom + GAP;
    const arrowX = Math.min(tipBox.width - 10, Math.max(10, center - left));
    // Include the gap without putting a click-intercepting layer over adjacent buttons.
    zone = new DOMRect(
      Math.round(left),
      above ? Math.floor(top) : anchorBox.bottom,
      tipBox.width,
      Math.ceil(tipBox.height) + GAP + 1,
    );
    tooltip.dataset.side = above ? "top" : "bottom";
    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
    tooltip.style.setProperty("--tooltip-arrow-x", `${Math.round(arrowX)}px`);
  };

  const unavailable = () =>
    !active?.isConnected ||
    active.closest('[hidden],[aria-hidden="true"]') ||
    active.getAttribute("aria-expanded") === "true";
  const render = () => {
    const text = active?.getAttribute("data-tip")?.trim();
    if (!active || !text || unavailable()) return hide();
    const dialog = active.closest("dialog[open]");
    if (dialog && tooltip.parentElement !== dialog) dialog.append(tooltip);
    tooltip.textContent = text;
    tooltip.hidden = false;
    if (!active.hasAttribute("aria-describedby")) active.setAttribute("aria-describedby", TOOLTIP_ID);
    place(active);
  };

  /** @param {Element} anchor */
  const show = (anchor, immediate = false) => {
    hide();
    active = anchor;
    if (immediate || anchor.matches(".disabled-menu-option")) render();
    else timer = window.setTimeout(render, SHOW_DELAY_MS);
  };

  scanTooltipAnchors(root);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        prepareTooltipAnchor(record.target);
        if (record.target === active && !tooltip.hidden) render();
      }
      record.addedNodes.forEach(scanTooltipAnchors);
    }
    if (active && unavailable()) hide();
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["title", "aria-label", "data-tip", "hidden", "aria-hidden", "aria-expanded"],
  });

  /** @param {PointerEvent} event */
  const hover = (event) => {
    if (event.type === "pointermove" && tooltip.hidden) return;
    const anchor = tooltipAnchor(event.target);
    const { clientX: x, clientY: y } = event;
    if (
      anchor === active ||
      (!tooltip.hidden && x >= zone.left && x <= zone.right && y >= zone.top && y <= zone.bottom)
    ) {
      window.clearTimeout(hideTimer);
      hideTimer = 0;
      return;
    }
    if (anchor && !(event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget))) show(anchor);
    else if (active && !hideTimer && !active.matches(":focus-visible"))
      hideTimer = window.setTimeout(hide, HIDE_DELAY_MS);
  };
  root.addEventListener("pointerover", hover);
  root.addEventListener("pointermove", hover);
  root.addEventListener("pointerout", (event) => {
    if (!(event.relatedTarget instanceof Node) || (tooltip.hidden && !active?.contains(event.relatedTarget))) hide();
  });
  root.addEventListener("focusin", (event) => {
    const anchor = tooltipAnchor(event.target);
    if (anchor && event.target instanceof Element && event.target.matches(":focus-visible")) show(anchor, true);
  });
  root.addEventListener("focusout", (event) => {
    if (active && active === tooltipAnchor(event.target) && active !== tooltipAnchor(event.relatedTarget)) hide();
  });
  root.addEventListener("pointerdown", hide, true);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      if (!tooltip.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      hide();
    },
    true,
  );
  window.addEventListener(
    "scroll",
    () => {
      if (!active || tooltip.hidden) return;
      const box = active.getBoundingClientRect();
      if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) {
        hide();
      } else {
        place(active);
      }
    },
    true,
  );
  window.addEventListener("resize", hide);
  window.addEventListener("blur", hide);
}
