import fs from "node:fs";
import path from "node:path";
import type { DshGenerateOptions, DshStreamChunk } from "./dsh-llm-port.js";
import { INTENT_CLASSIFIER_INSTRUCTIONS, collectIntentStream } from "./intent-stream.js";
import { readConversation, type AssistantMode } from "./assistant-conversation.js";
import type { AssistantQuestion } from "./assistant-questions.js";
import type { ModelSelectionInput } from "./session-transition.js";

export type AssistantIntent = {
  intent: AssistantMode;
  scope: "current" | "selection" | "pages" | "deck";
  pages: number[];
  /** Page-list mutation authorization: existing pages must stay byte-identical. */
  structureOnly?: boolean;
  /** 0-based insertion position for new pages (0 = before page 1, pageCount = append). */
  insertIndex?: number;
  /**
   * 1-based numbers of baseline pages a structural turn may also modify
   * ("加一页并把第2页标题改大" → editablePages [2]). Only valid with
   * structureOnly; every listed page still requires a read-then-CAS write.
   */
  editablePages?: number[];
  /** Exact number of pages the user asked to add ("加3页" → 3); omit = at least one. */
  addCount?: number;
  /**
   * 1-based numbers of baseline pages the user asked to remove
   * ("删掉第3页" / "把第2、3页合并" → the absorbed pages). Only valid with
   * structureOnly; never overlaps editablePages.
   */
  deletablePages?: number[];
  /**
   * Desired final page order as a permutation of 1..pageCount ("把第3页挪到
   * 最前面" → [3,1,2,…]). Pure manifest order change — never combined with
   * insertIndex/addCount/deletablePages in the same turn.
   */
  reorderTo?: number[];
  /**
   * Full-deck rewrite ("完全重做"/"推翻重新生成"): the new committed plan
   * replaces the entire page list. Never combined with structureOnly or a
   * page scope; the client always asks for explicit confirmation first.
   */
  rewrite?: boolean;
  /**
   * Deck-level metadata fields this turn may update: "把文稿标题改成X" →
   * ["title"], "整套配色换深色" → ["theme"]. Attachable to any scope; a
   * rewrite already covers both so the field is dropped there.
   */
  editableMeta?: ("title" | "theme")[];
};
export type AssistantIntentInput = {
  text: string;
  pageCount: number;
  currentPage: number;
  selectedCount: number;
  /**
   * Ordered page inventory ({id, title, position}) so semantic references like
   * "在封面后面加一页" resolve to an insertIndex instead of a guess.
   */
  pages?: readonly { id: string; title: string; position: number }[];
  history: { role: "user" | "assistant"; text: string; at: string }[];
  sessionId?: string;
  modelSelection?: ModelSelectionInput;
};

/** A narrow explicit read-only guard; semantic routing remains model-owned. */
export function explicitlyReadOnly(text: string): boolean {
  return /(?:先|暂时)(?:别|不|不要)(?:修改|改动|改|生成|制作)(?:文稿|页面|PPT)?(?:[，,。.!！；;\s]|$)|(?:只|仅)(?:讨论|聊聊|给(?:我)?建议|回复|回答)|(?:^|[，,。；;！!\s])(?:不修改|不要修改)(?:文稿|页面|PPT)(?:[，,。.!！；;]|$)/i.test(
    text,
  );
}

export function parseAssistantIntent(
  raw: string,
  input: Pick<AssistantIntentInput, "text" | "pageCount" | "selectedCount" | "history">,
): AssistantIntent {
  const value = JSON.parse(
    raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  ) as Record<string, unknown>;
  if (!value || !["discuss", "edit", "generate"].includes(String(value.intent)))
    throw new Error("助手未能判断这条请求，请重试；输入内容已保留。");
  if (explicitlyReadOnly(input.text) || value.intent === "discuss")
    return { intent: "discuss", scope: "current", pages: [] };
  if (!input.pageCount) return { intent: "generate", scope: "current", pages: [] };
  const structureOnly = value.structureOnly === true;
  const rewriteRequested = value.rewrite === true;
  let scope = String(value.scope);
  // A page-list mutation is deck-level by definition; the model may attach it
  // to a page scope when the request names an anchor page.
  if (structureOnly) scope = "deck";
  if (rewriteRequested) {
    // A full rewrite replaces the deck wholesale — it cannot share a turn with
    // page-list mutations or a named-page scope.
    if (structureOnly) throw new Error("助手返回的重写请求与结构修改冲突；输入内容已保留。");
    if (Array.isArray(value.pages) && value.pages.length)
      throw new Error("助手返回的重写请求不能指定单页；输入内容已保留。");
    scope = "deck";
  }
  if (!["current", "selection", "pages", "deck"].includes(scope))
    throw new Error("助手未能确定修改范围，请重试；输入内容已保留。");
  if (scope === "selection" && !input.selectedCount) throw new Error("请先选中要修改的对象，或直接说明目标页面。");
  const pages = value.pages;
  if (
    scope === "pages" &&
    (!Array.isArray(pages) ||
      !pages.length ||
      pages.some((page) => !Number.isSafeInteger(page) || page < 1 || page > input.pageCount))
  ) {
    throw new Error("助手返回的页码不在当前文稿内；输入内容已保留。");
  }
  let insertIndex: number | undefined;
  let editablePages: number[] | undefined;
  let deletablePages: number[] | undefined;
  let addCount: number | undefined;
  let reorderTo: number[] | undefined;
  if (structureOnly) {
    if (value.deletablePages !== undefined && value.deletablePages !== null) {
      if (
        !Array.isArray(value.deletablePages) ||
        value.deletablePages.some((page) => !Number.isSafeInteger(page) || page < 1 || page > input.pageCount)
      ) {
        throw new Error("助手返回的可删除页码不在当前文稿内；输入内容已保留。");
      }
      deletablePages = [...new Set(value.deletablePages as number[])].sort((a, b) => a - b);
      if (!deletablePages.length) deletablePages = undefined;
    }
    if (value.editablePages !== undefined && value.editablePages !== null) {
      if (
        !Array.isArray(value.editablePages) ||
        value.editablePages.some((page) => !Number.isSafeInteger(page) || page < 1 || page > input.pageCount)
      ) {
        throw new Error("助手返回的可编辑页码不在当前文稿内；输入内容已保留。");
      }
      editablePages = [...new Set(value.editablePages as number[])].sort((a, b) => a - b);
      if (!editablePages.length) editablePages = undefined;
    }
    if (editablePages && deletablePages && editablePages.some((page) => deletablePages!.includes(page))) {
      throw new Error("助手返回的结构范围自相矛盾；输入内容已保留。");
    }
    if (value.reorderTo !== undefined && value.reorderTo !== null) {
      // reorderTo is the desired final order as a permutation of 1..pageCount.
      // It cannot share a turn with adds/removes: those change the page set
      // itself and make a permutation ambiguous.
      const order = value.reorderTo;
      const sorted = Array.isArray(order) ? [...order].sort((a, b) => a - b) : [];
      if (
        !Array.isArray(order) ||
        order.length !== input.pageCount ||
        order.some((page) => !Number.isSafeInteger(page)) ||
        sorted.some((page, index) => page !== index + 1)
      ) {
        throw new Error("助手返回的重排顺序不是当前全部页面的排列；输入内容已保留。");
      }
      reorderTo = [...order];
    }
    if (
      reorderTo &&
      (deletablePages ||
        (value.insertIndex !== undefined && value.insertIndex !== null) ||
        (value.addCount !== undefined && value.addCount !== null))
    ) {
      throw new Error("重排页面不能与新增或删除同轮进行；输入内容已保留。");
    }
    // insertIndex only defaults to append when the request actually adds
    // pages; a delete-only or reorder-only turn must not gain an add
    // authorization.
    const addRequested =
      (!deletablePages && !reorderTo) ||
      (value.insertIndex !== undefined && value.insertIndex !== null) ||
      (value.addCount !== undefined && value.addCount !== null);
    if (value.insertIndex === undefined || value.insertIndex === null) {
      if (addRequested) insertIndex = input.pageCount;
    } else if (
      !Number.isSafeInteger(value.insertIndex) ||
      Number(value.insertIndex) < 0 ||
      Number(value.insertIndex) > input.pageCount
    ) {
      throw new Error("助手返回的插入位置不在当前文稿内；输入内容已保留。");
    } else {
      insertIndex = Number(value.insertIndex);
    }
    if (value.addCount !== undefined && value.addCount !== null) {
      if (!Number.isSafeInteger(value.addCount) || Number(value.addCount) < 1 || Number(value.addCount) > 99) {
        throw new Error("助手返回的新增页数不在有效范围内；输入内容已保留。");
      }
      addCount = Number(value.addCount);
    }
  }
  // Range semantics are model-owned; only grounded decisions can leave the current page.
  // Old dialogue cannot serve as a new request's evidence by itself.
  if (scope !== "current") {
    const evidence = value.scopeEvidence as Record<string, unknown> | null;
    const quote = typeof evidence?.quote === "string" ? evidence.quote.trim() : "";
    // Models localize enum values — accept the Chinese aliases a zh-capable
    // model naturally emits instead of rejecting valid grounded evidence.
    const sourceRaw = String(evidence?.source ?? "");
    const source = /^(?:request|请求|用户请求|本条请求|当前请求|本次请求|原文|直接)$/i.test(sourceRaw)
      ? "request"
      : /^(?:continuation|延续|继续|历史|上文|确认|继承)$/i.test(sourceRaw)
        ? "continuation"
        : sourceRaw;
    const historyQuote = typeof evidence?.historyQuote === "string" ? evidence.historyQuote.trim() : "";
    if (
      !quote ||
      !input.text.includes(quote) ||
      !["request", "continuation"].includes(source) ||
      (source === "continuation" && (!historyQuote || !input.history.some((row) => row.text.includes(historyQuote))))
    ) {
      throw new Error("助手未能从这条消息确定修改范围。这条消息尚未执行，请重试或说明要改哪一页。");
    }
    if (evidence) evidence.source = source;
  }
  // Deck metadata is an orthogonal grant attachable to any scope — each field
  // needs its own grounded wording. "把标题改成X" is ambiguous (page title vs
  // deck title) so only deck-qualified nouns count; a bare "主题" can mean
  // topic, so theme evidence must carry a visual qualifier. Claims without
  // evidence are stripped, not rejected — the turn simply cannot move that
  // field, and verify still rejects any unrequested delta. Computed before
  // the range-evidence gate so a scope downgrade keeps the meta grant.
  let editableMeta: ("title" | "theme")[] | undefined;
  if (!rewriteRequested && Array.isArray(value.editableMeta) && value.editableMeta.length) {
    const claimed = [...new Set(value.editableMeta.map((field) => String(field ?? "")))];
    if (claimed.some((field) => field !== "title" && field !== "theme")) {
      throw new Error("助手返回的文稿级字段不在支持范围内；输入内容已保留。");
    }
    const evidence = value.scopeEvidence as Record<string, unknown> | null | undefined;
    const metaGround =
      evidence && typeof evidence === "object" && evidence.source === "continuation"
        ? String(evidence.historyQuote || input.text)
        : input.text;
    const titleEvidence =
      /(?:文稿|PPT|演示文稿?|幻灯片|整[个份]|全[部稿]|总的?|文件|文档)(?:的)?(?:标题|名称|名字|题目)|\brename\s+(?:the\s+)?(?:deck|presentation|slides?|file|document)\b|\b(?:deck|presentation|slides?|document|file)\s+title\b|\btitle\s+of\s+the\s+(?:deck|presentation)\b/i.test(
        metaGround,
      );
    const themeEvidence =
      // A bare "主题" can mean topic — the grant needs a visual qualifier on
      // either side ("换个主题风格", "把主题换成深色") or a dedicated theme
      // noun ("整套配色", "色调"). "换个主题讲讲市场" is not a theme edit.
      /(?:主题(?:色|皮肤|风格|模板|样式|配色)|配色方案|(?:全局|整体|整套|全部)\s*(?:配色|主题)|色调|色系|视觉(?:风格|主题))|主题[^，。；;.!?！？]{0,4}(?:色|配色|风格|样式|皮肤|模板|色调|色系)|(?:配色|风格|样式|皮肤|模板|色调|色系|视觉)[^，。；;.!?！？]{0,4}主题\b|\b(?:theme|color\s*scheme|palette)\b/i.test(
        metaGround,
      );
    const granted = claimed.filter((field) => (field === "title" ? titleEvidence : themeEvidence));
    if (granted.length) editableMeta = granted as ("title" | "theme")[];
  }
  // A copied substring alone is not scope evidence. A model can quote the
  // entire request while inventing "deck". Fail closed to the visible page
  // unless the cited words actually name a range, selection or continuation.
  if (scope !== "current") {
    const evidence = value.scopeEvidence as Record<string, unknown>;
    const quote = String(evidence.quote || "");
    const continuation = evidence.source === "continuation";
    const confirms =
      /按.{0,30}(?:方案|建议)|(?:用|选)(?:第)?[一二三四五六七八九十\d]+(?:个|种)?方案|^(?:好[的啊]?|可以|同意|确认|就这样|执行|继续)[。！!\s]*$|\b(?:proceed|do it|go ahead|use (?:the )?(?:first|second|third) (?:option|plan))\b/i.test(
        quote,
      );
    const range = continuation ? String(evidence.historyQuote || "") : quote;
    const structuralAddEvidence =
      /(?:新?增|添加|加|插入|插|补|做)[^，。；;.!?！？]{0,12}(?:一|两|几|新|张)\s*(?:页|幻灯片)(?!码|眉|脚|边|距)|(?:复制|拷贝|克隆)[^，。；;.!?！？]{0,12}(?:(?:一|两|几|新)\s*(?:页|幻灯片)|第\s*\d+\s*(?:页|幻灯片))|\b(?:add|insert|append|duplicate)\s+(?:a\s+|one\s+|new\s+|another\s+)?(?:page|slide)\b/i;
    // A page object followed by 的 ("删掉第2页的标题") is a content edit, not a
    // page removal — the page must be the thing being deleted/merged/split.
    // The object supports multi-page syntax: 第2页 / 第2、3页 / 这页 / 当前页.
    const PAGE_OBJ =
      "(?:第\\s*[\\d一二三四五六七八九十]+(?:\\s*[、,，和与]\\s*[\\d一二三四五六七八九十]+)*\\s*页|[这那]\\s*页|当前\\s*页)";
    const structuralRemoveEvidence = new RegExp(
      `(?:把|将)\\s*${PAGE_OBJ}(?!\\s*的)[^，。；;.!?！？]{0,10}(?:删掉|删除|删了|去掉|移除|合并|并成|合成|拆成|拆分|拆|分)` +
        `|(?:删掉|删除|去掉|移除|合并|并入|合成|拆分|拆开)[^，。；;.!?！？]{0,8}${PAGE_OBJ}(?!\\s*的)` +
        `|${PAGE_OBJ}(?!\\s*的)[^，。；;.!?！？]{0,8}(?:合并|并成|拆成|拆分|删掉|删了)` +
        `|(?:拆成|分成|一分为)[^，。；;.!?！？]{0,8}(?:两|几|\\d+)\\s*(?:页|部分)` +
        `|\\b(?:delete|remove|merge|split)\\b[^,.;!?]{0,20}\\b(?:pages?|slides?)\\b`,
      "i",
    );
    // Reorder words: 挪/移/搬/调 a page object to a position, an order/shuffle
    // verb on the page list, or a swap of two pages.
    const structuralReorderEvidence = new RegExp(
      `(?:把|将)?\\s*${PAGE_OBJ}(?!\\s*的)[^，。；;.!?！？]{0,12}(?:挪|移|搬|调|提|放|排|对调|互换|交换)` +
        `|(?:挪|移|搬|调|放|排|提)(?:到|去|至)?(?:最前|最前面|开头|最后|末尾|第一位)` +
        `|(?:调整|调换|换|重排|重新排|打乱|改)(?:一下|下)?[^，。；;.!?！？]{0,8}(?:页面|页|幻灯片)?[^，。；;.!?！？]{0,6}(?:顺序|次序|排序)` +
        `|(?:对调|互换|交换)[^，。；;.!?！？]{0,10}${PAGE_OBJ}` +
        `|\\b(?:reorder|move|swap|shuffle)\\b[^,.;!?]{0,20}\\b(?:pages?|slides?|order)\\b`,
      "i",
    );
    // Whole-deck redo words must anchor on the deck itself: "重做这份PPT",
    // "整稿重写", "推翻重来". "不满意" or "重做一版" alone are not enough —
    // they may only mean one page. Weak evidence falls back to current scope,
    // never to a deck wipe.
    const rewriteEvidence = new RegExp(
      // verb → deck noun, no page number in between ("重写文稿第2页" is a page edit)
      `(?:重做|重写|重新写|重新生成|推翻|重新做)[^，。；;.!?！？第页]{0,10}(?:PPT|文稿|演示|幻灯片|稿子|大纲)(?!\\s*(?:第|[0-9]))` +
        // quantified deck noun → verb ("整份PPT重做"); the quantifier is required
        `|(?:整[个份]|全部|所有|整篇|这[份个])\\s*(?:PPT|文稿|演示|幻灯片|稿子)[^，。；;.!?！？第页]{0,8}(?:重做|重写|重新写|重新生成|推翻|重新做)` +
        `|(?:推翻重来|从头再来|从头重做|全部重做|整稿重做|整份重做|全部重写|整稿重写|完全重做|整体重做|重构大纲)` +
        `|\\b(?:start over|start from scratch)\\b` +
        `|\\b(?:rewrite|regenerate|redo)\\b[^,.;!?]{0,25}\\b(?:deck|slides?|presentation|everything|whole|entire|all)\\b`,
      "i",
    );
    // Every claimed page number must literally appear in the request (direct)
    // or the confirmed plan (continuation) — digits or Chinese numerals.
    const groundingText = continuation ? String(evidence.historyQuote || "") : input.text;
    const cnDigit = "零一二三四五六七八九";
    const cnNumber = (n: number) =>
      n < 10
        ? cnDigit[n]!
        : n === 10
          ? "十"
          : n < 20
            ? `十${cnDigit[n % 10]}`
            : `${cnDigit[Math.floor(n / 10)]}十${n % 10 ? cnDigit[n % 10] : ""}`;
    const pageMentioned = (n: number) =>
      [String(n), cnNumber(n)].some((form) =>
        // 第2页 / 第2、3页 / 第二页 / 第二、三页 — the number may lead a
        // enumeration that ends in 页. A longer number must not contain it
        // ("第32页" does not mention page 2).
        new RegExp(
          `(?<![\\d一二三四五六七八九十])第?\\s*${form}\\s*(?:[、,，和与]\\s*[\\d一二三四五六七八九十]+\\s*)*页`,
        ).test(groundingText),
      );
    const explicit = structureOnly
      ? // Every claimed structural capability needs its own grounded evidence:
        // adds need add-words, removals need remove-words, whitelisted and
        // deletable page numbers must literally appear in the user's words.
        (insertIndex !== undefined || addCount !== undefined ? structuralAddEvidence.test(range) : true) &&
        (deletablePages ? structuralRemoveEvidence.test(range) : true) &&
        (reorderTo ? structuralReorderEvidence.test(range) : true) &&
        (editablePages ?? []).every(pageMentioned) &&
        (deletablePages ?? []).every(pageMentioned) &&
        (insertIndex !== undefined ||
          addCount !== undefined ||
          deletablePages !== undefined ||
          editablePages !== undefined ||
          reorderTo !== undefined)
      : scope === "deck"
        ? rewriteRequested
          ? // A rewrite needs its own strong evidence on the full request —
            // the quoted fragment alone may omit the deck noun.
            rewriteEvidence.test(groundingText)
          : // Meta nouns (配色/主题/色调/风格/色系) count as deck nouns only
            // under a whole-deck quantifier — "换个配色" alone stays current.
            /(?:所有|全部|每[一个]?|各)\s*(?:页面|页|幻灯片)|(?:整[个份套]|全[部套])\s*(?:PPT|文稿|演示|幻灯片|页面|配色|主题|色调|风格|色系)|全稿|全文|\b(?:all|every|each|whole|entire)\b.{0,25}\b(?:slides?|pages?|deck|presentation)\b/i.test(
              range,
            )
        : scope === "selection"
          ? /选中|所选|框选|圈选|选择的|\bselected\b/i.test(range)
          : /(?:[\d一二三四五六七八九十]+.{0,20}页|第.{0,15}页|\b(?:pages?|slides?)\s*\d)/i.test(range);
    if (!explicit || (continuation && !confirms)) {
      // A downgrade keeps the grounded meta grant — "把文稿标题改成X"
      // over-scoped to deck still carries its title authorization, which the
      // client turns into a minimal meta-only lock instead of a page edit.
      return { intent: "edit", scope: "current", pages: [], ...(editableMeta ? { editableMeta } : {}) };
    }
  }
  return {
    intent: "edit",
    scope: scope as AssistantIntent["scope"],
    pages: scope === "pages" ? [...new Set(pages as number[])].sort((a, b) => a - b) : [],
    ...(rewriteRequested ? { rewrite: true } : {}),
    ...(editableMeta ? { editableMeta } : {}),
    ...(structureOnly
      ? {
          structureOnly: true,
          ...(insertIndex !== undefined ? { insertIndex } : {}),
          ...(editablePages ? { editablePages } : {}),
          ...(deletablePages ? { deletablePages } : {}),
          ...(addCount ? { addCount } : {}),
          ...(reorderTo ? { reorderTo } : {}),
        }
      : {}),
  };
}

/** Only public user/assistant text is used; tool logs and private reasoning are excluded. */
export function assistantIntentHistory(root: string): AssistantIntentInput["history"] {
  const users = readConversation(root)
    .messages.slice(-8)
    .map((message) => ({ role: "user" as const, text: message.text.slice(0, 3000), at: message.at }));
  const questionFile = path.join(root, "_agent", "assistant-questions.v1.json");
  if (fs.existsSync(questionFile)) {
    const questions = JSON.parse(fs.readFileSync(questionFile, "utf8")) as AssistantQuestion[];
    for (const row of questions.filter((row) => row.status === "answered" && row.answer).slice(-4)) {
      users.push({
        role: "user",
        at: row.answeredAt || row.at,
        text: row.questions
          .map((question) => {
            const answer = row.answer!.answers.find((answer) => answer.id === question.id);
            return `${question.question}：${[...(answer?.selected || []), answer?.custom || ""].filter(Boolean).join("、")}`;
          })
          .join("\n")
          .slice(0, 3000),
      });
    }
  }
  const file = path.join(root, "_agent", "agent-trace.jsonl");
  if (!fs.existsSync(file)) return users.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-12);
  const fd = fs.openSync(file, "r");
  let text = "";
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - 262144);
    const buffer = Buffer.alloc(size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    text = buffer.toString("utf8");
    if (start) text = text.slice(text.indexOf("\n") + 1);
  } finally {
    fs.closeSync(fd);
  }
  const messages = new Map<string, { role: "assistant"; text: string; at: string }>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (row.kind !== "message" || typeof row.detail !== "string" || typeof row.id !== "string") continue;
      const previous = messages.get(row.id)?.text || "";
      messages.set(row.id, {
        role: "assistant",
        text: (row.detailMode === "append" ? previous + row.detail : row.detail).slice(-3000),
        at: String(row.at || ""),
      });
    } catch {
      /* An unfinished journal tail is not a new instruction. */
    }
  }
  return [...users, ...[...messages.values()].slice(-8)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-12);
}

export async function inferAssistantIntent(
  stream: (options: DshGenerateOptions) => AsyncIterable<DshStreamChunk>,
  route: Pick<DshGenerateOptions, "provider" | "model" | "reasoningEffort">,
  input: AssistantIntentInput,
): Promise<AssistantIntent> {
  if (explicitlyReadOnly(input.text)) return { intent: "discuss", scope: "current", pages: [] };
  const signal = AbortSignal.timeout(25_000);
  const { history, text, pageCount, currentPage, selectedCount } = input;
  const pages =
    Array.isArray(input.pages) && input.pages.length
      ? input.pages.map((page, index) => ({
          id: String(page.id || "").slice(0, 80),
          title: String(page.title || "").slice(0, 80),
          position: Number.isSafeInteger(page.position) ? page.position : index + 1,
        }))
      : undefined;
  // Keep adapter sampling defaults: some registered models reject temperature.
  // Authorization is enforced by parseAssistantIntent, not a sampling setting.
  const assembled = await collectIntentStream(
    stream({
      ...route,
      system: INTENT_CLASSIFIER_INSTRUCTIONS,
      maxTokens: route.reasoningEffort ? 2048 : 512,
      signal,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: JSON.stringify({ history, text, pageCount, currentPage, selectedCount, pages }) },
          ],
        },
      ],
    }),
    signal,
  );
  if (assembled.finish.kind !== "stop") {
    // The terminal chunk carries the normalized provider failure — surface its
    // code/message so the caller can classify (broken vs degraded) and log the
    // real cause. This text never reaches the chat bubble verbatim; the plugin
    // wrapper rewrites it into the user-facing message.
    const failure = "failure" in assembled.finish ? assembled.finish.failure : undefined;
    const cause = failure
      ? ` [${failure.code ?? "error"}] ${failure.message ?? ""}`
      : ` finish=${String(assembled.finish.kind ?? "none")}`;
    throw new Error(
      `助手暂时未能处理这条请求，请重试或更换模型；输入内容已保留。 intent stream ended without stop:${cause}`,
    );
  }
  return parseAssistantIntent(assembled.text, input);
}
