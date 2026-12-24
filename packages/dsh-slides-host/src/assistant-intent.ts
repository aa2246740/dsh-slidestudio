import type { DshGenerateOptions, DshStreamChunk } from "./dsh-llm-port.js";
import { INTENT_CLASSIFIER_INSTRUCTIONS, collectIntentStream } from "./intent-stream.js";
import type { AssistantMode } from "./assistant-conversation.js";
import {
  AssistantIntentValidationError,
  extractFirstBalancedJsonObject,
  allowedPageMention,
  hasWholeDeckRewriteEvidence,
  normalizePageNumbers,
  normalizeScopeSource,
  pageMentionedInText,
  quoteMatchesText,
  resolveAssistantIntentBudgets,
  resolveAssistantIntentTimeoutMs,
  stripLeadingThinkBlocks,
  stripOuterCodeFence,
} from "./assistant-intent-compat.js";
import type { ModelSelectionInput } from "./session-transition.js";

export {
  assistantIntentHistory,
  AssistantIntentValidationError,
  resolveAssistantIntentBudgets,
  resolveAssistantIntentTimeoutMs,
} from "./assistant-intent-compat.js";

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

type ParseInput = Pick<AssistantIntentInput, "text" | "pageCount" | "selectedCount" | "history">;

type StructureFields = {
  insertIndex?: number;
  editablePages?: number[];
  deletablePages?: number[];
  addCount?: number;
  reorderTo?: number[];
};

const PAGE_OBJ =
  "(?:第\\s*[\\d一二三四五六七八九十]+(?:\\s*[、,，和与]\\s*[\\d一二三四五六七八九十]+)*\\s*页|[这那]\\s*页|当前\\s*页)";

const STRUCTURAL_ADD_RE =
  /(?:新?增|添加|加|插入|插|补|做)[^，。；;.!?！？第]{0,12}(?:[一二两三四五六七八九十\d]+|几|新|张)\s*(?:页|幻灯片)(?!码|眉|脚|边|距)|(?:复制|拷贝|克隆)[^，。；;.!?！？]{0,12}(?:(?:一|两|几|新)\s*(?:页|幻灯片)|第\s*\d+\s*(?:页|幻灯片))|\b(?:add|insert|append|duplicate)\s+(?:(?:a|one|another)\s+)?(?:new\s+)?(?:page|slide)\b/i;

const STRUCTURAL_REMOVE_RE = new RegExp(
  `(?:把|将)\\s*${PAGE_OBJ}(?!\\s*的)[^，。；;.!?！？]{0,10}(?:删掉|删除|删了|去掉|移除|合并|并成|合成|拆成|拆分|拆|分)` +
    `|(?:删掉|删除|去掉|移除|合并|并入|合成|拆分|拆开)[^，。；;.!?！？]{0,8}${PAGE_OBJ}(?!\\s*的)` +
    `|${PAGE_OBJ}(?!\\s*的)[^，。；;.!?！？]{0,8}(?:合并|并成|拆成|拆分|删掉|删了)` +
    `|(?:拆成|分成|一分为)[^，。；;.!?！？]{0,8}(?:两|几|\\d+)\\s*(?:页|部分)` +
    `|\\b(?:delete|remove|merge|split)\\b[^,.;!?]{0,20}\\b(?:pages?|slides?)\\b`,
  "i",
);

const STRUCTURAL_REORDER_RE = new RegExp(
  `(?:把|将)?\\s*${PAGE_OBJ}(?!\\s*的)[^，。；;.!?！？]{0,12}(?:挪|移|搬|调|提|放|排|对调|互换|交换)` +
    `|(?:挪|移|搬|调|放|排|提)(?:到|去|至)?(?:最前|最前面|开头|最后|末尾|第一位)` +
    `|(?:调整|调换|换|重排|重新排|打乱|改)(?:一下|下)?[^，。；;.!?！？]{0,8}(?:页面|页|幻灯片)?[^，。；;.!?！？]{0,6}(?:顺序|次序|排序)` +
    `|(?:对调|互换|交换)[^，。；;.!?！？]{0,10}${PAGE_OBJ}` +
    `|\\b(?:reorder|move|swap|shuffle)\\b[^,.;!?]{0,20}\\b(?:pages?|slides?|order)\\b`,
  "i",
);

const CONFIRMS_RE =
  /^\s*(?:(?:就|请)?按[^不别，,。；;!?！？]{0,30}(?:方案|建议)(?:来|执行|做|修改)?|(?:就)?(?:用|选)(?:第)?[一二三四五六七八九十\d]+(?:个|种)?方案|好[的啊]?|可以|同意|确认|就这样(?:做)?|执行|继续|proceed|do it|go ahead|use (?:the )?(?:first|second|third) (?:option|plan))[.。！!\s]*$/i;

const DECK_RANGE_RE =
  /(?:所有|全部|每[一个]?|各)\s*(?:页面|页|幻灯片)|(?:整[个份套]|全[部套])\s*(?:PPT|文稿|演示|幻灯片|页面|配色|主题|色调|风格|色系)|全稿|全文|\b(?:all|every|each|whole|entire)\b.{0,25}\b(?:slides?|pages?|deck|presentation)\b/i;

const TITLE_EVIDENCE_RE =
  /(?:文稿|PPT|演示文稿?|幻灯片|整[个份]|全[部稿]|总的?|文件|文档)(?:的)?(?:标题|名称|名字|题目)|\brename\s+(?:the\s+)?(?:deck|presentation|slides?|file|document)\b|\b(?:deck|presentation|slides?|document|file)\s+title\b|\btitle\s+of\s+the\s+(?:deck|presentation)\b/i;

const THEME_EVIDENCE_RE =
  /(?:主题(?:色|皮肤|风格|模板|样式|配色)|配色方案|(?:全局|整体|整套|全部)\s*(?:配色|主题)|色调|色系|视觉(?:风格|主题))|主题[^，。；;.!?！？]{0,4}(?:色|配色|风格|样式|皮肤|模板|色调|色系)|(?:配色|风格|样式|皮肤|模板|色调|色系|视觉)[^，。；;.!?！？]{0,4}主题\b|\b(?:theme|color\s*scheme|palette)\b/i;

/** A narrow explicit read-only guard; semantic routing remains model-owned. */
export function explicitlyReadOnly(text: string): boolean {
  return /(?:先|暂时)(?:别|不|不要)(?:修改|改动|改|生成|制作)(?:文稿|页面|PPT)?(?:[，,。.!！；;\s]|$)|(?:只|仅)(?:讨论|聊聊|给(?:我)?建议|回复|回答)|(?:^|[，,。；;！!\s])(?:不修改|不要修改)(?:文稿|页面|PPT)(?:[，,。.!！；;]|$)/i.test(
    text,
  );
}

function parseRawIntentJson(raw: string): Record<string, unknown> {
  const answer = stripLeadingThinkBlocks(raw);
  const stripped = stripOuterCodeFence(answer);
  try {
    return JSON.parse(stripped) as Record<string, unknown>;
  } catch (error) {
    const extracted = extractFirstBalancedJsonObject(answer);
    if (extracted) return extracted;
    throw error;
  }
}

function parseStrictPageArray(raw: unknown, pageCount: number, errorMessage: string): number[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.some((page) => !Number.isSafeInteger(page) || page < 1 || page > pageCount)) {
    throw new AssistantIntentValidationError(errorMessage);
  }
  const unique = [...new Set(raw as number[])].sort((a, b) => a - b);
  return unique.length ? unique : undefined;
}

function parseReorderTo(raw: unknown, pageCount: number): number[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const sorted = Array.isArray(raw) ? [...raw].sort((a, b) => a - b) : [];
  if (
    !Array.isArray(raw) ||
    raw.length !== pageCount ||
    raw.some((page) => !Number.isSafeInteger(page)) ||
    sorted.some((page, index) => page !== index + 1)
  ) {
    throw new AssistantIntentValidationError("助手返回的重排顺序不是当前全部页面的排列；输入内容已保留。");
  }
  return [...raw];
}

function parseInsertIndex(raw: unknown, pageCount: number, addRequested: boolean): number | undefined {
  if (raw === undefined || raw === null) return addRequested ? pageCount : undefined;
  if (!Number.isSafeInteger(raw) || Number(raw) < 0 || Number(raw) > pageCount) {
    throw new AssistantIntentValidationError("助手返回的插入位置不在当前文稿内；输入内容已保留。");
  }
  return Number(raw);
}

function parseAddCount(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Number.isSafeInteger(raw) || Number(raw) < 1 || Number(raw) > 99) {
    throw new AssistantIntentValidationError("助手返回的新增页数不在有效范围内；输入内容已保留。");
  }
  return Number(raw);
}

function parseStructureFields(value: Record<string, unknown>, pageCount: number): StructureFields {
  const deletablePages = parseStrictPageArray(
    value.deletablePages,
    pageCount,
    "助手返回的可删除页码不在当前文稿内；输入内容已保留。",
  );
  const editablePages = parseStrictPageArray(
    value.editablePages,
    pageCount,
    "助手返回的可编辑页码不在当前文稿内；输入内容已保留。",
  );
  if (editablePages && deletablePages && editablePages.some((page) => deletablePages.includes(page))) {
    throw new AssistantIntentValidationError("助手返回的结构范围自相矛盾；输入内容已保留。");
  }
  const reorderTo = parseReorderTo(value.reorderTo, pageCount);
  const hasInsertIndex = value.insertIndex !== undefined && value.insertIndex !== null;
  const hasAddCount = value.addCount !== undefined && value.addCount !== null;
  if (reorderTo && (deletablePages || hasInsertIndex || hasAddCount)) {
    throw new AssistantIntentValidationError("重排页面不能与新增或删除同轮进行；输入内容已保留。");
  }
  const addRequested = (!deletablePages && !reorderTo) || hasInsertIndex || hasAddCount;
  const insertIndex = parseInsertIndex(value.insertIndex, pageCount, addRequested);
  const addCount = parseAddCount(value.addCount);
  return { insertIndex, editablePages, deletablePages, addCount, reorderTo };
}

function resolveScopeAndRewrite(
  value: Record<string, unknown>,
  input: ParseInput,
  structureOnly: boolean,
): { scope: AssistantIntent["scope"]; rewriteRequested: boolean; normalizedPages?: number[] } {
  let rewriteRequested = value.rewrite === true;
  let scope = String(value.scope);
  if (scope === "page" && Array.isArray(value.pages) && value.pages.length) scope = "pages";
  if (structureOnly) scope = "deck";
  if (rewriteRequested) {
    if (structureOnly) throw new AssistantIntentValidationError("助手返回的重写请求与结构修改冲突；输入内容已保留。");
    if (Array.isArray(value.pages) && value.pages.length) {
      const redoPages = normalizePageNumbers(value.pages, input.pageCount);
      if (
        redoPages &&
        !hasWholeDeckRewriteEvidence(input.text) &&
        redoPages.every((page) => pageMentionedInText(page, input.text))
      ) {
        rewriteRequested = false;
        scope = "pages";
      } else {
        throw new AssistantIntentValidationError("助手返回的重写请求不能指定单页；输入内容已保留。");
      }
    } else {
      scope = "deck";
    }
  }
  if (!["current", "selection", "pages", "deck"].includes(scope)) {
    throw new AssistantIntentValidationError("助手未能确定修改范围，请重试；输入内容已保留。");
  }
  if (scope === "selection" && !input.selectedCount) {
    throw new AssistantIntentValidationError("请先选中要修改的对象，或直接说明目标页面。", { retryable: false });
  }
  const normalizedPages = scope === "pages" ? normalizePageNumbers(value.pages, input.pageCount) : undefined;
  if (scope === "pages" && !normalizedPages) {
    throw new AssistantIntentValidationError("助手返回的页码不在当前文稿内；输入内容已保留。");
  }
  return { scope: scope as AssistantIntent["scope"], rewriteRequested, normalizedPages };
}

function validateScopeEvidence(
  value: Record<string, unknown>,
  input: ParseInput,
  scope: AssistantIntent["scope"],
  structureOnly: boolean,
  normalizedPages: number[] | undefined,
): boolean {
  if (scope === "current") return false;
  const evidence = value.scopeEvidence as Record<string, unknown> | null;
  const quote = typeof evidence?.quote === "string" ? evidence.quote.trim() : "";
  const sourceRaw = String(evidence?.source ?? "").trim();
  const source = normalizeScopeSource(sourceRaw);
  const historyQuote = typeof evidence?.historyQuote === "string" ? evidence.historyQuote.trim() : "";
  const quoteValid =
    quoteMatchesText(input.text, quote) &&
    ["request", "continuation"].includes(source) &&
    (source !== "continuation" ||
      (Boolean(historyQuote) && input.history.some((row) => quoteMatchesText(row.text, historyQuote))));
  if (
    normalizedPages &&
    !normalizedPages.every(
      (page) =>
        allowedPageMention(page, source === "continuation" ? historyQuote : input.text) &&
        (!quoteValid || source === "continuation" || pageMentionedInText(page, quote)),
    )
  ) {
    throw new AssistantIntentValidationError("助手返回的页码与修改范围不一致。这条消息尚未执行，请重试。");
  }
  if (quoteValid) {
    if (evidence) evidence.source = source;
    return false;
  }
  if (
    scope === "pages" &&
    !structureOnly &&
    normalizedPages &&
    !evidence &&
    normalizedPages.length === 1 &&
    !/(?:不要|别|不动|排除|跳过|除外|\b(?:except|skip|exclude|not|don't)\b)/i.test(input.text)
  ) {
    return true;
  }
  throw new AssistantIntentValidationError(
    "助手未能从这条消息确定修改范围。这条消息尚未执行，请重试或说明要改哪一页。",
  );
}

function extractEditableMeta(
  value: Record<string, unknown>,
  input: ParseInput,
  rewriteRequested: boolean,
): ("title" | "theme")[] | undefined {
  if (rewriteRequested || !Array.isArray(value.editableMeta) || !value.editableMeta.length) return undefined;
  const claimed = [...new Set(value.editableMeta.map((field) => String(field ?? "")))];
  if (claimed.some((field) => field !== "title" && field !== "theme")) {
    throw new AssistantIntentValidationError("助手返回的文稿级字段不在支持范围内；输入内容已保留。");
  }
  const evidence = value.scopeEvidence as Record<string, unknown> | null | undefined;
  const metaGround =
    evidence?.source === "continuation" &&
    typeof evidence.historyQuote === "string" &&
    typeof evidence.quote === "string" &&
    CONFIRMS_RE.test(input.text) &&
    quoteMatchesText(input.text, evidence.quote) &&
    input.history.some((row) => quoteMatchesText(row.text, String(evidence.historyQuote)))
      ? String(evidence.historyQuote || input.text)
      : input.text;
  const granted = claimed.filter((field) =>
    field === "title" ? TITLE_EVIDENCE_RE.test(metaGround) : THEME_EVIDENCE_RE.test(metaGround),
  );
  return granted.length ? (granted as ("title" | "theme")[]) : undefined;
}

function hasExplicitStructuralEvidence(range: string, groundingText: string, fields: StructureFields): boolean {
  const { insertIndex, addCount, deletablePages, editablePages, reorderTo } = fields;
  const hasAny =
    insertIndex !== undefined ||
    addCount !== undefined ||
    deletablePages !== undefined ||
    editablePages !== undefined ||
    reorderTo !== undefined;
  if (!hasAny) return false;
  if ((insertIndex !== undefined || addCount !== undefined) && !STRUCTURAL_ADD_RE.test(range)) return false;
  if (deletablePages && !STRUCTURAL_REMOVE_RE.test(range)) return false;
  if (reorderTo && !STRUCTURAL_REORDER_RE.test(range)) return false;
  const mentioned = (n: number) => allowedPageMention(n, groundingText);
  return (editablePages ?? []).every(mentioned) && (deletablePages ?? []).every(mentioned);
}

function hasExplicitRangeEvidence(
  scope: AssistantIntent["scope"],
  rewriteRequested: boolean,
  structureOnly: boolean,
  fields: StructureFields,
  range: string,
  groundingText: string,
): boolean {
  if (structureOnly) return hasExplicitStructuralEvidence(range, groundingText, fields);
  if (scope === "deck")
    return rewriteRequested ? hasWholeDeckRewriteEvidence(groundingText) : DECK_RANGE_RE.test(range);
  if (scope === "selection") return /选中|所选|框选|圈选|选择的|\bselected\b/i.test(range);
  return /(?:[\d一二三四五六七八九十]+.{0,20}页|第.{0,15}页|\b(?:pages?|slides?)\s*\d|\bP0?\d+\b)/i.test(range);
}

export function parseAssistantIntent(raw: string, input: ParseInput): AssistantIntent {
  const value = parseRawIntentJson(raw);
  if (!value || !["discuss", "edit", "generate"].includes(String(value.intent))) {
    throw new AssistantIntentValidationError("助手未能判断这条请求，请重试；输入内容已保留。");
  }
  if (explicitlyReadOnly(input.text) || value.intent === "discuss") {
    return { intent: "discuss", scope: "current", pages: [] };
  }
  if (!input.pageCount) return { intent: "generate", scope: "current", pages: [] };
  const structureOnly = value.structureOnly === true;
  const { scope, rewriteRequested, normalizedPages } = resolveScopeAndRewrite(value, input, structureOnly);
  const fields: StructureFields = structureOnly ? parseStructureFields(value, input.pageCount) : {};
  const directPagesGrounded = validateScopeEvidence(value, input, scope, structureOnly, normalizedPages);
  const editableMeta = extractEditableMeta(value, input, rewriteRequested);

  if (scope !== "current" && !directPagesGrounded) {
    const evidence = value.scopeEvidence as Record<string, unknown>;
    const quote = String(evidence.quote || "");
    const continuation = evidence.source === "continuation";
    const range = continuation ? String(evidence.historyQuote || "") : quote;
    const groundingText = continuation ? String(evidence.historyQuote || "") : input.text;
    const explicit = hasExplicitRangeEvidence(scope, rewriteRequested, structureOnly, fields, range, groundingText);
    if (!explicit || (continuation && !CONFIRMS_RE.test(input.text))) {
      return { intent: "edit", scope: "current", pages: [], ...(editableMeta ? { editableMeta } : {}) };
    }
  }
  return {
    intent: "edit",
    scope,
    pages: scope === "pages" ? (normalizedPages ?? []) : [],
    ...(rewriteRequested ? { rewrite: true } : {}),
    ...(editableMeta ? { editableMeta } : {}),
    ...(structureOnly
      ? {
          structureOnly: true,
          ...(fields.insertIndex !== undefined ? { insertIndex: fields.insertIndex } : {}),
          ...(fields.editablePages ? { editablePages: fields.editablePages } : {}),
          ...(fields.deletablePages ? { deletablePages: fields.deletablePages } : {}),
          ...(fields.addCount ? { addCount: fields.addCount } : {}),
          ...(fields.reorderTo ? { reorderTo: fields.reorderTo } : {}),
        }
      : {}),
  };
}

const EMPTY_REPAIR_NOTE = "上一次返回了空内容；这次请直接输出单个合法 JSON 对象，不要留空。";
const JSON_REPAIR_NOTE =
  '上一次输出未通过 JSON/范围校验。请仅输出单个合法 JSON 对象（不要任何说明文字或代码块以外内容）；scopeEvidence.quote 必须逐字摘自 text；只重做指定页时用 scope:"pages" 且不要设 rewrite:true。';

function buildIntentPayload(input: AssistantIntentInput): string {
  const { history, text, pageCount, currentPage, selectedCount } = input;
  const pages =
    Array.isArray(input.pages) && input.pages.length
      ? input.pages.map((page, index) => ({
          id: String(page.id || "").slice(0, 80),
          title: String(page.title || "").slice(0, 80),
          position: Number.isSafeInteger(page.position) ? page.position : index + 1,
        }))
      : undefined;
  return JSON.stringify({ history, text, pageCount, currentPage, selectedCount, pages });
}

function intentStreamError(finish: Awaited<ReturnType<typeof collectIntentStream>>["finish"] | undefined): Error {
  const failure = finish && "failure" in finish ? finish.failure : undefined;
  const cause = failure
    ? ` [${failure.code ?? "error"}] ${failure.message ?? ""}`
    : ` finish=${String(finish?.kind ?? "none")}`;
  return new Error(
    `助手暂时未能处理这条请求，请重试或更换模型；输入内容已保留。 intent stream ended without stop:${cause}`,
  );
}

export async function inferAssistantIntent(
  stream: (options: DshGenerateOptions) => AsyncIterable<DshStreamChunk>,
  route: Pick<DshGenerateOptions, "provider" | "model" | "reasoningEffort">,
  input: AssistantIntentInput,
): Promise<AssistantIntent> {
  if (explicitlyReadOnly(input.text)) return { intent: "discuss", scope: "current", pages: [] };
  const signal = AbortSignal.timeout(resolveAssistantIntentTimeoutMs());
  const payload = buildIntentPayload(input);
  const budgets = resolveAssistantIntentBudgets(route.reasoningEffort);
  let repairNote = "";
  let lastFinish: Awaited<ReturnType<typeof collectIntentStream>>["finish"] | undefined;
  // Keep adapter sampling defaults: some registered models reject explicit temperature.
  for (let attempt = 0; attempt < budgets.length; attempt += 1) {
    const assembled = await collectIntentStream(
      stream({
        ...route,
        system: repairNote ? `${INTENT_CLASSIFIER_INSTRUCTIONS}\n${repairNote}` : INTENT_CLASSIFIER_INSTRUCTIONS,
        maxTokens: budgets[attempt]!,
        signal,
        messages: [{ role: "user", content: [{ type: "text", text: payload }] }],
      }),
      signal,
    );
    lastFinish = assembled.finish;
    if (assembled.finish.kind === "max-tokens") continue;
    const failure = "failure" in assembled.finish ? assembled.finish.failure : undefined;
    if (assembled.finish.kind !== "stop") {
      if (failure?.code === "EMPTY_RESPONSE" && attempt + 1 < budgets.length) {
        repairNote = EMPTY_REPAIR_NOTE;
        continue;
      }
      break;
    }
    try {
      return parseAssistantIntent(assembled.text, input);
    } catch (error) {
      if (error instanceof AssistantIntentValidationError && !error.retryable) throw error;
      if (attempt + 1 >= budgets.length) throw error;
      repairNote = JSON_REPAIR_NOTE;
    }
  }
  throw intentStreamError(lastFinish);
}
