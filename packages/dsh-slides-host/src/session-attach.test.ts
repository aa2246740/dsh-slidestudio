import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createPresentationRun, currentPageRevision, readRunLedger } from "@open-slidestudio/presentation-run";
import { discussionContext, DISCUSSION_TOOLS, readConversation } from "./assistant-conversation.js";
import { handleSlidesRequest, type SlidesHostRuntime } from "./routes.js";
import { bindingPath, SliceSessionStore } from "./slice-session.js";
import { sessionProduceToolAllowlist } from "./produce-tool-policy.js";

const workspaceRoot = fileURLToPath(new URL("../../../", import.meta.url));
const attach = "/slides/sessions/attach";
const projectPath = "projects/imported";
const owner = "anon_project_owner";
const collaborator = "ext_collaborator";
const provider = { providerId: "local", modelId: "offline", ready: true };
const modelSelection = { provider: "local", model: "offline", reasoningEffort: "low" };

async function fixture(t: TestContext, manifest = "deck.pptd") {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "slides-attach-"));
  const root = path.join(dataRoot, projectPath);
  const agentDir = path.join(root, "_agent");
  const acl = path.join(agentDir, "owner.json");
  fs.mkdirSync(path.join(root, "pages"), { recursive: true });
  fs.mkdirSync(path.join(agentDir, "materials"), { recursive: true });
  fs.mkdirSync(path.join(root, ".versions"));
  fs.writeFileSync(acl, JSON.stringify({ owner, collaborators: [collaborator] }));
  fs.writeFileSync(
    path.join(root, manifest),
    "version: v2\nsize: [960, 540]\ntitle: Test\npages: [pages/intro.page, pages/results.page]\n",
  );
  const files = [
    "pages/intro.page",
    "pages/results.page",
    "_agent/materials/raw.txt",
    "_agent/strict-template.v1.json",
    ".versions/keep",
    "_agent/owner.json",
    manifest,
  ];
  for (const name of files.slice(0, 2)) fs.writeFileSync(path.join(root, name), "elements: []\n");
  for (const name of files.slice(2, 5)) fs.writeFileSync(path.join(root, name), "{}");
  const original = () => files.map((name) => fs.readFileSync(path.join(root, name), "utf8"));
  const sent: string[] = [];
  const agents: unknown[] = [];
  const resumes: string[] = [];
  let live = false;
  const runtime = {
    workspaceRoot,
    dataRoot,
    dshHome: path.join(dataRoot, "home"),
    store: new SliceSessionStore(dataRoot),
    presentation: createPresentationRun({ repoRoot: workspaceRoot }),
    createIdleAgent: async (_id: string, selection: unknown) => {
      agents.push(selection);
      live = true;
      return {
        provider,
        editorBaseUrl: "",
        dispose: async () => {
          live = false;
        },
      };
    },
    agentBusy: () => false,
    markBusy: () => {},
    cancelRateLimitWait: () => {},
    resolveAssistantIntent: async (input: { pageCount: number }) => {
      assert.equal(input.pageCount, 2);
      return { intent: "discuss", scope: "current", pages: [] };
    },
    getAgent: () => (live ? { followup: (message: unknown) => sent.push(JSON.stringify(message)) } : undefined),
    resumeAgent: async (id: string) => {
      resumes.push(id);
      live = true;
    },
  } as unknown as SlidesHostRuntime;
  const server = http.createServer((req, res) => handleSlidesRequest(runtime, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  async function call(route: string, body?: unknown, principal = owner) {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: body !== undefined ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(principal ? { "x-slides-principal": principal } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  function restart() {
    runtime.store = new SliceSessionStore(dataRoot);
    runtime.presentation = createPresentationRun({ repoRoot: workspaceRoot });
    live = false;
  }
  return { call, restart, root, agentDir, acl, runtime, agents, resumes, sent, original };
}

for (const manifest of ["deck.pptd", "presentation.pptd"]) {
  test(`binds ${manifest} once, seeds real revisions and restores a read-only discussion followed by edits`, async (t) => {
    const h = await fixture(t, manifest);
    const original = h.original();
    const input = { projectPath, modelSelection };
    const results = await Promise.all([h.call(attach, input), h.call(attach, input, collaborator)]);
    const id = results[0]!.body.sessionId;
    assert.deepEqual(
      results.map((r) => r.status),
      [200, 200],
      JSON.stringify(results),
    );
    assert.ok(id);
    assert.deepEqual(results.map((r) => r.body.reused).sort(), [false, true]);
    for (const result of results)
      assert.deepEqual(result.body, {
        ok: true,
        attached: true,
        projectPath,
        sessionId: id,
        reused: result.body.reused,
      });
    assert.deepEqual(h.agents, [modelSelection]);
    assert.equal(h.sent.length, 0);
    assert.deepEqual(readConversation(h.root), { version: 1, mode: "edit", messages: [] });
    assert.deepEqual(h.original(), original);
    h.restart();
    assert.equal((await h.call(attach, { projectPath: h.root })).body.sessionId, id);
    assert.equal(h.agents.length, 1);
    const state = await h.call(`/slides/state/${id}`, undefined, collaborator);
    assert.equal(state.status, 200, JSON.stringify(state.body));
    assert.equal(state.body.project.pageCount, 2);
    assert.equal(state.body.inspection.pageCount, 2);
    assert.deepEqual(state.body.inspection.pageOrder, ["intro", "results"]);
    assert.equal(state.body.phase.kind, "complete");
    assert.equal(state.body.inspection.composed, false);
    assert.equal(state.body.agentStatus, "idle");
    assert.equal(state.body.inspection.pages.length, 2);
    const question = "这个指标口径是怎么算的？";
    const intent = await h.call(
      "/slides/assistant-intent",
      { text: question, sessionId: id, currentPage: 2 },
      collaborator,
    );
    assert.equal(intent.body.intent, "discuss", JSON.stringify(intent));
    const turn = `/slides/sessions/${id}/turn`;
    fs.writeFileSync(
      path.join(h.agentDir, "page-data-index.v1.json"),
      JSON.stringify({
        version: 1,
        pages: {
          results: { title: "收入", materialIds: ["source-A"], metrics: ["环比"] },
          "1": { title: "数字键" },
        },
      }),
    );
    const discuss = {
      conversationMode: "discuss",
      text: question,
      currentPage: 2,
      currentPageId: "results",
      selectedIds: ["metric"],
      context: "目录",
    };
    const reply = await h.call(turn, discuss, collaborator);
    assert.equal(reply.status, 200, JSON.stringify(reply));
    assert.deepEqual(h.resumes, [id]);
    assert.equal(sessionProduceToolAllowlist({ store: h.runtime.store, provider }, id), DISCUSSION_TOOLS);
    for (const text of [
      "严格只读",
      "第2页（results）",
      "metric",
      "环比",
      "source-A",
      "目录",
      "read_page",
      "list_materials",
      "read_material",
      "query_material",
    ])
      assert.ok(h.sent[0]?.includes(text), text);
    assert.match(discussionContext(h.root, { currentPage: 1 }), /数字键/);
    assert.doesNotMatch(discussionContext(h.root, { ...discuss, currentPage: 1 }), /source-A/);
    fs.writeFileSync(path.join(h.agentDir, "page-data-index.v1.json"), "{");
    assert.equal((await h.call(turn, discuss)).status, 200);
    assert.doesNotMatch(h.sent[1]!, /source-A/);
    assert.equal(
      readRunLedger(h.root)?.facts.some((f) => f.type === "page.edit-authorized"),
      false,
    );
    const revision = currentPageRevision(h.root, "results");
    assert.ok(revision);
    const { pageId, pageSha256 } = revision;
    const edit = {
      authorizationId: "chat-edit",
      pages: [{ pageId, pageSha256, revision: revision.revision }],
    };
    assert.equal((await h.call(turn, { ...discuss, editorEdit: edit })).status, 400);
    h.runtime.agentBusy = () => true;
    assert.equal((await h.call(turn, { text: "改标题", editorEdit: edit })).status, 409);
    h.runtime.agentBusy = () => false;
    assert.equal(
      readRunLedger(h.root)?.facts.some((f) => f.type === "page.edit-authorized"),
      false,
    );
    assert.equal((await h.call(turn, { text: "只讨论", editorEdit: edit })).status, 400);
    assert.equal((await h.call(turn, { text: "改标题", editorEdit: edit })).status, 200);
    const item = {
      pageId,
      pageSha256,
      pageRevision: revision.revision,
      commentId: "note",
      commentRevision: 1,
      kind: "page",
      elementIds: [],
    };
    const batch = await h.call(
      turn,
      {
        text: "按批注修改",
        editorEdit: { ...edit, authorizationId: "batch", reviewScope: { items: [item] } },
      },
      collaborator,
    );
    assert.equal(batch.status, 200, JSON.stringify(batch));
    assert.match(h.sent.at(-1)!, /editor_review_scope/);
    assert.equal(readConversation(h.root).mode, "edit");
    assert.deepEqual(h.original(), original);
    fs.writeFileSync(h.acl, JSON.stringify({ owner }));
    assert.equal((await h.call(turn, discuss, collaborator)).status, 403);
    assert.equal((await h.call(attach, input, collaborator)).status, 403);
    fs.unlinkSync(h.acl);
    assert.equal((await h.call(`/slides/state/${id}`)).status, 403);
    assert.equal((await h.call(attach, input, "")).status, 403);
  });
}

test("rejects forged or malformed access, traversal, symlinks and invalid decks before agent setup", async (t) => {
  const h = await fixture(t);
  const input = { projectPath };
  assert.equal((await h.call(attach, null)).status, 400);
  assert.equal((await h.call(attach, { ...input, principal: owner }, "foreign")).status, 403);
  assert.equal((await h.call(attach, input, "")).status, 403);
  assert.equal((await h.call(attach, { ...input, modelSelection: { provider: 42 } })).status, 400);
  fs.writeFileSync(h.acl, JSON.stringify({ owner, collaborators: [collaborator, 42] }));
  assert.equal((await h.call(attach, input)).status, 403);
  fs.writeFileSync(h.acl, JSON.stringify({ owner }));
  fs.symlinkSync(h.root, path.join(h.root, "..", "alias"));
  for (const name of ["projects/alias", "projects/../projects/imported", "/", "projects/missing"])
    assert.equal((await h.call(attach, { projectPath: name })).status, 404);
  const file = path.join(h.root, "deck.pptd");
  fs.renameSync(file, file + ".target");
  fs.symlinkSync(file + ".target", file);
  assert.equal((await h.call(attach, input)).status, 400);
  fs.unlinkSync(file);
  assert.equal((await h.call(attach, input)).status, 400);
  fs.writeFileSync(file, "version: v1");
  assert.equal((await h.call(attach, input)).status, 400);
  assert.equal(h.agents.length, 0);
  assert.equal(fs.existsSync(bindingPath(h.root)), false);
});

test("local imports without identity headers remain usable after restart, never after ACL removal", async (t) => {
  const h = await fixture(t);
  fs.unlinkSync(h.acl);
  const response = await h.call(attach, { projectPath }, "");
  assert.equal(response.status, 200);
  const id = response.body.sessionId;
  h.restart();
  assert.equal((await h.call(`/slides/state/${id}`, undefined, "")).status, 200);
  assert.equal((await h.call(attach, { projectPath }, "")).body.sessionId, id);
  assert.equal((await h.call(attach, { projectPath }, "other")).status, 403);
  fs.unlinkSync(h.acl);
  assert.equal((await h.call(`/slides/state/${id}`, undefined, "")).status, 403);
});

test("a foreign live kernel lease cannot be overwritten while attaching", async (t) => {
  const h = await fixture(t);
  const file = path.join(h.agentDir, "kernel.lock");
  const prior = JSON.stringify({ kernel: "dsh", pid: process.pid, sessionId: "other" });
  fs.writeFileSync(file, prior);
  assert.equal((await h.call(attach, { projectPath })).status, 409);
  assert.equal(fs.readFileSync(file, "utf8"), prior);
  assert.equal(fs.existsSync(bindingPath(h.root)), false);
});

test("a cached binding cannot mask a stale project identity in the persisted run", async (t) => {
  const h = await fixture(t);
  const first = await h.call(attach, { projectPath });
  assert.equal(first.status, 200);
  const run = path.join(h.agentDir, "presentation-run.v1.json");
  const prior = JSON.parse(fs.readFileSync(run, "utf8"));
  fs.writeFileSync(run, JSON.stringify({ ...prior, projectRoot: h.root + "-other" }));
  assert.equal((await h.call(attach, { projectPath })).status, 409);
  h.restart();
  assert.equal((await h.call(attach, { projectPath })).status, 409);
});

test("unavailable model leaves the project untouched, can retry without a poisoned binding", async (t) => {
  const h = await fixture(t);
  const start = h.runtime.createIdleAgent;
  const before = fs.readdirSync(h.agentDir);
  h.runtime.createIdleAgent = async () => {
    throw new Error("private provider detail");
  };
  const result = await h.call(attach, { projectPath });
  assert.equal(result.status, 503);
  assert.match(result.body.error, /模型/);
  assert.doesNotMatch(result.body.error, /private/);
  assert.deepEqual(fs.readdirSync(h.agentDir), before);
  h.runtime.createIdleAgent = start;
  assert.equal((await h.call(attach, { projectPath })).status, 200);
});

test("an empty but valid imported deck is idle without fabricated cover evidence", async (t) => {
  const h = await fixture(t);
  fs.writeFileSync(path.join(h.root, "deck.pptd"), "version: v2\nsize: [960, 540]\npages: []\n");
  const response = await h.call(attach, { projectPath });
  assert.equal(response.status, 200);
  const state = await h.call(`/slides/state/${response.body.sessionId}`);
  assert.deepEqual(state.body.phase, { kind: "complete", pageCount: 0 });
  assert.equal(state.body.agentStatus, "idle");
});

test("an ACL revoked during agent setup cannot publish a binding or release another lease", async (t) => {
  const h = await fixture(t);
  const file = path.join(h.agentDir, "kernel.lock");
  const prior = JSON.stringify({ kernel: "dsh", pid: process.pid, sessionId: "other" });
  fs.writeFileSync(file, prior);
  let disposed = false;
  h.runtime.createIdleAgent = async () => {
    fs.writeFileSync(h.acl, JSON.stringify({ owner }));
    return {
      provider,
      editorBaseUrl: "",
      dispose: async () => {
        disposed = true;
      },
    };
  };
  assert.equal((await h.call(attach, { projectPath }, collaborator)).status, 403);
  assert.ok(disposed);
  assert.equal(fs.existsSync(bindingPath(h.root)), false);
  assert.equal(fs.readFileSync(file, "utf8"), prior);
});
