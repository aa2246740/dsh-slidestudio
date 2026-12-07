import { createHash } from "node:crypto";

export const DECK_CARD_URI = "ui://slidestudio/deck-card";
export const DECK_CARD_META = { ui: { resourceUri: DECK_CARD_URI } };
export const DECK_CARD_RESOURCE = {
  uri: DECK_CARD_URI,
  name: "SlideStudio Live Deck Card",
  description: "Interactive slide generation progress and thumbnail preview card",
  mimeType: "text/html;profile=mcp-app",
};

const CARD_TOOLS = new Set(["slides_start", "slides_preview", "slides_export", "open_project", "export_deck"]);

export function carriesDeckCard(tool: string): boolean {
  return CARD_TOOLS.has(tool);
}

const CSS = `
:root {
  color-scheme: light dark;
  --bg: #f5f4ef;
  --panel: #fffefa;
  --ink: #20221e;
  --muted: #595d55;
  --line: #c0c4ba;
  --accent: #285b49;
  --accent-ink: #fff;
  font: 14px/1.45 Inter, system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #171916;
    --panel: #22251f;
    --ink: #f1f3ec;
    --muted: #b8beb3;
    --line: #5d655a;
    --accent: #b5dfc9;
    --accent-ink: #18251d;
  }
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--bg); color: var(--ink); }
main { max-width: 760px; margin: auto; padding: clamp(12px, 3vw, 24px); }
header, nav, footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
header { justify-content: space-between; margin-bottom: 12px; }
h1 { margin: 0; font-size: clamp(18px, 4vw, 26px); line-height: 1.15; letter-spacing: -.035em; overflow-wrap: anywhere; }
#phase { border: 1px solid var(--line); border-radius: 2px; padding: 3px 8px; font-size: 12px; font-weight: 650; }
figure { margin: 0; }
#viewer {
  display: grid; place-items: center; width: 100%; aspect-ratio: 16 / 9; max-height: 410px;
  padding: 0; overflow: hidden; text-align: center;
  border: 1px solid var(--line); background: var(--panel); color: var(--muted);
}
#viewer img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
#placeholder { padding: 12px; }
figcaption { margin: 6px 0 10px; color: var(--muted); overflow-wrap: anywhere; }
nav { flex-wrap: nowrap; }
#strip { display: flex; gap: 6px; overflow-x: auto; padding: 4px; flex: 1; }
button, a {
  font: inherit; color: var(--ink); min-height: 34px; padding: 5px 10px;
  border: 1px solid var(--line); border-radius: 2px; background: var(--panel);
}
button:not(:disabled), a { cursor: pointer; }
button:disabled { opacity: .55; }
button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
#strip button { display: grid; place-items: center; flex: 0 0 62px; min-height: 38px; padding: 2px; }
#strip button[aria-current="true"] { border: 2px solid var(--accent); color: var(--accent); font-weight: 700; }
#strip img { display: block; width: 100%; height: 32px; object-fit: contain; }
footer { border-top: 1px solid var(--line); margin-top: 12px; padding-top: 12px; }
footer a { display: inline-flex; align-items: center; text-decoration: none; }
#editor { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
#export-meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin-top: 8px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 2px;
  background: var(--panel); font-size: 12px; color: var(--muted);
}
#export-path {
  font: 11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--ink); overflow-wrap: anywhere; flex: 1 1 220px; min-width: 0;
}
#copy-path { min-height: 26px; padding: 2px 8px; font-size: 12px; }
#message { margin: 8px 0 0; font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
#message:empty { display: none; }
`;

const JS = String.raw`
(() => {
  const el = (id) => document.getElementById(id);
  const pending = new Map();
  let sequence = 0;
  let hostOrigin;
  let capabilities = {};
  let mode = "macro";
  let card;
  let lastExport;
  let selected = 0;
  let busy = false;
  let initialized = false;
  const allowAnchor = { editor: false, download: false };
  let observer;

  function safeHttpUrl(raw) {
    try {
      const url = new URL(raw);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch {}
    return "";
  }

  function formatBytes(bytes) {
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " B";
  }

  function fileBase(filePath) {
    if (typeof filePath !== "string" || !filePath) return "";
    const parts = filePath.split(/[\\/]/);
    return parts[parts.length - 1] || filePath;
  }

  function setLink(id, raw) {
    const node = el(id);
    if (!node) return;
    const href = safeHttpUrl(raw);
    node.hidden = !href;
    if (href) node.href = href;
  }

  function paintExportMeta() {
    const meta = el("export-meta");
    if (!meta) return;
    const savedPath = lastExport?.path || "";
    const filename = lastExport?.filename || fileBase(savedPath);
    const size = formatBytes(lastExport?.bytes);
    setLink("download", lastExport?.downloadUrl);
    if (!savedPath && !filename) {
      meta.hidden = true;
      return;
    }
    meta.hidden = false;
    el("export-summary").textContent = size ? "Saved (" + size + "):" : "Saved:";
    el("export-path").textContent = savedPath || filename;
    el("copy-path").hidden = !savedPath;
  }

  const post = (message) => parent.postMessage({ jsonrpc: "2.0", ...message }, hostOrigin || "*");
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("The host did not answer."));
      }, 45000);
      pending.set(id, { resolve, reject, timer });
      post({ id, method, params });
    });
  }

  function thumbnail(page) {
    const source = page?.thumbnail;
    return typeof source === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(source) ? source : "";
  }

  function paint() {
    const pages = Array.isArray(card?.pages) ? card.pages : [];
    const page = pages[selected];
    el("title").textContent = card?.title || "SlideStudio";
    el("phase").textContent = card?.phase ? card.phase.replace(/^./, (c) => c.toUpperCase()) : "Waiting";
    el("count").textContent = page ? (selected + 1) + " / " + card.pageCount + " · " + page.title : "0 slides";
    el("previous").disabled = selected === 0;
    el("next").disabled = selected >= pages.length - 1;
    const toolsUnavailable = initialized && !capabilities.serverTools;
    const noToolsTip = "Inline card actions are disabled by this host. Ask the assistant or open the full editor.";
    el("refresh").disabled = busy || !capabilities.serverTools;
    el("export").disabled = busy || !card?.projectId || !capabilities.serverTools;
    if (toolsUnavailable) {
      el("refresh").setAttribute("title", noToolsTip);
      el("export").setAttribute("title", noToolsTip);
    } else {
      el("refresh").removeAttribute("title");
      el("export").removeAttribute("title");
    }
    const source = thumbnail(page);
    el("image").hidden = !source;
    el("placeholder").hidden = Boolean(source);
    if (source) {
      el("image").src = source;
      el("image").alt = page.title;
    } else {
      el("image").removeAttribute("src");
      el("placeholder").textContent = page?.rendered ? "Open the editor to see this slide" : page ? "Preview pending" : "Slides will appear here";
    }
    paintStrip(pages);
    setLink("editor", card?.editorUrl);
    paintExportMeta();
  }

  function paintStrip(pages) {
    const strip = el("strip");
    const focused = strip.contains(document.activeElement);
    strip.replaceChildren(...pages.map((page, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", "Slide " + (index + 1) + ": " + page.title);
      if (index === selected) button.setAttribute("aria-current", "true");
      const source = thumbnail(page);
      if (source) {
        const img = document.createElement("img");
        img.src = source;
        img.alt = "";
        button.append(img);
      } else button.textContent = String(index + 1);
      button.addEventListener("click", () => { selected = index; paint(); });
      return button;
    }));
    if (focused) strip.children[selected]?.focus({ preventScroll: true });
    strip.children[selected]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function applyResult(result) {
    const firstText = result?.content?.find((item) => item?.type === "text")?.text;
    let data = result?.structuredContent;
    if (!data && firstText) {
      try { data = JSON.parse(firstText); } catch {}
    }
    if (result?.isError || data?.ok === false || data?.outcome === "rejected") {
      el("message").textContent = data?.detail || data?.error || "The action failed.";
      return false;
    }
    mode = data?.toolMode || mode;
    const next = data?.card || (Array.isArray(data?.pages) ? data : undefined);
    if (next?.projectId && card?.projectId && next.projectId !== card.projectId) lastExport = undefined;
    const nextExport = next?.lastExport;
    const savedPath = data?.outputPath || data?.exportedPath || nextExport?.path || "";
    if (savedPath || nextExport) {
      lastExport = {
        path: savedPath,
        filename: nextExport?.filename || fileBase(savedPath),
        bytes: typeof data?.bytes === "number" ? data.bytes : nextExport?.bytes,
        downloadUrl: data?.downloadUrl || nextExport?.downloadUrl || "",
      };
    }
    if (Array.isArray(next?.pages)) {
      const id = data?.pageId || card?.pages?.[selected]?.id;
      card = next;
      selected = Math.max(0, next.pages.findIndex((page) => page.id === id));
      paint();
    } else if (savedPath || nextExport) {
      paintExportMeta();
    }
    return true;
  }

  async function tool(macro, full, exported) {
    if (busy) return;
    if (!capabilities.serverTools) {
      el("message").textContent = "Inline actions are unavailable in this host. Ask the assistant or open the full editor.";
      return;
    }
    busy = true;
    el("message").textContent = exported ? "Exporting PPTX..." : "Refreshing preview...";
    paint();
    try {
      const result = await request("tools/call", {
        name: mode === "full" ? full : macro,
        arguments: exported && mode === "macro" && card?.phase !== "complete" ? { action: "compose_and_export" } : {},
        ...(card?.projectId ? { _meta: { "slidestudio/expectedProjectId": card.projectId } } : {})
      });
      if (applyResult(result)) {
        if (exported) {
          const name = lastExport?.filename;
          const size = formatBytes(lastExport?.bytes);
          el("message").textContent = name
            ? "PPTX exported: " + name + (size ? " (" + size + ")" : "") + "."
            : "PPTX exported.";
        } else {
          el("message").textContent = "Preview refreshed.";
        }
      }
    } catch (error) {
      el("message").textContent = error.message;
    } finally {
      busy = false;
      paint();
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== parent || (hostOrigin && event.origin !== hostOrigin && hostOrigin !== "*")) return;
    const data = event.data;
    if (data?.jsonrpc !== "2.0") return;
    const reply = pending.get(data.id);
    if (reply && !data.method) {
      pending.delete(data.id);
      clearTimeout(reply.timer);
      if (data.error) reply.reject(new Error(data.error.message || "Host request failed."));
      else {
        if (data.id === 1) hostOrigin = event.origin === "null" ? "*" : event.origin;
        reply.resolve(data.result);
      }
    } else if (hostOrigin && data.method === "ui/notifications/tool-result") {
      applyResult(data.params);
    } else if (hostOrigin && data.method === "ui/notifications/tool-cancelled") {
      el("message").textContent = "The action was cancelled.";
    } else if (hostOrigin && data.method === "ping" && data.id !== undefined) {
      post({ id: data.id, result: {} });
    } else if (hostOrigin && data.method === "ui/resource-teardown" && data.id !== undefined) {
      observer?.disconnect();
      post({ id: data.id, result: {} });
    }
  });

  function bindExternalLink(id, label) {
    el(id).addEventListener("click", (event) => {
      if (!capabilities.openLinks || allowAnchor[id]) return;
      event.preventDefault();
      request("ui/open-link", { url: el(id).href }).catch(() => {
        allowAnchor[id] = true;
        el("message").textContent = "Click " + label + " again to use the direct link.";
      });
    });
  }

  el("previous").addEventListener("click", () => { selected--; paint(); });
  el("next").addEventListener("click", () => { selected++; paint(); });
  el("refresh").addEventListener("click", () => void tool("slides_preview", "open_in_editor", false));
  el("export").addEventListener("click", () => void tool("slides_export", "export_deck", true));
  el("copy-path").addEventListener("click", () => {
    const savedPath = lastExport?.path;
    if (!savedPath) return;
    const clip = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clip && typeof clip.writeText === "function") {
      clip.writeText(savedPath).then(() => {
        el("message").textContent = "Export path copied.";
      }).catch(() => {
        el("message").textContent = "Clipboard is blocked in this sandbox; copy the saved path above.";
      });
      return;
    }
    el("message").textContent = "Clipboard is unavailable; copy the saved path above.";
  });
  bindExternalLink("editor", "Open in Full Editor");
  bindExternalLink("download", "Download PPTX");

  if (parent === window) return;
  request("ui/initialize", {
    appInfo: { name: "SlideStudio Live Deck Card", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline"] },
    protocolVersion: "2026-01-26"
  }).then((result) => {
    initialized = true;
    capabilities = result?.hostCapabilities || {};
    post({ method: "ui/notifications/initialized" });
    paint();
    if ("ResizeObserver" in window) {
      observer = new ResizeObserver(() => post({
        method: "ui/notifications/size-changed",
        params: { width: document.body.offsetWidth, height: document.body.offsetHeight }
      }));
      observer.observe(document.body);
    }
  }).catch((error) => { el("message").textContent = error.message; });
})();
`;

function hashForCsp(source: string): string {
  return `'sha256-${createHash("sha256").update(source).digest("base64")}'`;
}

export const DECK_CARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src ${hashForCsp(CSS)}; script-src ${hashForCsp(JS)}; base-uri 'none'; form-action 'none'">
<title>SlideStudio Live Deck Card</title>
<style>${CSS}</style>
</head>
<body>
<main>
  <header><h1 id="title">SlideStudio</h1><span id="phase">Waiting</span></header>
  <figure>
    <div id="viewer"><img id="image" alt="" hidden><span id="placeholder">Slides will appear here</span></div>
    <figcaption id="count" aria-live="polite">0 slides</figcaption>
  </figure>
  <nav aria-label="Slide navigation">
    <button type="button" id="previous" disabled>Previous</button>
    <div id="strip"></div>
    <button type="button" id="next" disabled>Next</button>
  </nav>
  <footer>
    <button type="button" id="refresh" disabled>Refresh</button>
    <button type="button" id="export" disabled>Export PPTX</button>
    <a id="download" target="_blank" rel="noopener noreferrer" hidden>Download PPTX</a>
    <a id="editor" target="_blank" rel="noopener noreferrer" hidden>Open in Full Editor</a>
  </footer>
  <div id="export-meta" hidden>
    <span id="export-summary"></span>
    <code id="export-path"></code>
    <button type="button" id="copy-path">Copy path</button>
  </div>
  <p id="message" role="status"></p>
</main>
<script>${JS}</script>
</body>
</html>`;
