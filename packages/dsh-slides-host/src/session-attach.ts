import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { loadProject, withProjectWriteLock } from "@open-slidestudio/pptd-v2";
import {
  readRunLedger,
  recordPageRevision,
  recordSourceReceipt,
  recordTodo,
  validatePlanPageIds,
  writeDomainRuntime,
} from "@open-slidestudio/presentation-run";
import { isForbiddenGenerateRoute } from "./args.js";
import { readConversation } from "./assistant-conversation.js";
import { readJson, sendJson } from "./http-json.js";
import { acquireProjectLease, ProjectLeaseConflict, readProjectLease, releaseProjectLease } from "./lease.js";
import { projectAccess, sessionForbidden } from "./project-access.js";
import type { SliceSessionBinding } from "./protocol.js";
import type { SlidesHostRuntime } from "./routes.js";
import { readSliceRuntimeFile } from "./runtime.js";
import { withSessionTransition, type ModelSelectionInput } from "./session-transition.js";
import { bindingPath } from "./slice-session.js";

export type CreateIdleAgent = (
  id: string,
  selection: Partial<ModelSelectionInput>,
) => Promise<{
  provider: SliceSessionBinding["provider"];
  editorBaseUrl: string;
  dispose(): Promise<void>;
}>;

class AttachError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function modelSelection(raw: unknown): Partial<ModelSelectionInput> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AttachError(400, "请选择有效的模型");
  const selection: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!["provider", "model", "reasoningEffort"].includes(key) || typeof value !== "string" || !value.trim())
      throw new AttachError(400, "请选择有效的模型");
    selection[key] = value.trim();
  }
  if (isForbiddenGenerateRoute(selection.provider ?? "", selection.model)) throw new AttachError(400, "该模型不可用");
  return selection;
}

/** Check links before the YAML loader follows any page reference or reads side files. */
function validateTree(root: string) {
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop()!;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) pending.push(path.join(directory, entry.name));
      else if (!entry.isFile()) throw new AttachError(400, "项目包含不支持的链接或特殊文件");
    }
  }
}

function readDeck(root: string, principal: string, requireOwner = false) {
  // Decks created before per-project ACLs have no owner file; only an explicit
  // denial blocks the attach. bindProject stamps ownership at bind time.
  const access = projectAccess(root, principal);
  if (access === "denied" || (requireOwner && access === "missing")) throw new AttachError(403, "无权访问此文稿");
  try {
    validateTree(root);
    const deck = loadProject(root);
    const ids = deck.pages.map((page) => path.basename(page.path, ".page"));
    if (
      ["deck.pptd", "presentation.pptd"].includes(path.basename(deck.manifestPath)) &&
      deck.pages.every((page) => page.path.endsWith(".page")) &&
      validatePlanPageIds(ids).ok
    )
      return deck;
  } catch {
    // Do not send file paths or YAML parser diagnostics to a browser.
  }
  throw new AttachError(400, "无法读取有效的 PPTD v2 文稿，请检查文稿目录和页面");
}

function existingBinding(runtime: SlidesHostRuntime, root: string): SliceSessionBinding | undefined {
  const file = bindingPath(root);
  const run = path.join(root, "_agent", "presentation-run.v1.json");
  if (!fs.existsSync(file) && !fs.existsSync(run)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    const { dshSessionId } = saved;
    const binding = runtime.store.bindingFor(dshSessionId);
    const persisted = fs.existsSync(run) ? JSON.parse(fs.readFileSync(run, "utf8")) : undefined;
    if (
      binding &&
      saved.version === 1 &&
      saved.projectRoot === binding.projectRoot &&
      saved.attached === binding.attached &&
      runtime.store.resolveRoot(binding) === root &&
      ((!binding.attached && !persisted) || (persisted?.sessionId === dshSessionId && persisted.projectRoot === root))
    )
      return binding;
  } catch {
    // Never replace or adopt inconsistent bindings.
  }
  throw new AttachError(409, "文稿已有不一致的会话记录，请联系管理员检查");
}

/** Decks without an ACL become owned by the principal that attached them. */
function stampOwnership(root: string, principal: string) {
  if (projectAccess(root, principal) !== "missing") return;
  const identity = principal ? { owner: principal } : { owner: null, localOnly: true };
  const file = path.join(root, "_agent", "owner.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ version: 1, ...identity, collaborators: [], createdAt: new Date().toISOString() }, null, 2) + "\n",
    { flag: "wx" },
  );
}

async function bindProject(
  runtime: SlidesHostRuntime,
  root: string,
  principal: string,
  selection: Partial<ModelSelectionInput>,
) {
  const sessionId = crypto.randomUUID();
  const requireOwner = projectAccess(root, principal) === "allowed";
  let agent;
  try {
    if (!runtime.createIdleAgent) throw new Error("agent unavailable");
    agent = await runtime.createIdleAgent(sessionId, selection);
  } catch {
    throw new AttachError(503, "AI 模型暂不可用，请选择已启用的模型或联系管理员配置");
  }
  const { provider, editorBaseUrl } = agent;
  const dir = path.join(root, "_agent");
  const run = path.join(dir, "presentation-run.v1.json");
  let leased = false;
  try {
    // Recheck the ACL and deck after asynchronous provider and agent setup.
    if (runtime.store.existingRoot(root) !== root) throw new AttachError(404, "找不到文稿");
    const deck = readDeck(root, principal, requireOwner);
    if (existingBinding(runtime, root)) throw new AttachError(409, "文稿会话已变更，请刷新");
    const prior = fs.existsSync(path.join(dir, "runtime.json")) ? readSliceRuntimeFile(root) : {};
    const brief = typeof prior.brief === "string" ? prior.brief : (deck.presentation.title ?? "");
    const conversation = readConversation(root);
    withProjectWriteLock(root, () => {
      try {
        acquireProjectLease(root, "dsh", sessionId);
      } catch (error) {
        if (error instanceof ProjectLeaseConflict) throw new AttachError(409, "文稿正在由其他会话使用，请稍后重试");
        throw error;
      }
    });
    leased = true;
    await runtime.presentation.open({
      projectRoot: root,
      sessionId,
      brief,
      design: { kind: "self-directed" },
      provider,
      editorBaseUrl,
    });
    if (runtime.store.existingRoot(root) !== root) throw new AttachError(404, "找不到文稿");
    return withProjectWriteLock(root, () => {
      const current = readDeck(root, principal, requireOwner);
      writeDomainRuntime(root, {
        designDirection: "self-directed",
        ...prior,
        brief,
        editorBaseUrl,
        strictExecution: true,
        principal,
      });
      recordImportedDeck(current, sessionId, runtime.presentation.epochFor(sessionId));
      const chat = path.join(dir, "assistant-conversation.v1.json");
      if (!fs.existsSync(chat))
        fs.writeFileSync(chat, JSON.stringify({ ...conversation, mode: "edit" }), { flag: "wx" });
      stampOwnership(root, principal);
      return runtime.store.attachProject(root, sessionId, provider);
    });
  } catch (error) {
    try {
      if (
        leased &&
        runtime.store.existingRoot(root) === root &&
        fs.lstatSync(dir).isDirectory() &&
        readProjectLease(root)?.sessionId === sessionId
      ) {
        releaseProjectLease(root, "dsh");
        if (
          fs.lstatSync(run, { throwIfNoEntry: false })?.isFile() &&
          JSON.parse(fs.readFileSync(run, "utf8")).sessionId === sessionId
        )
          fs.unlinkSync(run);
      }
    } finally {
      await agent.dispose();
    }
    throw error;
  }
}

/** Use the imported design and its actual page order as the baseline for scoped edits.
 * Do not claim catalog reads, composition or visual reviews on behalf of the agent. */
function recordImportedDeck(deck: ReturnType<typeof loadProject>, sessionId: string, contextEpochId: string) {
  const root = deck.rootDir;
  const context = { contextEpochId, commandId: `attach:${sessionId}` };
  const pages = deck.pages.map(({ path: file, page }) => ({
    pageId: path.basename(file, ".page"),
    page,
  }));
  if (pages.length && !readRunLedger(root)?.facts.some((fact) => fact.type === "todo.committed")) {
    recordTodo(
      root,
      context,
      pages.map(({ pageId, page }) => ({
        pageId,
        title: pageId,
        layoutFamily: page.pageType?.trim() || "content",
        layoutId: page.layoutId,
        exhibits: [],
      })),
    );
  }
  const source = crypto.createHash("sha256").update(JSON.stringify(deck.presentation));
  for (const { pageId, page } of pages) {
    source.update(recordPageRevision(root, context, pageId, page).pageSha256);
  }
  recordSourceReceipt(root, {
    sourceId: `pptd:sha256:${source.digest("hex")}`,
    state: "adopted",
    toolCallId: context.commandId,
  });
}

export async function handleSessionAttach({
  runtime,
  req,
  res,
  principal,
}: {
  runtime: SlidesHostRuntime;
  req: IncomingMessage;
  res: ServerResponse;
  principal: string;
}) {
  try {
    const body = await readJson(req).catch(() => {
      throw new AttachError(400, "请求格式无效");
    });
    if (typeof body?.projectPath !== "string" || !body.projectPath.trim()) throw new AttachError(400, "请指定文稿目录");
    const root = runtime.store.existingRoot(body.projectPath);
    if (!root) throw new AttachError(404, "找不到文稿");
    const selection = modelSelection(body.modelSelection);
    await withSessionTransition(`attach:${root}`, async () => {
      readDeck(root, principal);
      const existing = existingBinding(runtime, root);
      if (existing && sessionForbidden(runtime, existing.dshSessionId, principal))
        throw new AttachError(403, "无权访问此文稿");
      const binding = existing ?? (await bindProject(runtime, root, principal, selection));
      sendJson(res, 200, {
        ok: true,
        sessionId: binding.dshSessionId,
        projectPath: binding.projectRoot,
        attached: true,
        reused: Boolean(existing),
      });
    });
  } catch (error) {
    if (error instanceof AttachError) sendJson(res, error.status, { error: error.message });
    else sendJson(res, 500, { error: "无法为此文稿建立 AI 会话，请稍后重试" });
  }
}
