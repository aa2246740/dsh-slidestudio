import { t } from "./i18n.js";

/** Shared Think / Plan / Compose row painter — patches text instead of wiping the row. */

export function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

let disclosureIdSeq = 0;

/**
 * Shared native disclosure row builder for AI reasoning and live step rows.
 * @param {{
 *   icon?: string;
 *   label?: string;
 *   summary?: string;
 *   detail?: string;
 *   open?: boolean;
 *   expandable?: boolean;
 *   onUserToggle?: () => void;
 * }} [opts]
 */
export function createDisclosureRow(opts = {}) {
  const row = document.createElement("div");
  row.className = "tool-row";
  const detailId = `tool-detail-${++disclosureIdSeq}`;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool-main";
  button.setAttribute("aria-controls", detailId);

  const icon = document.createElement("b");
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = opts.icon || "";

  const label = document.createElement("span");
  label.textContent = opts.label || "";

  const summary = document.createElement("small");
  if (opts.summary) {
    summary.textContent = opts.summary;
  } else {
    summary.hidden = true;
  }

  const chev = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chev.setAttribute("class", "chev");
  chev.setAttribute("width", "14");
  chev.setAttribute("height", "14");
  chev.setAttribute("viewBox", "0 0 24 24");
  chev.setAttribute("fill", "none");
  chev.setAttribute("stroke", "currentColor");
  chev.setAttribute("stroke-width", "1.8");
  chev.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M9 6l6 6-6 6");
  chev.append(path);

  button.append(icon, label, summary, chev);

  const pre = document.createElement("pre");
  pre.className = "tool-detail";
  pre.id = detailId;
  pre.textContent = opts.detail || "";

  /** @param {boolean} expandable @param {boolean} open */
  const setState = (expandable, open) => {
    const isExpandable = Boolean(expandable);
    const isOpen = isExpandable && Boolean(open);
    row.classList.toggle("is-expandable", isExpandable);
    row.classList.toggle("is-open", isOpen);
    button.setAttribute("aria-expanded", String(isOpen));
  };

  const hasDetail = Boolean(opts.detail);
  setState(opts.expandable ?? hasDetail, opts.open ?? hasDetail);

  button.addEventListener("click", () => {
    if (!pre.textContent) return;
    setState(true, !row.classList.contains("is-open"));
    opts.onUserToggle?.();
  });

  row.append(button, pre);
  return { row, button, icon, label, summary, pre, setState };
}

/**
 * @param {HTMLElement | null} card
 * @param {{ iconOf?: (step: any) => string; still?: () => boolean }} [opts]
 */
export function createStepPainter(card, opts = {}) {
  const rowEntries = new Map();
  const iconOf = opts.iconOf || ((s) => (s.status === "running" ? "◉" : "✎"));
  const still = opts.still || (() => true);

  /** @param {any} s @param {number} index */
  return function paintStep(s, index) {
    if (!card || !still()) return;
    let entry = rowEntries.get(index);
    if (!entry) {
      entry = createDisclosureRow({
        expandable: false,
        open: false,
        onUserToggle: () => {
          entry.row.dataset.userToggle = "1";
        },
      });
      card.append(entry.row);
      rowEntries.set(index, entry);
    }
    const { row, icon, label, summary, pre, setState } = entry;
    const hasDetail = Boolean(s.detail);
    const streaming = s.status === "running" && hasDetail;
    const open = row.dataset.userToggle ? row.classList.contains("is-open") : hasDetail;
    row.classList.toggle("is-running", s.status === "running");
    row.classList.toggle("is-streaming", streaming);
    setState(hasDetail, open);
    row.dataset.tool = String(s.tool || "");

    let dot = row.querySelector(".running-dot");
    if (s.status === "running") {
      if (!dot) {
        dot = document.createElement("i");
        dot.className = "running-dot";
        row.prepend(dot);
      }
    } else {
      dot?.remove();
    }

    icon.textContent = iconOf(s);
    label.textContent = s.label || s.tool;
    if (s.summary) {
      summary.hidden = false;
      summary.textContent = s.summary;
    } else {
      summary.hidden = true;
      summary.textContent = "";
    }
    if (pre.textContent !== (s.detail || "")) {
      pre.textContent = s.detail || "";
      pre.scrollTop = pre.scrollHeight;
    }
  };
}

export function paintWaitingRow(card, ev) {
  if (!card) return;
  let row = card.querySelector("[data-wait-row]");
  if (!row) {
    row = document.createElement("div");
    row.className = "tool-row is-running";
    row.dataset.waitRow = "1";
    row.innerHTML = `<i class="running-dot"></i><div class="tool-main"><b>◌</b><span>Waiting</span><small></small></div>`;
    card.append(row);
  }
  const small = row.querySelector("small");
  if (small) {
    small.hidden = false;
    small.textContent = ev.message || t("正在等待后重试");
  }
}

export function clearWaitingRow(card) {
  card?.querySelector("[data-wait-row]")?.remove();
}

/** Success Hub result must not leave a rate-limit pause as the stranger's hero. */
export function wipeRateLimitHero(root) {
  if (!root) return;
  root.querySelector("[data-wait-row]")?.remove();
  for (const row of [...root.querySelectorAll(".tool-row, .waiting-row, .pause-box, .pause-actions")]) {
    if (/429|限流|用量超|马上重试/.test(row.textContent || "")) row.remove();
  }
  for (const el of [...root.querySelectorAll("small, p, .agent-say")]) {
    if (/429|限流|用量超/.test(el.textContent || "")) el.remove();
  }
}

export async function typewriteInto(el, text, paceMs = 16) {
  if (!el) return;
  el.classList.add("is-streaming");
  if (!paceMs || prefersReducedMotion()) {
    el.textContent = text;
    el.classList.remove("is-streaming");
    return;
  }
  el.textContent = "";
  const chars = [...text];
  for (let i = 0; i < chars.length; i += 2) {
    el.textContent += chars.slice(i, i + 2).join("");
    await new Promise((r) => setTimeout(r, paceMs));
  }
  el.classList.remove("is-streaming");
}
