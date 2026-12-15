import { test } from "node:test";
import assert from "node:assert/strict";
import { inferAssistantIntent, parseAssistantIntent, type AssistantIntentInput } from "./assistant-intent.js";
import type { DshGenerateOptions } from "./dsh-llm-port.js";

const input: AssistantIntentInput = {
  text: "就按第二个方案来",
  pageCount: 2,
  currentPage: 1,
  selectedCount: 0,
  history: [{ role: "assistant", at: "2026-09-20T10:00:00Z", text: "第二个方案：把第2页标题改短。" }],
};

test("delete/merge/split requests carry deletablePages without an add position", () => {
  const del = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      deletablePages: [3],
      scopeEvidence: { source: "request", quote: "把第3页删掉" },
    }),
    { text: "把第3页删掉", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.equal(del.structureOnly, true);
  assert.equal(del.insertIndex, undefined, "pure delete must not gain an append authorization");
  assert.deepEqual(del.deletablePages, [3]);
  // Merge = keep+edit the survivor, delete the absorbed page.
  const merge = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      editablePages: [2],
      deletablePages: [3],
      scopeEvidence: { source: "request", quote: "把第2、3页合并成一页" },
    }),
    { text: "把第2、3页合并成一页", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.equal(merge.insertIndex, undefined);
  assert.deepEqual(merge.editablePages, [2]);
  assert.deepEqual(merge.deletablePages, [3]);
  // Delete + add compound keeps both halves.
  const combo = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      insertIndex: 5,
      deletablePages: [3],
      scopeEvidence: { source: "request", quote: "删掉第3页，末尾再加一页总结" },
    }),
    { text: "删掉第3页，末尾再加一页总结", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.equal(combo.insertIndex, 5);
  assert.deepEqual(combo.deletablePages, [3]);
  // "删掉第2页的标题" is a content edit — the page object followed by 的 must
  // not authorize a page removal.
  const notDelete = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      deletablePages: [2],
      scopeEvidence: { source: "request", quote: "删掉第2页的标题" },
    }),
    { text: "删掉第2页的标题", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.equal(notDelete.scope, "current", "content-delete must not become a page-list authorization");
  // editable/deletable overlap is contradictory and fails closed.
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        structureOnly: true,
        insertIndex: 5,
        editablePages: [2],
        deletablePages: [2],
        scopeEvidence: { source: "request", quote: "加一页" },
      }),
      { text: "加一页", pageCount: 5, selectedCount: 0, history: [] },
    ),
  );
  // Out-of-range deletable pages fail closed.
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        structureOnly: true,
        deletablePages: [9],
        scopeEvidence: { source: "request", quote: "删掉第9页" },
      }),
      { text: "删掉第9页", pageCount: 5, selectedCount: 0, history: [] },
    ),
  );
});

test("reorder requests carry reorderTo as a full permutation without add/delete", () => {
  const move = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      reorderTo: [3, 1, 2, 4],
      scopeEvidence: { source: "request", quote: "把第3页挪到最前面" },
    }),
    { text: "把第3页挪到最前面", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(move.structureOnly, true);
  assert.deepEqual(move.reorderTo, [3, 1, 2, 4]);
  assert.equal(move.insertIndex, undefined, "a pure reorder must not gain an append authorization");
  assert.equal(move.deletablePages, undefined);
  const swap = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      reorderTo: [1, 4, 3, 2, 5],
      scopeEvidence: { source: "request", quote: "第2页和第4页对调" },
    }),
    { text: "第2页和第4页对调", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.deepEqual(swap.reorderTo, [1, 4, 3, 2, 5]);
  // Not a permutation → fail closed.
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        structureOnly: true,
        reorderTo: [3, 1, 2],
        scopeEvidence: { source: "request", quote: "把第3页挪到最前面" },
      }),
      { text: "把第3页挪到最前面", pageCount: 4, selectedCount: 0, history: [] },
    ),
  );
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        structureOnly: true,
        reorderTo: [3, 3, 2, 1],
        scopeEvidence: { source: "request", quote: "把第3页挪到最前面" },
      }),
      { text: "把第3页挪到最前面", pageCount: 4, selectedCount: 0, history: [] },
    ),
  );
  // Reorder cannot mix with add/remove in one turn.
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        structureOnly: true,
        reorderTo: [3, 1, 2, 4],
        deletablePages: [2],
        scopeEvidence: { source: "request", quote: "把第3页挪到最前面" },
      }),
      { text: "把第3页挪到最前面", pageCount: 4, selectedCount: 0, history: [] },
    ),
  );
  // No move-words in the request → falls back to current page.
  const noEvidence = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      reorderTo: [3, 1, 2, 4],
      scopeEvidence: { source: "request", quote: "封面配色换成蓝色" },
    }),
    { text: "封面配色换成蓝色", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(noEvidence.scope, "current");
});

test("the intent payload includes the ordered page inventory for semantic anchors", async () => {
  let seen: DshGenerateOptions | undefined;
  await inferAssistantIntent(
    async function* (options) {
      seen = options;
      yield {
        type: "block-end",
        index: 0,
        block: { type: "text", text: '{"intent":"edit","scope":"current","pages":[]}' },
      };
      yield { type: "finish", reason: { kind: "stop" } };
    },
    { provider: "local", model: "m" },
    {
      ...input,
      pages: [
        { id: "1_cover", title: "封面：城市步行", position: 1 },
        { id: "2_points", title: "两条建议", position: 2 },
      ],
    },
  );
  const first = seen?.messages?.[0]?.content?.[0];
  const payload = JSON.parse(first && "text" in first && typeof first.text === "string" ? first.text : "{}");
  assert.deepEqual(payload.pages, [
    { id: "1_cover", title: "封面：城市步行", position: 1 },
    { id: "2_points", title: "两条建议", position: 2 },
  ]);
});

test("rewrite intent requires deck scope and strong redo evidence", () => {
  const rewrite = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      rewrite: true,
      scopeEvidence: { source: "request", quote: "推翻重新生成" },
    }),
    { text: "完全不满意，推翻重新生成这份PPT", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.equal(rewrite.rewrite, true);
  assert.equal(rewrite.scope, "deck");
  assert.equal(rewrite.structureOnly, undefined);
  assert.deepEqual(rewrite.pages, []);
  const rewrite2 = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      rewrite: true,
      scopeEvidence: { source: "request", quote: "整稿重写" },
    }),
    { text: "整稿重写，按产品方案的思路来", pageCount: 3, selectedCount: 0, history: [] },
  );
  assert.equal(rewrite2.rewrite, true);
  const english = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      rewrite: true,
      scopeEvidence: { source: "request", quote: "rewrite the whole deck" },
    }),
    { text: "please rewrite the whole deck", pageCount: 3, selectedCount: 0, history: [] },
  );
  assert.equal(english.rewrite, true);
  // Weak evidence — "不满意" alone or a page-anchored redo is not a rewrite.
  const weak = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      rewrite: true,
      scopeEvidence: { source: "request", quote: "不太满意" },
    }),
    { text: "不太满意", pageCount: 3, selectedCount: 0, history: [] },
  );
  assert.equal(weak.scope, "current", "weak dissatisfaction must not authorize a deck wipe");
  const pageAnchored = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      rewrite: true,
      scopeEvidence: { source: "request", quote: "重写文稿第2页" },
    }),
    { text: "重写文稿第2页", pageCount: 5, selectedCount: 0, history: [] },
  );
  assert.equal(pageAnchored.scope, "current", "a page-anchored rewrite request is not a deck rewrite");
  // rewrite cannot combine with structural fields or a page list.
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        rewrite: true,
        structureOnly: true,
        insertIndex: 2,
        scopeEvidence: { source: "request", quote: "推翻重来" },
      }),
      { text: "推翻重来", pageCount: 5, selectedCount: 0, history: [] },
    ),
  );
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({
        intent: "edit",
        scope: "deck",
        rewrite: true,
        pages: [2],
        scopeEvidence: { source: "request", quote: "推翻重来" },
      }),
      { text: "推翻重来", pageCount: 5, selectedCount: 0, history: [] },
    ),
  );
});

test("editableMeta grants deck title/theme only with grounded wording", () => {
  // Deck-qualified title wording authorizes the title field on a plain edit.
  const title = parseAssistantIntent(
    JSON.stringify({ intent: "edit", scope: "current", pages: [], editableMeta: ["title"], scopeEvidence: null }),
    { text: "把文稿标题改成季度总结", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.deepEqual(title.editableMeta, ["title"]);
  assert.equal(title.scope, "current");
  // A visual theme wording authorizes theme.
  const theme = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      editableMeta: ["theme"],
      scopeEvidence: { source: "request", quote: "整套配色换成深色" },
    }),
    { text: "整套配色换成深色", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.deepEqual(theme.editableMeta, ["theme"]);
  // Compound: structural add plus a title rename in one request.
  const compound = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      structureOnly: true,
      insertIndex: 3,
      editableMeta: ["title"],
      scopeEvidence: { source: "request", quote: "加一页封面，顺便把文稿标题改成路演版" },
    }),
    { text: "加一页封面，顺便把文稿标题改成路演版", pageCount: 3, selectedCount: 0, history: [] },
  );
  assert.equal(compound.structureOnly, true);
  assert.deepEqual(compound.editableMeta, ["title"]);
  // Ambiguous wording gets stripped, not granted: bare "标题" may mean the
  // page title, bare "主题" may mean topic.
  const bareTitle = parseAssistantIntent(
    JSON.stringify({ intent: "edit", scope: "current", pages: [], editableMeta: ["title"], scopeEvidence: null }),
    { text: "把标题改成更大的标题", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(bareTitle.editableMeta, undefined);
  const pageTitle = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "pages",
      pages: [2],
      editableMeta: ["title"],
      scopeEvidence: { source: "request", quote: "把第2页标题改大" },
    }),
    { text: "把第2页标题改大", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(pageTitle.editableMeta, undefined, "a page title edit is content, not deck metadata");
  const bareTheme = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      editableMeta: ["theme"],
      scopeEvidence: { source: "request", quote: "换个主题讲讲市场" },
    }),
    { text: "换个主题讲讲市场", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(bareTheme.scope, "current");
  // Unknown fields are rejected outright.
  assert.throws(() =>
    parseAssistantIntent(
      JSON.stringify({ intent: "edit", scope: "current", pages: [], editableMeta: ["footer"], scopeEvidence: null }),
      { text: "把文稿标题改成季度总结", pageCount: 4, selectedCount: 0, history: [] },
    ),
  );
  // A rewrite already covers title/theme — the field is dropped.
  const rewrite = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      rewrite: true,
      editableMeta: ["title"],
      scopeEvidence: { source: "request", quote: "推翻重新生成" },
    }),
    { text: "推翻重新生成这份PPT", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(rewrite.rewrite, true);
  assert.equal(rewrite.editableMeta, undefined);
  // A topic "主题" is not a visual theme — "换个主题讲讲市场" carries no
  // qualifier and must not grant the theme field even on downgrade.
  const topic = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      editableMeta: ["theme"],
      scopeEvidence: { source: "request", quote: "换个主题讲讲市场" },
    }),
    { text: "换个主题讲讲市场", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(topic.scope, "current");
  assert.equal(topic.editableMeta, undefined, "topic wording must not grant the theme field");
  // But a qualified theme wording does grant: "换个主题风格".
  const qualified = parseAssistantIntent(
    JSON.stringify({ intent: "edit", scope: "current", editableMeta: ["theme"], scopeEvidence: null }),
    { text: "换个主题风格试试深色商务", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.deepEqual(qualified.editableMeta, ["theme"]);
});

test("editableMeta survives a scope downgrade and localized evidence enums", () => {
  // The model over-scoped a pure title request to deck — the quote has no
  // deck-range words, so the scope falls back to current but the grounded
  // meta grant must survive (a meta-only lock, not a page edit).
  const downgraded = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      pages: [],
      structureOnly: false,
      editableMeta: ["title"],
      scopeEvidence: { source: "request", quote: "把文稿标题改成季度总结" },
    }),
    { text: "把文稿标题改成季度总结", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(downgraded.scope, "current", "ungrounded deck scope falls back");
  assert.deepEqual(downgraded.editableMeta, ["title"], "the grounded meta grant survives the downgrade");
  // zh-capable models localize the source enum — "请求" is "request".
  const localized = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      pages: [],
      structureOnly: false,
      editableMeta: ["title"],
      scopeEvidence: { source: "请求", quote: "把文稿标题改成季度总结" },
    }),
    { text: "把文稿标题改成季度总结", pageCount: 4, selectedCount: 0, history: [] },
  );
  assert.equal(localized.scope, "current");
  assert.deepEqual(localized.editableMeta, ["title"]);
  // A localized continuation enum grounds against historyQuote too.
  const continued = parseAssistantIntent(
    JSON.stringify({
      intent: "edit",
      scope: "deck",
      pages: [],
      scopeEvidence: { source: "延续", quote: "按你刚才的方案执行", historyQuote: "整份文稿换成深色背景" },
    }),
    {
      text: "按你刚才的方案执行",
      pageCount: 4,
      selectedCount: 0,
      history: [{ role: "assistant", at: "t", text: "方案：整份文稿换成深色背景" }],
    },
  );
  assert.equal(continued.scope, "deck", "a localized continuation enum still grounds against history");
});
