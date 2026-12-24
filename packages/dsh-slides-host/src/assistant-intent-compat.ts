import fs from "node:fs";
import path from "node:path";
import { readConversation } from "./assistant-conversation.js";
import type { AssistantQuestion } from "./assistant-questions.js";

const MIN_ASSISTANT_INTENT_TIMEOUT_MS = 5_000;
const MAX_ASSISTANT_INTENT_TIMEOUT_MS = 300_000;
const DEFAULT_ASSISTANT_INTENT_TIMEOUT_MS = 45_000;
const MAX_INTENT_SCAN_CHARS = 65_536;
const MAX_JSON_PARSE_ATTEMPTS = 64;

/** Resolve intent classification timeout (ms); accepts positive integer without leading zero in [5_000, 300_000]. */
export function resolveAssistantIntentTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.SLIDESTUDIO_ASSISTANT_INTENT_TIMEOUT_MS?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw)) return DEFAULT_ASSISTANT_INTENT_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return DEFAULT_ASSISTANT_INTENT_TIMEOUT_MS;
  return Math.min(MAX_ASSISTANT_INTENT_TIMEOUT_MS, Math.max(MIN_ASSISTANT_INTENT_TIMEOUT_MS, parsed));
}

/** Resolve bounded completion token retry budgets for intent classification. */
export function resolveAssistantIntentBudgets(reasoningEffort: string | undefined): readonly number[] {
  return reasoningEffort ? [2048, 2048] : [512, 2048];
}

function skipWhitespace(text: string, start: number): number {
  let idx = start;
  while (idx < text.length && (text[idx] === " " || text[idx] === "\t" || text[idx] === "\r" || text[idx] === "\n")) {
    idx += 1;
  }
  return idx;
}

/** Linearly strip leading closed `<think>...</think>` blocks in O(n). */
export function stripLeadingThinkBlocks(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  let cursor = 0;
  while (lower.startsWith("<think>", cursor)) {
    const closeIdx = lower.indexOf("</think>", cursor + 7);
    if (closeIdx < 0) return "";
    cursor = skipWhitespace(trimmed, closeIdx + 8);
  }
  return cursor === 0 ? trimmed : trimmed.slice(cursor);
}

/** Linearly strip a single outer markdown code fence without backtracking regexes. */
export function stripOuterCodeFence(text: string): string {
  let out = text.trim();
  if (out.startsWith("```")) {
    let idx = 3;
    if (out.slice(idx, idx + 4).toLowerCase() === "json") idx += 4;
    out = out.slice(skipWhitespace(out, idx));
  }
  if (out.endsWith("```")) out = out.slice(0, -3).trimEnd();
  return out;
}

function tryParseIntentCandidate(candidate: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) && "intent" in parsed) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON brace fragment; keep scanning.
  }
  return undefined;
}

/**
 * Single-pass O(n) scanner for the first top-level balanced JSON object carrying `intent`.
 * Accepts only top-level closed objects (`stack.length === 0`) so truncated outer objects
 * cannot yield an inner nested object.
 */
export function extractFirstBalancedJsonObject(text: string): Record<string, unknown> | undefined {
  const slice = text.length > MAX_INTENT_SCAN_CHARS ? text.slice(0, MAX_INTENT_SCAN_CHARS) : text;
  const stack: number[] = [];
  let inString = false;
  let escaped = false;
  let attempts = 0;
  let result: Record<string, unknown> | undefined;

  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i];
    if (stack.length > 0 && inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"' && stack.length > 0) inString = true;
    else if (ch === "{") stack.push(i);
    else if (ch === "}" && stack.length > 0) {
      const start = stack.pop()!;
      if (stack.length !== 0) continue;
      inString = false;
      escaped = false;
      if (attempts >= MAX_JSON_PARSE_ATTEMPTS) return undefined;
      attempts += 1;
      const found = tryParseIntentCandidate(slice.slice(start, i + 1));
      if (found && result) return undefined;
      if (found) result = found;
    }
  }
  return stack.length ? undefined : result;
}

/**
 * Semantic/scope validation error isolated from provider/transport faults:
 * never poisons providerHealth and surfaces its controlled Chinese message directly.
 */
export class AssistantIntentValidationError extends Error {
  readonly retryable: boolean;

  constructor(message: string, options?: { retryable?: boolean }) {
    super(message);
    this.name = "AssistantIntentValidationError";
    this.retryable = options?.retryable ?? true;
  }
}

const CN_DIGITS = "零一二三四五六七八九";

export function cnNumber(n: number): string {
  if (n < 10) return CN_DIGITS[n]!;
  if (n === 10) return "十";
  if (n < 20) return `十${CN_DIGITS[n % 10]}`;
  return `${CN_DIGITS[Math.floor(n / 10)]}十${n % 10 ? CN_DIGITS[n % 10] : ""}`;
}

function chineseOrdinalToArabic(token: string): string {
  if (token === "十") return "10";
  if (token.length === 1) {
    const idx = CN_DIGITS.indexOf(token);
    return idx >= 1 ? String(idx) : token;
  }
  if (token.length === 2 && token[0] === "十") {
    const ones = CN_DIGITS.indexOf(token[1]!);
    return ones >= 1 ? String(10 + ones) : token;
  }
  if (token.length === 2 && token[1] === "十") {
    const tens = CN_DIGITS.indexOf(token[0]!);
    return tens >= 1 ? String(tens * 10) : token;
  }
  if (token.length === 3 && token[1] === "十") {
    const tens = CN_DIGITS.indexOf(token[0]!);
    const ones = CN_DIGITS.indexOf(token[2]!);
    return tens >= 1 && ones >= 1 ? String(tens * 10 + ones) : token;
  }
  return token;
}

/** Normalize surface punctuation, whitespace and Chinese/Arabic page ordinals without relaxing attribution. */
function normalizeQuoteSurface(text: string): string {
  const compact = text
    .normalize("NFKC")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/。/g, ".")
    .replace(/\s+/g, "");
  return compact.replace(
    /第([一二三四五六七八九十]{1,3}(?:[、,和与][一二三四五六七八九十]{1,3})*)页/g,
    (_full, list: string) => `第${list.replace(/[一二三四五六七八九十]{1,3}/g, chineseOrdinalToArabic)}页`,
  );
}

/** Check whether `quote` appears verbatim (or up to surface punctuation/whitespace/numeral form) in `text`. */
export function quoteMatchesText(text: string, quote: string): boolean {
  if (!quote) return false;
  if (text.includes(quote)) return true;
  const normQuote = normalizeQuoteSurface(quote);
  return Boolean(normQuote) && normalizeQuoteSurface(text).includes(normQuote);
}

/** Normalize common model aliases for `scopeEvidence.source`; unknown values fail closed. */
export function normalizeScopeSource(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (
    /^(?:request|user|user[_-]request|current[_-]request|latest|text|input|请求|用户请求|用户输入|本条请求|当前请求|本次请求|最新请求|当前消息|原文|直接)$/i.test(
      value,
    )
  ) {
    return "request";
  }
  if (/^(?:continuation|延续|继续|历史|上文|确认|继承)$/i.test(value)) {
    return "continuation";
  }
  return value;
}

/** Validate 1-based page numbers, accepting integers or positive integer strings without leading zeros. */
export function normalizePageNumbers(raw: unknown, pageCount: number): number[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  const out: number[] = [];
  for (const item of raw) {
    const page =
      typeof item === "number"
        ? item
        : typeof item === "string" && /^[1-9]\d*$/.test(item.trim())
          ? Number(item.trim())
          : NaN;
    if (!Number.isSafeInteger(page) || page < 1 || page > pageCount) return undefined;
    out.push(page);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Check whether a 1-based page number is literally named in `text` (Arabic, Chinese, page/slide, or P3). */
export function pageMentionedInText(page: number, text: string): boolean {
  text = text.replace(/(\d)\s*(?:两|三|四)页/g, "$1页");
  for (const [, from, to] of text.matchAll(
    /(?<![\d一二三四五六七八九十])第?([\d一二三四五六七八九十]+)\s*页?\s*(?:至|到|[-–—~])\s*第?([\d一二三四五六七八九十]+)\s*页/gu,
  )) {
    if (Number(chineseOrdinalToArabic(from!)) <= page && page <= Number(chineseOrdinalToArabic(to!))) return true;
  }
  for (const [list] of text.matchAll(/\b(?:pages?|slides?)\s*\d+(?:\s*(?:,?\s*\band\b|,|[-–—]|\bto\b)\s*\d+)*\b/gi)) {
    if (list.match(/\d+/g)?.some((n) => Number(n) === page)) return true;
    for (const [, from, to] of list.matchAll(/(\d+)\s*(?:[-–—]|\bto\b)\s*(\d+)/gi)) {
      if (Number(from) <= page && page <= Number(to)) return true;
    }
  }
  const forms = page >= 1 && page <= 99 ? [String(page), cnNumber(page)] : [String(page)];
  if (
    forms.some((form) =>
      new RegExp(
        `(?<![\\d一二三四五六七八九十])第?\\s*${form}\\s*(?:[、,，和与]\\s*[\\d一二三四五六七八九十]+\\s*)*页`,
      ).test(text),
    )
  ) {
    return true;
  }
  return new RegExp(`\\bP0?${page}\\b`, "i").test(text);
}

/** A page mentioned only as an exclusion is not a valid target, even when quoted verbatim. */
export function allowedPageMention(page: number, text: string): boolean {
  const excluded =
    /不要|别(?:动|改|碰)|不(?:要)?(?:动|改|碰|变)|除[了去]?|排除|跳过|\b(?:except|skip|exclude|unchanged|do not|don't)\b/i;
  return (
    pageMentionedInText(page, text) &&
    !text
      .split(/(?<!\d)[,，]|[,，](?!\s*\d)|[。;；!！?？\n]/u)
      .some((clause) => excluded.test(clause) && pageMentionedInText(page, clause))
  );
}

const WHOLE_DECK_REWRITE_RE = new RegExp(
  `(?:重做|重写|重新写|重新生成|推翻|重新做)[^，。；;.!?！？第页]{0,10}(?:PPT|文稿|演示|幻灯片|稿子|大纲)(?!\\s*(?:第|[0-9]))` +
    `|(?:整[个份]|全部|所有|整篇|这[份个])\\s*(?:PPT|文稿|演示|幻灯片|稿子)[^，。；;.!?！？第页]{0,8}(?:重做|重写|重新写|重新生成|推翻|重新做)` +
    `|(?:推翻重来|从头再来|从头重做|全部重做|整稿重做|整份重做|全部重写|整稿重写|完全重做|整体重做|重构大纲)` +
    `|\\b(?:start over|start from scratch)\\b` +
    `|\\b(?:rewrite|regenerate|redo)\\b[^,.;!?]{0,25}\\b(?:deck|presentation|everything|(?:whole|entire|all)\\s+(?:the\\s+)?slides)\\b`,
  "i",
);

/** True only when the text explicitly requests wiping/rewriting the whole deck; false for single-page redos. */
export function hasWholeDeckRewriteEvidence(text: string): boolean {
  return WHOLE_DECK_REWRITE_RE.test(text);
}

function readAnsweredQuestions(root: string): { role: "user"; text: string; at: string }[] {
  const questionFile = path.join(root, "_agent", "assistant-questions.v1.json");
  if (!fs.existsSync(questionFile)) return [];
  try {
    const questions = JSON.parse(fs.readFileSync(questionFile, "utf8")) as AssistantQuestion[];
    if (!Array.isArray(questions)) return [];
    return questions
      .filter((item) => item.status === "answered" && item.answer)
      .slice(-4)
      .map((row) => ({
        role: "user" as const,
        at: row.answeredAt || row.at,
        text: row.questions
          .map((question) => {
            const answer = row.answer!.answers.find((entry) => entry.id === question.id);
            return `${question.question}：${[...(answer?.selected || []), answer?.custom || ""].filter(Boolean).join("、")}`;
          })
          .join("\n")
          .slice(0, 3000),
      }));
  } catch {
    return [];
  }
}

function readTraceAssistantMessages(root: string): { role: "assistant"; text: string; at: string }[] {
  const file = path.join(root, "_agent", "agent-trace.jsonl");
  let fd: number | undefined;
  let text: string;
  try {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return [];
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - 262144);
    const buffer = Buffer.alloc(size - start);
    const read = fs.readSync(fd, buffer, 0, buffer.length, start);
    text = buffer.toString("utf8", 0, read);
    if (start) text = text.slice(text.indexOf("\n") + 1);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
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
  return [...messages.values()].slice(-8);
}

/** Only public user/assistant text is used; tool logs and private reasoning are excluded. */
export function assistantIntentHistory(root: string): { role: "user" | "assistant"; text: string; at: string }[] {
  const users = readConversation(root)
    .messages.slice(-8)
    .map((message) => ({ role: "user" as const, text: message.text.slice(0, 3000), at: message.at }));
  return [...users, ...readAnsweredQuestions(root), ...readTraceAssistantMessages(root)]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-12);
}
