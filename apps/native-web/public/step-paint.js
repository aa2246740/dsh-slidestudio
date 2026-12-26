import { t } from "./i18n.js";
import { syncDisclosureButton } from "./aria-controls.js";

/** Shared Think / Plan / Compose row painter — patches text instead of wiping the row. */

export function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

let disclosureIdSeq = 0;

/** @typedef {{icon?: string, label?: string, summary?: string, detail?: string}} Disclosure */

/** @param {Disclosure} [initial] */
export function createDisclosureRow(initial = {}) {
  const row = document.createElement("div");
  row.className = "tool-row";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool-main";
  button.innerHTML = `<b aria-hidden="true"></b><span></span><small></small><svg class="chev" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 6l6 6-6 6"/></svg>`;
  const pre = document.createElement("pre");
  pre.className = "tool-detail";
  pre.id = `tool-detail-${++disclosureIdSeq}`;
  row.append(button, pre);

  /** @param {boolean} open */
  const expand = (open) => {
    pre.hidden = !open;
    row.classList.toggle("is-open", open);
    syncDisclosureButton(button, open, { controlsId: pre.id });
  };
  button.addEventListener("click", () => {
    row.dataset.userToggle = "1";
    expand(Boolean(pre.hidden));
  });

  /** @param {Disclosure} data */
  function update({ icon = "", label = "", summary = "", detail = "" }) {
    const [symbol, name, note, arrow] = button.children;
    symbol.textContent = icon;
    name.textContent = label;
    note.textContent = summary;
    note.toggleAttribute("hidden", !summary);
    button.disabled = !detail;
    arrow.setAttribute("display", detail ? "inline" : "none");
    row.classList.toggle("is-expandable", !!detail);
    expand(!!detail && (!row.dataset.userToggle || !pre.hidden));
    const previous = pre.textContent || "";
    if (detail === previous) return;
    // Keep the selected text node alive as the stream grows.
    if (previous && detail?.startsWith(previous))
      /** @type {Text} */ (pre.firstChild).appendData(detail.slice(previous.length));
    else pre.textContent = detail;
    if (!pre.contains(document.getSelection()?.anchorNode ?? null)) pre.scrollTop = pre.scrollHeight;
  }
  update(initial);
  return { row, button, pre, update };
}

/** @typedef {{tool: string, label?: string, summary?: string, detail?: string, status?: string}} Step */
/**
 * @param {HTMLElement | null} card
 * @param {{ iconOf?: (step: Step) => string; still?: () => boolean }} [opts]
 */
export function createStepPainter(card, opts = {}) {
  const rowEntries = new Map();
  const iconOf = opts.iconOf || ((s) => (s.status === "running" ? "◉" : "✎"));
  const still = opts.still || (() => true);

  /** @param {Step} s @param {number} index */
  return function paintStep(s, index) {
    if (!card || !still()) return;
    let entry = rowEntries.get(index);
    if (!entry) {
      entry = createDisclosureRow();
      card.append(entry.row);
      rowEntries.set(index, entry);
    }
    const { row, update } = entry;
    update({ icon: iconOf(s), label: s.label || s.tool, summary: s.summary, detail: s.detail });
    row.classList.toggle("is-running", s.status === "running");
    row.classList.toggle("is-streaming", s.status === "running" && !!s.detail);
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
