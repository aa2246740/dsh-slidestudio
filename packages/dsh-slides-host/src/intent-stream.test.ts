import { test } from "node:test";
import assert from "node:assert/strict";
import { inferAssistantIntent, type AssistantIntentInput } from "./assistant-intent.js";
import { collectIntentStream } from "./intent-stream.js";

const input: AssistantIntentInput = {
  text: "就按第二个方案来",
  pageCount: 2,
  currentPage: 1,
  selectedCount: 0,
  history: [{ role: "assistant", at: "2026-09-20T10:00:00Z", text: "第二个方案：把第2页标题改短。" }],
};

test("a stalled adapter does not defer cancellation or publish a late decision", { timeout: 2000 }, async () => {
  const controller = new AbortController();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  async function* stalled() {
    await gate;
    yield { type: "text-delta", index: 0, text: '{"intent":"edit"}' } as const;
  }
  const result = collectIntentStream(stalled(), controller.signal);
  controller.abort(new Error("expired"));
  try {
    await assert.rejects(result, /expired/);
  } finally {
    release();
  }
});

test("structural intent stream collector matches DSH BlockAssembler semantics across delta, close, and failure chunks", async () => {
  // 1) Delta-only stream without block-start / block-end / finish treats EOF as stop.
  const deltaOnly = await inferAssistantIntent(
    async function* () {
      yield { type: "text-delta", index: 0, text: '{"intent":"edit",' };
      yield { type: "text-delta", index: 0, text: '"scope":"current","pages":[]}' };
    },
    { provider: "local", model: "m" },
    input,
  );
  assert.deepEqual(deltaOnly, { intent: "edit", scope: "current", pages: [] });

  // 2) Reasoning block ignored; block-end replaces deltas without double-counting and ignores stragglers.
  const mixed = await inferAssistantIntent(
    async function* () {
      yield { type: "block-start", index: 0, blockType: "reasoning" };
      yield { type: "reasoning-delta", index: 0, text: "先判断范围" };
      yield { type: "block-end", index: 0, block: { type: "reasoning", text: "先判断范围" } };
      yield { type: "block-start", index: 1, blockType: "text" };
      yield { type: "text-delta", index: 1, text: '{"intent":"edit",' };
      yield {
        type: "block-end",
        index: 1,
        block: { type: "text", text: '{"intent":"edit","scope":"current","pages":[]}' },
      };
      yield { type: "text-delta", index: 1, text: "STRAGGLER" };
      yield { type: "block-end", index: 1, block: { type: "text", text: "OVERWRITE" } };
      yield { type: "finish", reason: { kind: "stop" } };
    },
    { provider: "local", model: "m" },
    input,
  );
  assert.deepEqual(mixed, { intent: "edit", scope: "current", pages: [] });

  // 3) Structured error finish surfaces provider code and message.
  await assert.rejects(
    inferAssistantIntent(
      async function* () {
        yield {
          type: "finish",
          reason: { kind: "error", failure: { code: "RATE_LIMIT", message: "too many requests" } },
        };
      },
      { provider: "local", model: "m" },
      input,
    ),
    /\[RATE_LIMIT\] too many requests/,
  );
});
