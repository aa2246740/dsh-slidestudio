import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { Script } from "node:vm";
import { records } from "./macro-delivery.js";
import { createSlidesMcpServer } from "./server.js";
import { SessionClient, tempDir } from "./testkit.js";

const URI = "ui://slidestudio/deck-card";
const MIME = "text/html;profile=mcp-app";

for (const mode of ["full", "macro"] as const) {
  test(`MCP Apps resource and tool metadata are advertised in ${mode} mode`, async (t) => {
    const dataRoot = tempDir("apps");
    const server = createSlidesMcpServer({ dataRoot, mode, sidecarOptions: { checkHealth: async () => true } });
    t.after(async () => {
      await server.closeAll();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    });
    const c = new SessionClient(server.createSession());
    const list = await c.request("resources/list");
    assert.deepEqual(list.result, {
      resources: [
        {
          uri: URI,
          name: "SlideStudio Live Deck Card",
          description: "Interactive slide generation progress and thumbnail preview card",
          mimeType: MIME,
        },
      ],
    });
    const read = await c.request("resources/read", { uri: URI });
    const { contents } = read.result ?? {};
    assert.ok(Array.isArray(contents) && contents.length === 1);
    const { uri, mimeType, text } = records(contents[0]);
    assert.equal(uri, URI);
    assert.equal(mimeType, MIME);
    assert.equal((await c.request("resources/read", { uri: "ui://slidestudio/no-such-card" })).error?.code, -32002);
    assert.ok(typeof text === "string");
    const js = text.match(/<script>([\s\S]*)<\/script>/)?.[1];
    const css = text.match(/<style>([\s\S]*)<\/style>/)?.[1];
    assert.ok(js && css);
    assert.doesNotThrow(() => new Script(js));
    for (const block of [js, css]) assert.ok(text.includes(createHash("sha256").update(block).digest("base64")));
    assert.match(text, /default-src 'none'/);
    assert.match(text, /prefers-color-scheme: dark/);
    assert.match(text, /ui\/notifications\/tool-result/);
    assert.match(text, /ui\/open-link/);
    assert.match(text, /tools\/call/);
    assert.doesNotMatch(text, /<(?:script|link)[^>]+(?:src|href)=/i);
    const listedTools = (await c.request("tools/list")).result?.tools;
    assert.ok(Array.isArray(listedTools));
    const apps = listedTools.filter((tool) => records(tool)._meta);
    assert.deepEqual(
      apps.map((tool) => records(tool).name),
      mode === "macro" ? ["slides_start", "slides_preview", "slides_export"] : ["open_project", "export_deck"],
    );
    for (const app of apps) assert.deepEqual(records(app)._meta, { ui: { resourceUri: URI } });
    const result = await c.request("tools/call", {
      name: mode === "macro" ? "slides_start" : "open_project",
      arguments: { title: "Inline preview" },
    });
    const data = records(result.result?.structuredContent);
    assert.equal(data.toolMode, mode);
    assert.equal(records(data.card).title, "Inline preview");
    const staleCard = await c.request("tools/call", {
      name: mode === "macro" ? "slides_export" : "export_deck",
      _meta: { "slidestudio/expectedProjectId": "stale-card" },
    });
    assert.equal(staleCard.result?.isError, true);
    assert.match(JSON.stringify(staleCard.result), /project_changed/);
  });
}

class CardElement {
  readonly children: CardElement[] = [];
  private readonly listeners = new Map<string, (event: { preventDefault: () => void }) => void>();
  textContent = "";
  hidden = false;
  href = "";
  src = "";
  disabled = false;

  addEventListener(type: string, listener: (event: { preventDefault: () => void }) => void) {
    this.listeners.set(type, listener);
  }
  click() {
    this.listeners.get("click")?.({ preventDefault() {} });
  }
  replaceChildren(...children: CardElement[]) {
    this.children.splice(0, this.children.length, ...children);
  }
  append(child: CardElement) {
    this.children.push(child);
  }
  contains(element: CardElement) {
    return this.children.includes(element);
  }
  setAttribute() {}
  removeAttribute() {}
  scrollIntoView() {}
  focus() {}
}

test("the card negotiates with its MCP Apps host, browses slides and sends refresh, export and open-link requests", async () => {
  const { DECK_CARD_HTML } = await import("./ui-card.js");
  const js = DECK_CARD_HTML.match(/<script>([\s\S]*)<\/script>/)?.[1];
  assert.ok(js);
  const origin = "https://host.example";
  const messages: { readonly frame: Record<string, unknown>; readonly target: string }[] = [];
  const parent = {
    postMessage(frame: unknown, target: string) {
      messages.push({ frame: JSON.parse(JSON.stringify(frame)), target });
    },
  };
  const elements = new Map<string, CardElement>();
  function element(id: string) {
    if (!elements.has(id)) elements.set(id, new CardElement());
    const current = elements.get(id);
    assert.ok(current);
    return current;
  }
  type Message = { source: unknown; origin: string; data: unknown };
  let receive: (event: Message) => void = () => {};
  new Script(js).runInNewContext({
    URL,
    parent,
    window: { addEventListener: (_type: string, listener: (event: Message) => void) => (receive = listener) },
    document: { getElementById: element, createElement: () => new CardElement() },
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  const send = (data: Record<string, unknown>, source: unknown = parent) =>
    receive({ source, origin, data: { jsonrpc: "2.0", ...data } });
  const last = () => messages.at(-1)?.frame ?? {};
  assert.equal(last().method, "ui/initialize");
  assert.equal(messages[0]?.target, "*");
  send({ id: last().id, result: { hostCapabilities: { serverTools: {}, openLinks: {} } } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(last().method, "ui/notifications/initialized");
  assert.equal(messages.at(-1)?.target, origin);

  const editorUrl = "http://127.0.0.1:54201/?project=deck";
  const card = {
    title: "Operating review",
    phase: "reviewing",
    projectId: "deck",
    editorUrl,
    pageCount: 2,
    pages: [
      { id: "p01", title: "Overview", thumbnail: "data:image/png;base64,AAAA" },
      { id: "p02", title: "Results", rendered: true },
    ],
  };
  const result = { structuredContent: { toolMode: "macro", card } };
  send({ method: "ui/notifications/tool-result", params: result }, {});
  assert.notEqual(element("title").textContent, card.title);
  send({ method: "ui/notifications/tool-result", params: result });
  assert.equal(element("title").textContent, card.title);
  assert.equal(element("image").src, card.pages[0]?.thumbnail);
  assert.equal(element("count").textContent, "1 / 2 · Overview");
  element("next").click();
  assert.equal(element("count").textContent, "2 / 2 · Results");

  element("refresh").click();
  assert.deepEqual(last().params, {
    name: "slides_preview",
    arguments: {},
    _meta: { "slidestudio/expectedProjectId": "deck" },
  });
  send({ id: last().id, result });
  await new Promise<void>((resolve) => setImmediate(resolve));
  element("export").click();
  assert.equal(element("message").textContent, "Exporting PPTX...");
  assert.deepEqual(last().params, {
    name: "slides_export",
    arguments: { action: "compose_and_export" },
    _meta: { "slidestudio/expectedProjectId": "deck" },
  });
  send({ id: last().id, result });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(element("message").textContent, "PPTX exported.");

  const downloadUrl = "http://127.0.0.1:54201/api/export/latest?project=deck";
  const exportedPath = "/tmp/slides/_agent/export/exp-1/review.pptx";
  element("export").click();
  send({
    id: last().id,
    result: {
      structuredContent: {
        toolMode: "macro",
        exportedPath,
        bytes: 152504,
        downloadUrl,
        card: {
          ...card,
          phase: "complete",
          lastExport: { path: exportedPath, filename: "review.pptx", bytes: 152504, downloadUrl },
        },
      },
    },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(element("message").textContent, "PPTX exported: review.pptx (149 KB).");
  assert.equal(element("export-meta").hidden, false);
  assert.equal(element("export-summary").textContent, "Saved (149 KB):");
  assert.equal(element("export-path").textContent, exportedPath);
  assert.equal(element("download").hidden, false);
  assert.equal(element("download").href, downloadUrl);

  element("download").click();
  assert.equal(last().method, "ui/open-link");
  assert.deepEqual(last().params, { url: downloadUrl });
  send({ id: last().id, result: {} });

  element("copy-path").click();
  assert.match(element("message").textContent, /Clipboard is unavailable/);

  element("editor").click();
  assert.equal(last().method, "ui/open-link");
  assert.deepEqual(last().params, { url: editorUrl });
  send({ id: last().id, result: {} });
  assert.equal(element("editor").href, editorUrl);
});
