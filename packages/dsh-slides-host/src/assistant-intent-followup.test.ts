import { test } from "node:test";
import assert from "node:assert/strict";
import { friendlyProviderCause } from "./agent-fault.js";
import {
  AssistantIntentValidationError,
  inferAssistantIntent,
  parseAssistantIntent,
  type AssistantIntentInput,
} from "./assistant-intent.js";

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
