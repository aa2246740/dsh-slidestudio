import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyProviderCause } from "./agent-fault.js";
import {
  AssistantIntentValidationError,
  inferAssistantIntent,
  parseAssistantIntent,
  resolveAssistantIntentBudgets,
  type AssistantIntentInput,
} from "./assistant-intent.js";

test("single-slide English edits and unrelated history never authorize a whole-deck rewrite or metadata", () => {
  const input = { text: "redo slide 3", pageCount: 4, selectedCount: 0, history: [] };
  const raw = {
    intent: "edit",
    scope: "pages",
    pages: [3],
    rewrite: true,
    scopeEvidence: { source: "request", quote: input.text },
  };
  assert.deepEqual(parseAssistantIntent(JSON.stringify(raw), input), { intent: "edit", scope: "pages", pages: [3] });
  assert.notEqual(parseAssistantIntent(JSON.stringify({ ...raw, pages: [] }), input).rewrite, true);
  const plan = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "current",
      editableMeta: ["theme"],
      scopeEvidence: { source: "continuation", quote: "继续", historyQuote: "整套配色换成深色" },
    }),
    { ...input, text: "继续改这页标题" },
  );
  assert.equal(plan.editableMeta, undefined);
});

test("only affirmative continuations inherit scope and explicit page lists and ranges stay valid", () => {
  assert.ok(resolveAssistantIntentBudgets("low").every((budget) => budget <= 2048));
  const input = {
    pageCount: 5,
    selectedCount: 0,
    history: [{ role: "assistant" as const, at: "t", text: "整套配色换成深色" }],
  };
  for (const text of ["不要按上个方案，改当前页", "don't proceed; edit this page"]) {
    const scopeEvidence = { source: "continuation", quote: text, historyQuote: input.history[0]!.text };
    const result = parseAssistantIntent(JSON.stringify({ intent: "edit", scope: "deck", scopeEvidence }), {
      ...input,
      text,
    });
    assert.equal(result.scope, "current");
  }
  for (const [text, pages] of [
    ["调整第2至4页", [2, 3, 4]],
    ["Edit slides 1, 2 and 3", [1, 2, 3]],
    ["Edit slides 1 and 2, except slide 3", [1, 2]],
    ["Change pages 2-4", [2, 3, 4]],
  ] as const) {
    const scopeEvidence = { source: "request", quote: text };
    assert.deepEqual(
      parseAssistantIntent(JSON.stringify({ intent: "edit", scope: "pages", pages, scopeEvidence }), { ...input, text })
        .pages,
      pages,
    );
  }
});

test("page claims cannot target an excluded or unmentioned page or silently reuse an old plan", () => {
  for (const [text, scopeEvidence] of [
    ["不要动第三页，只改第二页", null],
    ["只改第2页，保持第3页不变", { source: "request", quote: "第3页" }],
    ["不要动第三页，只改第二页", { source: "request", quote: "第三页" }],
    ["只改第二页", { source: "request", quote: "第二页" }],
    ["只改第二页", { source: "request", quote: "不存在的引用" }],
  ] as const) {
    assert.throws(
      () =>
        parseAssistantIntent(JSON.stringify({ intent: "edit", scope: "pages", pages: [3], scopeEvidence }), {
          text,
          pageCount: 4,
          selectedCount: 0,
          history: [],
        }),
      AssistantIntentValidationError,
    );
  }
  const decision = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      editableMeta: ["theme"],
      scopeEvidence: { source: "continuation", quote: "继续", historyQuote: "整套配色换成深色" },
    }),
    {
      text: "不继续，改这一页的标题",
      pageCount: 4,
      selectedCount: 0,
      history: [{ role: "assistant", at: "t", text: "整套配色换成深色" }],
    },
  );
  assert.deepEqual(decision, { intent: "edit", scope: "current", pages: [] });
});

test("the first terminal stream event wins, and a failed retry does not report the previous parse failure", async () => {
  const input = { text: "继续", pageCount: 2, selectedCount: 0, currentPage: 1, history: [] };
  const route = { provider: "local", model: "test" };
  for (const retry of [false, true]) {
    let calls = 0;
    await assert.rejects(
      inferAssistantIntent(
        async function* () {
          if (++calls === 1 && retry) {
            yield { type: "text-delta", index: 0, text: "{" };
            yield { type: "finish", reason: { kind: "stop" } };
            return;
          }
          yield { type: "finish", reason: { kind: "error", failure: { code: "RATE_LIMIT", message: "busy" } } };
          yield { type: "text-delta", index: 0, text: '{"intent":"edit","scope":"current"}' };
          yield { type: "finish", reason: { kind: "stop" } };
        },
        route,
        input,
      ),
      /RATE_LIMIT/,
    );
    assert.equal(calls, retry ? 2 : 1);
  }
});

test("rejects unfinished reasoning and conflicting decisions, accepts capitalized insertions", () => {
  const input = { text: "Insert a new slide", pageCount: 4, selectedCount: 0, history: [] };
  const candidate = '{"intent":"edit","scope":"current"}';
  for (const output of ["<think>" + candidate, candidate + ' finally {"intent":"discuss"}']) {
    assert.throws(() => parseAssistantIntent(output, input));
  }
  const result = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      scopeEvidence: { source: "request", quote: input.text },
    }),
    input,
  );
  assert.equal(result.insertIndex, 4);
});

test("single-page redo and Chinese/Arabic numeral normalization succeed without losing fail-closed boundaries", () => {
  const redoInput = {
    text: "第三页重做一下，做的更具体一点",
    pageCount: 13,
    currentPage: 1,
    selectedCount: 0,
    history: [{ role: "assistant" as const, at: "2026-12-21T10:00:00Z", text: "已完成 13 页文稿生成。" }],
  };
  assert.deepEqual(
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "pages",
        pages: [3],
        rewrite: true,
        scopeEvidence: { source: "request", quote: "第三页重做一下" },
      }),
      redoInput,
    ),
    { intent: "edit", scope: "pages", pages: [3] },
  );
  for (const quote of ["第3页", "第 3 页重做一下", "第三页重做一下, 做的更具体一点"]) {
    assert.deepEqual(
      parseAssistantIntent(
        JSON.stringify({
          intent: "edit",
          scope: "pages",
          pages: [3],
          scopeEvidence: { source: "request", quote },
        }),
        redoInput,
      ),
      { intent: "edit", scope: "pages", pages: [3] },
      quote,
    );
  }
  for (const raw of [
    JSON.stringify({ intent: "edit", scope: "pages", pages: [3], scopeEvidence: null }),
    JSON.stringify({
      intent: "edit",
      scope: "page",
      pages: ["3"],
      scopeEvidence: { source: "user_request", quote: "第3页" },
    }),
  ]) {
    assert.deepEqual(parseAssistantIntent(raw, redoInput), { intent: "edit", scope: "pages", pages: [3] });
  }
  assert.throws(
    () =>
      parseAssistantIntent(
        JSON.stringify({ intent: "edit", scope: "pages", pages: [5], scopeEvidence: null }),
        redoInput,
      ),
    (error: unknown) => error instanceof AssistantIntentValidationError,
  );
  assert.throws(
    () =>
      parseAssistantIntent(JSON.stringify({ intent: "edit", scope: "pages", pages: [3], scopeEvidence: null }), {
        text: "配色再柔和一点",
        pageCount: 13,
        selectedCount: 0,
        history: [{ role: "user", at: "2026-12-21T10:00:00Z", text: "改第三页" }],
      }),
    (error: unknown) => error instanceof AssistantIntentValidationError,
  );
  assert.throws(
    () =>
      parseAssistantIntent(
        JSON.stringify({
          intent: "edit",
          scope: "selection",
          pages: [],
          scopeEvidence: { source: "request", quote: "把选中的改大" },
        }),
        { text: "把选中的改大", pageCount: 13, selectedCount: 0, history: [] },
      ),
    (error: unknown) =>
      error instanceof AssistantIntentValidationError && error.retryable === false && /请先选中/.test(error.message),
  );
});

test("inferAssistantIntent retries once on prose/empty output and never retries non-retryable validation errors", async () => {
  const redoInput: AssistantIntentInput = {
    text: "第三页重做一下，做的更具体一点",
    pageCount: 13,
    currentPage: 1,
    selectedCount: 0,
    history: [{ role: "assistant", at: "2026-12-21T10:00:00Z", text: "已导出 13 页。" }],
  };
  let calls = 0;
  let secondSystem = "";
  const recoveredEmpty = await inferAssistantIntent(
    async function* (options) {
      calls += 1;
      if (calls === 1) {
        yield { type: "block-end", index: 0, block: { type: "reasoning", text: "用户想重做第三页..." } };
        yield { type: "finish", reason: { kind: "stop" } };
        return;
      }
      secondSystem = String(options.system ?? "");
      yield {
        type: "block-end",
        index: 0,
        block: {
          type: "text",
          text: '{"intent":"edit","scope":"pages","pages":[3],"scopeEvidence":{"source":"request","quote":"第三页"}}',
        },
      };
      yield { type: "finish", reason: { kind: "stop" } };
    },
    { provider: "deepseek", model: "deepseek-reasoner" },
    redoInput,
  );
  assert.equal(calls, 2);
  assert.match(secondSystem, /JSON/);
  assert.deepEqual(recoveredEmpty, { intent: "edit", scope: "pages", pages: [3] });

  let emptyCalls = 0;
  const recoveredError = await inferAssistantIntent(
    async function* () {
      emptyCalls += 1;
      if (emptyCalls === 1) {
        yield {
          type: "finish",
          reason: { kind: "error", failure: { code: "EMPTY_RESPONSE", message: "returned no content" } },
        };
        return;
      }
      yield {
        type: "block-end",
        index: 0,
        block: {
          type: "text",
          text: '{"intent":"edit","scope":"pages","pages":[3],"scopeEvidence":{"source":"request","quote":"第三页"}}',
        },
      };
      yield { type: "finish", reason: { kind: "stop" } };
    },
    { provider: "deepseek", model: "deepseek-reasoner" },
    redoInput,
  );
  assert.equal(emptyCalls, 2);
  assert.deepEqual(recoveredError, { intent: "edit", scope: "pages", pages: [3] });

  let selectionCalls = 0;
  await assert.rejects(
    inferAssistantIntent(
      async function* () {
        selectionCalls += 1;
        yield {
          type: "block-end",
          index: 0,
          block: {
            type: "text",
            text: '{"intent":"edit","scope":"selection","pages":[],"scopeEvidence":{"source":"request","quote":"选中的文字"}}',
          },
        };
        yield { type: "finish", reason: { kind: "stop" } };
      },
      { provider: "deepseek", model: "deepseek-reasoner" },
      { ...redoInput, text: "把选中的文字加粗", selectedCount: 0 },
    ),
    (error: unknown) => error instanceof AssistantIntentValidationError && /请先选中/.test(error.message),
  );
  assert.equal(selectionCalls, 1);

  assert.match(friendlyProviderCause("intent stream ended without stop: finish=max-tokens"), /长度上限/);
  assert.match(friendlyProviderCause("[EMPTY_RESPONSE] no content"), /空响应/);
  assert.match(friendlyProviderCause("[SERVER] 502 bad gateway"), /内部异常/);
  assert.match(friendlyProviderCause("CONTEXT_WINDOW_EXCEEDED"), /上下文/);
});
