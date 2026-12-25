/** @typedef {{ ordered: boolean, start: number, next: number, items: string[] }} ListState */

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inline(value) {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
}

const HR = /^(-{3,}|\*{3,}|_{3,})$/;
const HEADING = /^(#{1,4})\s+(.+)$/;
const UL = /^[-*•]\s+(.+)$/;
const OL = /^(\d{1,3})[、.．)）]\s*(.+)$/;
const cells = (/** @type {string} */ value) =>
  value
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

/** @param {ListState} state @param {number} num */
const continuesOl = (state, num) => num === state.next || (state.start === 1 && num === 1);

/** @param {ListState} state */
const formatList = (state) =>
  `${state.ordered ? (state.start === 1 ? "<ol>" : `<ol start="${state.start}">`) : "<ul>"}${state.items.join("")}${state.ordered ? "</ol>" : "</ul>"}`;

/** @param {string[]} lines @param {number} index */
function readTable(lines, index) {
  const headers = cells(lines[index]);
  const body = [];
  let i = index + 2;
  while (i < lines.length && lines[i].trim().includes("|")) {
    const row = cells(lines[i]);
    body.push(`<tr>${headers.map((_, col) => `<td>${inline(row[col] || "")}</td>`).join("")}</tr>`);
    i += 1;
  }
  return {
    html: `<div class="md-table-wrap"><table><thead><tr>${headers.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.join("")}</tbody></table></div>`,
    end: i - 1,
  };
}

/** @param {ListState | null} list @param {string[]} html @param {boolean} ordered @param {number} num @param {string} body @returns {ListState} */
function pushListItem(list, html, ordered, num, body) {
  let active = list;
  if (active && (active.ordered !== ordered || (ordered && !continuesOl(active, num)))) {
    html.push(formatList(active));
    active = null;
  }
  if (!active) active = { ordered, start: ordered ? num : 1, next: ordered ? num : 1, items: [] };
  active.items.push(`<li>${inline(body)}</li>`);
  if (ordered) active.next += 1;
  return active;
}

/** @param {ListState} list @param {string[]} lines @param {number} from */
function keepList(list, lines, from) {
  for (let i = from; i < lines.length; i += 1) {
    const next = lines[i].trim();
    if (!next) continue;
    if (!list.ordered) return UL.test(next);
    const match = OL.exec(next);
    return Boolean(match && continuesOl(list, Number(match[1])));
  }
  return false;
}

/** Small safe block parser so assistant copy reads like chat, not a code dump. */
export function renderChatMarkdown(source) {
  const text = String(source || "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!text) return "";
  const lines = text.split("\n");
  /** @type {string[]} */
  const html = [];
  /** @type {string[]} */
  let paragraph = [];
  /** @type {ListState | null} */
  let list = null;

  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(inline).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) html.push(formatList(list));
    list = null;
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) {
      flushParagraph();
      if (list && !keepList(list, lines, index + 1)) flushList();
      continue;
    }
    if (HR.test(line)) {
      flushAll();
      html.push("<hr>");
      continue;
    }
    if (/^```/.test(line)) {
      flushAll();
      const code = [];
      index += 1;
      while (index < lines.length && !/^```/.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      html.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    const divider = lines[index + 1]?.trim() || "";
    if (line.includes("|") && divider.includes("|") && cells(divider).every((c) => /^:?-{3,}:?$/.test(c))) {
      flushAll();
      const table = readTable(lines, index);
      html.push(table.html);
      index = table.end;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flushAll();
      const level = Math.min(4, heading[1].length + 1);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    const orderedItem = OL.exec(line);
    if (orderedItem) {
      flushParagraph();
      list = pushListItem(list, html, true, Number(orderedItem[1]), orderedItem[2]);
      continue;
    }
    const unorderedItem = UL.exec(line);
    if (unorderedItem) {
      flushParagraph();
      list = pushListItem(list, html, false, 1, unorderedItem[1]);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushAll();
  return html.join("");
}
