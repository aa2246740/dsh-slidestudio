import type { AssistantQuestions } from "./assistant-questions.js";
import { assistantIntentHistory, type AssistantIntent, type AssistantIntentInput } from "./assistant-intent.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import fs from "node:fs";
import {
  discussionContext,
  discussionInstruction,
  discussionOnly,
  generationInstruction,
  readConversation,
  recordConversationMessage,
  type ConversationMessage,
} from "./assistant-conversation.js";
import path from "node:path";
import { userTurnMessage, type SlidesSessionHandle } from "./session-handle.js";
import {
  authorizePageEdits,
  inspectProjectCapabilities,
  inspectProjectExecution,
  readVerifiedDelivery,
  type PresentationRun,
  type RunInspection,
} from "@open-slidestudio/presentation-run";
import { attachmentsStoreDir, MaterialVerificationError, verifySessionMaterials } from "@open-slidestudio/slides-tools";
import {
  deckTitleFromBrief,
  pickCoverRevision,
  pickRasterFile,
  pickRequestedRasterFile,
  SliceSessionStore,
} from "./slice-session.js";
import { connectionState, deleteHomeKey, saveHomeKey, slidesProviders } from "./providers.js";
import { parseByokUpsert, readByokProviders, removeByokProvider, upsertByokProvider } from "./byok.js";
import { loadProject } from "@open-slidestudio/pptd-v2";
import { editorOrigin as defaultEditorOrigin, proxyToEditor, shouldProxyToEditor } from "./product-proxy.js";
import { isForbiddenGenerateRoute, type SlidesLlmModel } from "./args.js";
import { removeLocalProviderProfile, upsertLocalProviderProfile, type RuntimeModelCatalog } from "./local-models.js";
import { clearRateLimitWait, isUnrecoverableFault, readAgentError, readRateLimitWait } from "./agent-fault.js";
import { recordAcceptedTurnAttachments, resolveEditorEditFollowupOptions } from "./context-summary.js";
import { hasActiveLiveTurn, markInterruptedTurn } from "./interruption.js";
import {
  assertExpectedAttempt,
  beginAttempt,
  parseExpectedAttemptId,
  parseModelSelection,
  readAttempt,
  SessionTransitionConflict,
  withSessionTransition,
} from "./session-transition.js";
import {
  generationFormat,
  verifiedAttachment,
  assertAttachmentBudget,
  inputSha256,
  type EditorAttachment,
} from "./generation-input.js";
export type { EditorAttachment } from "./generation-input.js";
import { assertHubProduceGatesReady, StaleProduceGatesError } from "./produce-gates.js";
import { attachSessionLive } from "./session-live.js";
import type { RenderRuntimeSnapshot } from "./runtime-provision.js";
import { handleRuntimeRoutes } from "./runtime-routes.js";
import { readJson, sendJson } from "./http-json.js";
import type { SliceSessionBinding, SliceSessionSnapshot } from "./protocol.js";
import { sessionForbidden } from "./project-access.js";
import { handleSessionAttach, type CreateIdleAgent } from "./session-attach.js";
import {
  materialAttachments,
  materializeTurnAttachments,
  projectTurnTextWithAttachments,
} from "./session-materials.js";
export { turnTextWithAttachments } from "./session-materials.js";

export type SlidesHostRuntime = {
  questions?: AssistantQuestions;
  store: SliceSessionStore;
  workspaceRoot: string;
  dataRoot?: string;
  dshHome: string;
  renderRuntime?: () => RenderRuntimeSnapshot;
  startRenderRuntime?: () => Promise<void>;
  presentation: PresentationRun;
  agentBusy: (sessionId: string) => boolean;
  markBusy: (sessionId: string) => void;
  cancelRateLimitWait: (sessionId: string) => void;
  operatorStop: (sessionId: string) => Promise<void>;
  /** The live session runtime handle, or undefined until the session is opened in this process. */
  getAgent(sessionId: string): SlidesSessionHandle | undefined;
  resolveAssistantIntent?: (input: AssistantIntentInput) => Promise<AssistantIntent>;
  /**
   * Last observed call outcome per provider, fed by the intent/turn path.
   * Credentials alone do not prove a route works: a signed-in oauth route
   * whose adapter is not mounted in this kernel, or a gateway whose upstream
   * is down, only reveals itself on a real call. The roster merges this so a
   * dead route stops presenting as ready after its first failure instead of
   * crashing every turn it is picked for.
   */
  providerHealth?: (provider: string) => { readonly kind: "broken" | "degraded"; readonly reason: string } | undefined;
  /**
   * Live adapter metadata. Missing on older runtimes/tests uses the local
   * roster and declared profile/catalog metadata; an empty live list does not.
   */
  listModelCatalog?: () => Promise<RuntimeModelCatalog>;
  managedModels?: boolean;
  createIdleAgent?: CreateIdleAgent;
  createAgent(input: {
    brief: string;
    conversationMode?: "discuss";
    designSystemId?: string;
    provider?: string;
    model?: string;
    reasoningEffort?: string;
    kind?: "Slides";
    layout?: "16:9" | "4:3";
    attachments?: readonly EditorAttachment[];
  }): Promise<{ sessionId: string; projectPath?: string }>;
  resumeAgent(sessionId: string): Promise<void>;
  switchModel(sessionId: string, model: SlidesLlmModel, provider?: string, reasoningEffort?: string): Promise<void>;
  resolveAttachments?: (attachmentIds: readonly string[]) => Promise<readonly EditorAttachment[]>;
};

/** The read endpoint and recovery transition use the same live projection. */
function currentExecution(
  runtime: SlidesHostRuntime,
  binding: NonNullable<ReturnType<SliceSessionStore["bindingFor"]>>,
  phase: string,
) {
  const root = runtime.store.resolveRoot(binding);
  const wait = readRateLimitWait(root);
  const fault = readAgentError(root);
  return inspectProjectExecution({
    root,
    agentBusy: runtime.agentBusy(binding.dshSessionId) || hasActiveLiveTurn(root, binding.dshSessionId),
    retryScheduled: Boolean(wait && wait.nextRetryAt > Date.now()),
    capability: inspectProjectCapabilities(root),
    verifiedDelivery: readVerifiedDelivery(root),
    currentAttemptId: readAttempt(root)?.attemptId ?? null,
    terminalFault: fault
      ? {
          attemptId: fault.attemptId,
          code: fault.code,
          message: fault.detail,
          phase,
          recoverable: !isUnrecoverableFault(fault),
        }
      : undefined,
    binding: { provider: binding.provider, design: binding.design },
  });
}

/** A batch id is a receipt only while the project file still holds it preparing. */
function pendingCommentSubmissionId(root: string, authorizationId: string): string | undefined {
  const id = /^comment-batch:[a-f0-9-]{36}$/.test(authorizationId)
    ? authorizationId.slice("comment-batch:".length)
    : "";
  if (!id) return undefined;
  try {
    const file = path.join(root, "_agent", "comment-submissions.v1.json");
    if (!fs.existsSync(file)) return undefined;
    const value = JSON.parse(fs.readFileSync(file, "utf8")) as { submissions?: unknown };
    const submissions = Array.isArray(value?.submissions) ? value.submissions : [];
    return submissions.some(
      (item) =>
        item &&
        typeof item === "object" &&
        (item as Record<string, unknown>).id === id &&
        (item as Record<string, unknown>).status === "preparing",
    )
      ? id
      : undefined;
  } catch {
    return undefined;
  }
}

const MAX_TURN_ATTACHMENTS = 6;

function attachmentIdsFromBody(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("attachments must be an array of uploaded attachment IDs");
  if (value.length > MAX_TURN_ATTACHMENTS) {
    throw new Error(`at most ${MAX_TURN_ATTACHMENTS} attachments may be sent in one Agent turn`);
  }
  const ids: string[] = [];
  for (const item of value) {
    const id = String(
      typeof item === "string"
        ? item
        : item && typeof item === "object" && !Array.isArray(item)
          ? ((item as Record<string, unknown>).id ?? "")
          : "",
    ).trim();
    if (!id || id.length > 200 || id.includes("/")) {
      throw new Error("each attachment must have a valid uploaded attachment ID");
    }
    if (ids.includes(id)) throw new Error("duplicate attachment selection");
    if (id.includes("\\") || id === "." || id === "..") throw new Error("invalid attachment ID");
    ids.push(id);
  }
  return ids;
}

export async function resolveEditorAttachments(
  attachmentIds: readonly string[],
  fetchImpl: typeof fetch = fetch,
  editorOrigin = defaultEditorOrigin(),
): Promise<EditorAttachment[]> {
  const attachments: EditorAttachment[] = [];
  for (const id of attachmentIds) {
    const response = await fetchImpl(`${editorOrigin}/api/attachments/${encodeURIComponent(id)}`);
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) throw new Error(String(body.error || `attachment not found: ${id}`));
    attachments.push(verifiedAttachment(id, body));
  }
  assertAttachmentBudget(attachments);
  return attachments;
}

async function selectedAttachments(
  runtime: SlidesHostRuntime,
  ids: readonly string[],
): Promise<readonly EditorAttachment[]> {
  const resolved = await (runtime.resolveAttachments ?? resolveEditorAttachments)(ids);
  if (resolved.length !== ids.length) throw new Error("attachment resolver did not return every selected file");
  const dataRoot = runtime.dataRoot ?? runtime.workspaceRoot;
  const expectedStoreId = inputSha256(attachmentsStoreDir(dataRoot));
  const checked = resolved.map((attachment, index) => {
    const verified = verifiedAttachment(ids[index]!, { ...attachment });
    if (verified.storeId !== expectedStoreId) throw new Error("attachment belongs to another upload store");
    return verified;
  });
  assertAttachmentBudget(checked);
  verifySessionMaterials(dataRoot, materialAttachments(checked));
  return checked;
}

export type EditorReviewScope = Readonly<{
  kind: "elements" | "page";
  pageId: string;
  elementIds: readonly string[];
  pageRevision: number;
  pageSha256: string;
  commentId: string;
  commentRevision: number;
}>;

/**
 * Validate one review-scope entry against the page edit it authorizes.
 *
 * `page` is the entry from `editorEdit.pages` (or `editorEdit` itself for the
 * single-page contract); a batch validates every item against its own page so a
 * cross-page turn cannot borrow another page's revision or hash.
 */
function reviewScopeEntryFrom(scope: Record<string, unknown>, page: Record<string, unknown>): EditorReviewScope {
  const edit = page;
  const kind = scope.kind;
  const pageId = String(scope.pageId ?? "").trim();
  const pageRevision = Number(scope.pageRevision);
  const pageSha256 = String(scope.pageSha256 ?? "")
    .trim()
    .toLowerCase();
  const commentId = String(scope.commentId ?? "").trim();
  const commentRevision = Number(scope.commentRevision);
  if (kind !== "elements" && kind !== "page") throw new Error("review scope kind must be elements or page");
  if (!pageId || pageId !== String(edit.pageId ?? "").trim()) {
    throw new Error("review scope pageId must match editorEdit.pageId");
  }
  if (!Number.isSafeInteger(pageRevision) || pageRevision < 1 || pageRevision !== Number(edit.revision)) {
    throw new Error("review scope pageRevision must match editorEdit.revision");
  }
  if (
    !/^[a-f0-9]{64}$/.test(pageSha256) ||
    pageSha256 !==
      String(edit.pageSha256 ?? "")
        .trim()
        .toLowerCase()
  ) {
    throw new Error("review scope pageSha256 must match editorEdit.pageSha256");
  }
  if (!commentId || !Number.isSafeInteger(commentRevision) || commentRevision < 1) {
    throw new Error("review scope commentId and commentRevision are required");
  }
  if (!Array.isArray(scope.elementIds)) throw new Error("review scope elementIds must be an array");
  const elementIds = [...new Set(scope.elementIds.map((value) => String(value).trim()))];
  if (elementIds.some((id) => !id || id.length > 200) || elementIds.length > 100) {
    throw new Error("review scope contains an invalid elementId");
  }
  if (kind === "elements" && elementIds.length === 0) {
    throw new Error("element review scope requires at least one elementId");
  }
  if (kind === "page" && elementIds.length !== 0) {
    throw new Error("page review scope cannot include elementIds");
  }
  return { kind, pageId, elementIds, pageRevision, pageSha256, commentId, commentRevision };
}

export function editorReviewScopeFromEdit(edit: Record<string, unknown>): EditorReviewScope | undefined {
  const raw = edit.reviewScope;
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("editorEdit.reviewScope must be an object");
  }
  const scope = raw as Record<string, unknown>;
  if (Array.isArray(scope.items)) {
    throw new Error("a batch review scope must be sent through editorReviewScopesFromEdit");
  }
  return reviewScopeEntryFrom(scope, edit);
}

/**
 * Review scopes for one turn: a single page/comment, or a cross-page batch.
 *
 * Pages are unique authorization baselines; multiple comments can target the
 * same page. Resolve by pageId rather than array position, preserving each
 * comment's exact element set and verifying every authorized page is covered.
 */
export function editorReviewScopesFromEdit(edit: Record<string, unknown>): readonly EditorReviewScope[] | undefined {
  const raw = edit.reviewScope;
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("editorEdit.reviewScope must be an object");
  }
  const scope = raw as Record<string, unknown>;
  if (!Array.isArray(scope.items)) {
    const single = editorReviewScopeFromEdit(edit);
    return single ? [single] : undefined;
  }
  const items = scope.items;
  if (!items.length) throw new Error("reviewScope.items must not be empty");
  const pages: readonly unknown[] = Array.isArray(edit.pages) ? edit.pages : [edit];
  const pagesById = new Map<string, Record<string, unknown>>();
  for (const rawPage of pages) {
    if (!rawPage || typeof rawPage !== "object" || Array.isArray(rawPage)) {
      throw new Error("editorEdit.pages entries must be objects");
    }
    const page = rawPage as Record<string, unknown>;
    const pageId = String(page.pageId ?? "").trim();
    if (!pageId) throw new Error("editorEdit.pages requires pageId");
    if (pagesById.has(pageId)) throw new Error("editorEdit.pages must not claim the same page twice");
    pagesById.set(pageId, page);
  }
  const seenPages = new Set<string>();
  const seenComments = new Set<string>();
  const entries = items.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("reviewScope.items entries must be objects");
    }
    const record = item as Record<string, unknown>;
    const page = pagesById.get(String(record.pageId ?? "").trim());
    if (!page) throw new Error("review scope pageId must match an authorized editorEdit.pages entry");
    const entry = reviewScopeEntryFrom(record, page);
    if (seenComments.has(entry.commentId)) throw new Error("reviewScope.items contains a duplicate comment");
    seenPages.add(entry.pageId);
    seenComments.add(entry.commentId);
    return entry;
  });
  if (seenPages.size !== pagesById.size) {
    throw new Error("reviewScope.items must cover every authorized page");
  }
  return entries;
}

export function turnTextWithReviewScope(
  text: string,
  scope: EditorReviewScope | readonly EditorReviewScope[] | undefined,
): string {
  if (!scope) return text;
  const scopes = Array.isArray(scope) ? scope : [scope as EditorReviewScope];
  if (!scopes.length) return text;
  if (scopes.length === 1) {
    const only = scopes[0]!;
    const target =
      only.kind === "elements"
        ? `Only modify the exact selected elementIds ${JSON.stringify(only.elementIds)}. Do not modify page metadata, element order, or any other element.`
        : "This is an explicit whole-page review. Modify only this page and no other page or deck metadata.";
    return `${text}\n\n<editor_review_scope>\nServer-verified scope for comment ${JSON.stringify(only.commentId)} revision ${only.commentRevision}: pageId=${JSON.stringify(only.pageId)}, pageRevision=${only.pageRevision}, pageSha256=${only.pageSha256}. ${target}\n</editor_review_scope>`;
  }
  const pageIds = new Set(scopes.map((entry) => entry.pageId));
  const blocks = scopes.map((entry) => {
    const target =
      entry.kind === "elements"
        ? `For this comment, modify only elementIds ${JSON.stringify(entry.elementIds)} on this page.`
        : "This is an explicit whole-page review for this page only.";
    return `- comment ${JSON.stringify(entry.commentId)} revision ${entry.commentRevision}: pageId=${JSON.stringify(entry.pageId)}, pageRevision=${entry.pageRevision}, pageSha256=${entry.pageSha256}. ${target}`;
  });
  return `${text}\n\n<editor_review_scope>\nServer-verified batch scope for ${scopes.length} comments across ${pageIds.size} page(s). Work only inside these pages and element sets, keep every other page untouched, and pass each page's own pageSha256 as its expectedPageSha256.\n${blocks.join("\n")}\n</editor_review_scope>`;
}

const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|\[?::1\]?|localhost)(?::\d+)?$/i;
const PROVIDER_ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

/**
 * The Hub listens on loopback, but a malicious page can still aim a cross-site
 * fetch at it (DNS rebinding included). Every request needs a loopback Host;
 * mutating routes additionally reject cross-site fetch metadata/Origins and
 * non-JSON bodies.
 */
function requestGuardFailure(req: IncomingMessage): string | undefined {
  if (!LOOPBACK_HOST_RE.test(String(req.headers?.host ?? ""))) {
    return "host not allowed";
  }
  const method = req.method ?? "GET";
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return undefined;
  const site = String(req.headers?.["sec-fetch-site"] ?? "").toLowerCase();
  if (site && site !== "same-origin" && site !== "same-site" && site !== "none") {
    return "cross-site request rejected";
  }
  const origin = String(req.headers?.origin ?? "");
  if (origin) {
    try {
      if (!LOOPBACK_HOST_RE.test(new URL(origin).host)) return "origin not allowed";
    } catch {
      return "origin not allowed";
    }
  }
  const type = String(req.headers?.["content-type"] ?? "");
  // Browsers send `Content-Length: 0` on a bodyless POST (session stop); only a
  // request that actually carries bytes has a body whose type must be JSON.
  const hasBody =
    Number(req.headers?.["content-length"] ?? 0) > 0 ||
    /chunked/i.test(String(req.headers?.["transfer-encoding"] ?? ""));
  if ((type || hasBody) && !/^application\/json\b/i.test(type)) {
    return "mutating requests require application/json";
  }
  return undefined;
}

function match(pathname: string, pattern: string): Record<string, string> | undefined {
  const pathParts = pathname.split("/").filter(Boolean);
  const patParts = pattern.split("/").filter(Boolean);
  if (pathParts.length !== patParts.length) return undefined;
  const params: Record<string, string> = {};
  for (let i = 0; i < patParts.length; i += 1) {
    const part = patParts[i]!;
    if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(pathParts[i]!);
    else if (part !== pathParts[i]) return undefined;
  }
  return params;
}

export function handleProductRequest(runtime: SlidesHostRuntime, req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const pathname = url.pathname;
  if (pathname === "/api/generate" || pathname === "/api/generate-status") {
    sendJson(res, 410, {
      error: "Hub generate uses DSH. POST /slides/sessions. createPiBrain is not the product path.",
      kernel: "dsh",
    });
    return true;
  }
  if (pathname.startsWith("/api/pi/")) {
    sendJson(res, 410, {
      error: "Pi login routes are not on the product path. Use /slides/providers.",
      kernel: "dsh",
    });
    return true;
  }
  if (shouldProxyToEditor(pathname)) {
    proxyToEditor(req, res);
    return true;
  }
  return false;
}

/** Session-scoped routes share one ACL decision before any handler runs. */
function aclSessionId(pathname: string): string | undefined {
  for (const pattern of [
    "/slides/state/:sessionId",
    "/slides/raster/:sessionId/:pageId",
    "/slides/sessions/:sessionId/turn",
    "/slides/sessions/:sessionId/model",
    "/slides/sessions/:sessionId/events",
    "/slides/sessions/:sessionId/stop",
    "/slides/sessions/:sessionId/questions/:questionId",
  ]) {
    const hit = match(pathname, pattern);
    if (hit?.sessionId) return hit.sessionId;
  }
  return undefined;
}

/** Run inspection only discovers deck.pptd. Attached imports can use presentation.pptd too. */
async function attachedAwareInspection(
  runtime: SlidesHostRuntime,
  binding: SliceSessionBinding,
  snap: SliceSessionSnapshot,
  inspection: RunInspection,
): Promise<RunInspection> {
  if (!binding.attached || inspection.pageCount === snap.project.pageCount) return inspection;
  const { pages } = loadProject(runtime.store.resolveRoot(binding));
  const pageOrder = pages.map((page) => path.basename(page.path, ".page"));
  return {
    ...inspection,
    title: snap.project.title,
    pageCount: pageOrder.length,
    pageOrder,
    pages: inspection.pages.filter((page) => pageOrder.includes(page.pageId)),
  };
}
export function handleSlidesRequest(runtime: SlidesHostRuntime, req: IncomingMessage, res: ServerResponse): void {
  void (async () => {
    const guardFailure = requestGuardFailure(req);
    if (guardFailure) {
      sendJson(res, 403, { error: guardFailure });
      return;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    const principal = String(req.headers["x-slides-principal"] ?? "").trim();
    const aclSession = aclSessionId(pathname);
    if (aclSession && sessionForbidden(runtime, aclSession, principal)) {
      sendJson(res, 403, { error: "forbidden" });
      return;
    }
    if (await handleRuntimeRoutes(runtime, req, res, url, { match })) return;
    if (req.method === "POST" && pathname === "/slides/providers") {
      try {
        const body = await readJson(req);
        const provider = parseByokUpsert(body);
        if (isForbiddenGenerateRoute(provider.id)) {
          sendJson(res, 400, { error: "Antigravity is not imported" });
          return;
        }
        upsertByokProvider(runtime.dshHome, provider);
        // Register into the kernel catalog: settings.yaml resolves the provider
        // on the next agent create, and the local extras file survives the next
        // catalog regeneration. Without this the BYOK row is a dead control.
        upsertLocalProviderProfile(runtime.dshHome, {
          id: provider.id,
          name: provider.name,
          apiKeyEnv: provider.apiKeyEnv,
          baseURL: provider.baseURL,
          api: provider.api,
          models: provider.models,
        });
        const apiKey = String(body.apiKey ?? body.key ?? "").trim();
        if (apiKey) saveHomeKey(runtime.dshHome, provider.id, apiKey);
        sendJson(res, 200, {
          ok: true,
          providers: slidesProviders(runtime.dshHome),
          byok: readByokProviders(runtime.dshHome),
        });
      } catch (error) {
        sendJson(res, 400, {
          ok: false,
          error: error instanceof Error ? error.message : "invalid provider",
        });
      }
      return;
    }
    const removeParams = match(pathname, "/slides/providers/:providerId");
    if (req.method === "DELETE" && removeParams && !pathname.endsWith("/key")) {
      const providerId = removeParams.providerId!;
      if (!PROVIDER_ID_RE.test(providerId) || isForbiddenGenerateRoute(providerId)) {
        sendJson(res, 400, { error: "invalid provider id" });
        return;
      }
      deleteHomeKey(runtime.dshHome, providerId);
      const removed = removeByokProvider(runtime.dshHome, providerId);
      if (removed) removeLocalProviderProfile(runtime.dshHome, providerId);
      sendJson(res, 200, {
        ok: true,
        removed,
        providers: slidesProviders(runtime.dshHome),
      });
      return;
    }
    const keyParams = match(pathname, "/slides/providers/:providerId/key");
    if (req.method === "POST" && keyParams) {
      const providerId = keyParams.providerId!;
      if (!PROVIDER_ID_RE.test(providerId) || isForbiddenGenerateRoute(providerId)) {
        sendJson(res, 400, { error: "invalid provider id" });
        return;
      }
      const known = slidesProviders(runtime.dshHome).some((row) => row.id === providerId);
      if (!known && providerId !== "minimax-cn") {
        sendJson(res, 400, { error: `unknown provider ${providerId}` });
        return;
      }
      const body = await readJson(req);
      const apiKey = String(body.apiKey ?? body.key ?? "").trim();
      try {
        saveHomeKey(runtime.dshHome, providerId, apiKey);
      } catch (error) {
        sendJson(res, 400, {
          ok: false,
          error: error instanceof Error ? error.message : "invalid api key",
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        connection: connectionState(runtime.dshHome),
        providers: slidesProviders(runtime.dshHome),
      });
      return;
    }
    if (req.method === "DELETE" && keyParams) {
      const providerId = keyParams.providerId!;
      if (!PROVIDER_ID_RE.test(providerId) || isForbiddenGenerateRoute(providerId)) {
        sendJson(res, 400, { error: "invalid provider id" });
        return;
      }
      const existed = deleteHomeKey(runtime.dshHome, providerId);
      sendJson(res, 200, {
        ok: true,
        removed: existed,
        connection: connectionState(runtime.dshHome),
        providers: slidesProviders(runtime.dshHome),
      });
      return;
    }
    const questionParams = match(pathname, "/slides/sessions/:sessionId/questions/:questionId");
    if (req.method === "POST" && questionParams) {
      if (!runtime.questions || !runtime.store.bindingFor(questionParams.sessionId!)) {
        sendJson(res, 404, { error: "Unknown slide session" });
        return;
      }
      const body = await readJson(req);
      try {
        runtime.questions.settle(questionParams.sessionId!, questionParams.questionId!, body);
        sendJson(res, 200, { ok: true });
      } catch (error) {
        sendJson(res, 409, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    const stateParams = match(pathname, "/slides/state/:sessionId");
    if (req.method === "GET" && stateParams) {
      const sessionId = stateParams.sessionId!;
      const binding = runtime.store.bindingFor(sessionId);
      // A dead turn outlives its agent only on disk: when nothing is busy, a
      // trace turn still open means the process that owned it is gone. Mark it
      // interrupted before projecting so the reader sees paused, not thinking.
      const boundRoot = binding ? runtime.store.resolveRoot(binding) : undefined;
      const liveBusy = runtime.agentBusy(sessionId) || Boolean(boundRoot && hasActiveLiveTurn(boundRoot, sessionId));
      if (boundRoot && !liveBusy) {
        try {
          markInterruptedTurn(boundRoot);
        } catch {
          /* best-effort: observation must never fail on a trace write */
        }
      }
      const snap = runtime.store.inspect(sessionId);
      let inspection = undefined;
      if (binding) {
        runtime.presentation.hydrate(boundRoot!);
        inspection = await attachedAwareInspection(
          runtime,
          binding,
          snap,
          await runtime.presentation.inspect(sessionId),
        );
      }
      const root = boundRoot;
      const wait = root ? readRateLimitWait(root) : undefined;
      const fault = root ? readAgentError(root) : undefined;
      const attempt = root ? readAttempt(root) : undefined;
      const execution = root && binding ? currentExecution(runtime, binding, snap.phase.kind) : undefined;
      sendJson(res, 200, {
        ...snap,
        questions: binding ? (runtime.questions?.list(sessionId) ?? []) : [],
        agentStatus: liveBusy ? "busy" : "idle",
        kernel: "dsh",
        hostDirected: false,
        inspection,
        execution,
        attemptId: attempt?.attemptId ?? null,
      });
      return;
    }
    const rasterParams = match(pathname, "/slides/raster/:sessionId/:pageId");
    if (req.method === "GET" && rasterParams) {
      const binding = runtime.store.bindingFor(rasterParams.sessionId!);
      if (!binding) {
        sendJson(res, 404, { error: "unknown session" });
        return;
      }
      const root = runtime.store.resolveRoot(binding);
      const dir = path.join(root, "_agent", "rasters");
      if (!fs.existsSync(dir)) {
        sendJson(res, 404, { error: "no raster" });
        return;
      }
      const want = rasterParams.pageId!;
      const files = fs.readdirSync(dir).filter((name) => name.endsWith(".png"));
      const file = pickRequestedRasterFile(files, want);
      if (!file) {
        sendJson(res, 404, { error: "no raster" });
        return;
      }
      const bytes = fs.readFileSync(path.join(dir, file));
      res.writeHead(200, { "content-type": "image/png", "content-length": bytes.length });
      res.end(bytes);
      return;
    }
    if (req.method === "POST" && pathname === "/slides/assistant-intent") {
      const body = await readJson(req);
      const text = String(body.text || "").trim();
      const sessionId = String(body.sessionId || "");
      if (sessionId && sessionForbidden(runtime, sessionId, principal)) {
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      const binding = runtime.store.bindingFor(sessionId);
      if (!text || text.length > 20_000) {
        sendJson(res, 400, { error: "需要有效文稿会话与消息内容" });
        return;
      }
      if (!runtime.resolveAssistantIntent) {
        sendJson(res, 503, { error: "助手正在更新，请稍后重试；输入内容已保留。" });
        return;
      }
      // Hub submissions have no session yet: classify discuss-vs-generate as
      // its own visible request so the create call after it returns at once.
      if (body.hub === true) {
        const plan = await runtime.resolveAssistantIntent({
          text,
          pageCount: 0,
          currentPage: 1,
          selectedCount: 0,
          history: [],
          modelSelection: parseModelSelection(body.modelSelection),
        });
        sendJson(res, 200, { ok: true, ...plan });
        return;
      }
      if (!binding) {
        sendJson(res, 400, { error: "需要有效文稿会话与消息内容" });
        return;
      }
      if (runtime.agentBusy(sessionId)) {
        sendJson(res, 409, { error: "助手仍在处理上一条消息，输入内容已保留。" });
        return;
      }
      const pageCount = runtime.store.inspect(sessionId).project.pageCount;
      const currentPage = Number(body.currentPage) || 1;
      const selectedCount = Number(body.selectedCount) || 0;
      if (
        !Number.isSafeInteger(currentPage) ||
        currentPage < 1 ||
        currentPage > Math.max(1, pageCount) ||
        !Number.isSafeInteger(selectedCount) ||
        selectedCount < 0 ||
        selectedCount > 1000
      ) {
        sendJson(res, 400, { error: "页面上下文已失效，请重新载入后再试。" });
        return;
      }
      const projectRoot = runtime.store.resolveRoot(binding);
      // The intent model resolves semantic anchors ("封面后", "目录页前")
      // against this ordered inventory — server-side, never client-claimed.
      let pages: AssistantIntentInput["pages"];
      try {
        const project = loadProject(projectRoot);
        pages = project.pages.map((loaded, index) => {
          const id = path.basename(loaded.path).replace(/\.page$/i, "");
          const title =
            loaded.page.elements
              .map((element) =>
                element.elementType === "text"
                  ? String((element.content as { text?: unknown } | undefined)?.text ?? "").trim()
                  : "",
              )
              .find((text) => text.length > 0) ?? "";
          return { id, title: title.slice(0, 60) || id, position: index + 1 };
        });
      } catch {
        pages = undefined;
      }
      const plan = await runtime.resolveAssistantIntent({
        text,
        sessionId,
        pageCount,
        currentPage,
        selectedCount,
        pages,
        modelSelection: parseModelSelection(body.modelSelection),
        history: assistantIntentHistory(projectRoot),
      });
      sendJson(res, 200, { ok: true, ...plan });
      return;
    }
    if (req.method === "POST" && pathname === "/slides/sessions/attach") {
      await handleSessionAttach({ runtime, req, res, principal });
      return;
    }
    if (req.method === "POST" && pathname === "/slides/sessions") {
      const body = await readJson(req);
      const brief = String(body.brief ?? body.text ?? "").trim();
      if (!brief) {
        sendJson(res, 400, { error: "brief required" });
        return;
      }
      const designSystemId = String(body.designSystemId ?? body.design ?? "").trim();
      try {
        assertHubProduceGatesReady(runtime.workspaceRoot);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const code = error instanceof StaleProduceGatesError ? error.code : "stale_produce_gates";
        sendJson(res, 503, { error: detail, code, kernel: "dsh", generateReady: false });
        return;
      }
      const provider = String(body.provider ?? "").trim();
      const model = String(body.model ?? "").trim();
      if (provider && isForbiddenGenerateRoute(provider, model)) {
        sendJson(res, 400, { error: "Antigravity generate is rejected" });
        return;
      }
      const reasoningEffort = String(body.reasoningEffort ?? "").trim();
      let format;
      let attachments;
      try {
        format = generationFormat(body.kind, body.layout);
        attachments = await selectedAttachments(runtime, attachmentIdsFromBody(body.attachments));
      } catch (error) {
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : String(error),
          code: "invalid_generation_input",
        });
        return;
      }
      let discuss = body.conversationMode === "discuss";
      if (body.conversationMode === "auto") {
        if (!runtime.resolveAssistantIntent) {
          sendJson(res, 503, { error: "助手正在更新，请稍后重试；输入内容已保留。" });
          return;
        }
        const plan = await runtime.resolveAssistantIntent({
          text: brief,
          pageCount: 0,
          currentPage: 1,
          selectedCount: 0,
          history: [],
          modelSelection:
            provider && model ? { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) } : undefined,
        });
        discuss = plan.intent === "discuss";
      }
      try {
        const created = await runtime.createAgent({
          brief,
          kind: format.kind,
          layout: format.layout,
          attachments,
          conversationMode: discuss ? "discuss" : undefined,
          designSystemId: designSystemId && designSystemId !== "freestyle" ? designSystemId : undefined,
          provider: provider || undefined,
          model: model || undefined,
          reasoningEffort: reasoningEffort || undefined,
        });
        sendJson(res, 200, { ...created, kernel: "dsh", hostDirected: false });
      } catch (error) {
        if (!(error instanceof MaterialVerificationError)) throw error;
        sendJson(res, 400, { error: error.message, code: "invalid_generation_input" });
      }
      return;
    }
    const modelParams = match(pathname, "/slides/sessions/:sessionId/model");
    if (req.method === "POST" && modelParams) {
      const sessionId = modelParams.sessionId!;
      const body = await readJson(req);
      const model = String(body.model ?? "").trim();
      const provider = String(body.provider ?? "").trim();
      if (!model) {
        sendJson(res, 400, { error: "model required" });
        return;
      }
      if (isForbiddenGenerateRoute(provider || "minimax-cn", model)) {
        sendJson(res, 400, { error: "Antigravity generate is rejected" });
        return;
      }
      let expectedAttemptId: string | undefined;
      try {
        expectedAttemptId = parseExpectedAttemptId(body.expectedAttemptId);
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      try {
        await withSessionTransition(sessionId, async () => {
          if (runtime.agentBusy(sessionId)) {
            throw new SessionTransitionConflict(
              "session_busy",
              "session is busy; wait or stop before switching models",
            );
          }
          const binding = runtime.store.bindingFor(sessionId);
          if (!binding) throw new Error("unknown session");
          const root = runtime.store.resolveRoot(binding);
          assertExpectedAttempt(root, expectedAttemptId);
          await runtime.switchModel(
            sessionId,
            model,
            provider || undefined,
            String(body.reasoningEffort ?? "").trim() || undefined,
          );
          runtime.cancelRateLimitWait(sessionId);
          clearRateLimitWait(root);
        });
      } catch (error) {
        if (error instanceof SessionTransitionConflict) {
          sendJson(res, 409, { error: error.message, code: error.code, kernel: "dsh" });
          return;
        }
        const detail = error instanceof Error ? error.message : String(error);
        sendJson(res, detail.includes("unknown") ? 404 : 400, { error: detail });
        return;
      }
      sendJson(res, 200, { ok: true, sessionId, model, provider: provider || undefined });
      return;
    }
    const liveParams = match(pathname, "/slides/sessions/:sessionId/events");
    if (req.method === "GET" && liveParams) {
      const sessionId = liveParams.sessionId!;
      if (!runtime.store.bindingFor(sessionId) && !runtime.getAgent(sessionId)) {
        sendJson(res, 404, { error: "unknown session", kernel: "dsh" });
        return;
      }
      attachSessionLive(sessionId, req, res);
      return;
    }
    const stopParams = match(pathname, "/slides/sessions/:sessionId/stop");
    if (req.method === "POST" && stopParams) {
      const sessionId = stopParams.sessionId!;
      await runtime.operatorStop(sessionId);
      sendJson(res, 200, {
        ok: true,
        sessionId,
        stopped: true,
        kernel: "dsh",
        hostDirected: false,
      });
      return;
    }
    const turnParams = match(pathname, "/slides/sessions/:sessionId/turn");
    if (req.method === "POST" && turnParams) {
      const sessionId = turnParams.sessionId!;
      try {
        assertHubProduceGatesReady(runtime.workspaceRoot);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const code = error instanceof StaleProduceGatesError ? error.code : "stale_produce_gates";
        sendJson(res, 503, { error: detail, code, kernel: "dsh", generateReady: false });
        return;
      }
      const body = await readJson(req);
      const text = String(body.text ?? body.brief ?? "").trim();
      if (!text) {
        sendJson(res, 400, { error: "text required" });
        return;
      }
      let attachments: readonly EditorAttachment[];
      try {
        attachments = await selectedAttachments(runtime, attachmentIdsFromBody(body.attachments));
      } catch (error) {
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : String(error),
          code: "invalid_attachment",
          kernel: "dsh",
        });
        return;
      }
      let modelSelection;
      let expectedAttemptId: string | undefined;
      try {
        modelSelection = parseModelSelection(body.modelSelection);
        expectedAttemptId = parseExpectedAttemptId(body.expectedAttemptId);
      } catch (error) {
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : String(error),
          code: "invalid_generation_input",
        });
        return;
      }
      if (modelSelection && isForbiddenGenerateRoute(modelSelection.provider, modelSelection.model)) {
        sendJson(res, 400, { error: "Antigravity generate is rejected" });
        return;
      }
      const binding = runtime.store.bindingFor(sessionId);
      const editorEdit = body.editorEdit;
      const discuss = body.conversationMode === "discuss";
      if (discuss && (editorEdit !== undefined || body.resumeGeneration === true || body.steer === true)) {
        sendJson(res, 400, {
          error: "Discussion cannot authorize edits or steer generation",
          code: "invalid_conversation_mode",
        });
        return;
      }
      if (body.resumeGeneration === true && editorEdit !== undefined) {
        sendJson(res, 400, {
          error: "Generation recovery cannot also be an editor edit",
          code: "invalid_generation_resume",
        });
        return;
      }
      let editorEditAuthorized = false;
      let editorReviewScopes: readonly EditorReviewScope[] | undefined;
      if (editorEdit !== undefined) {
        if (!binding || !editorEdit || typeof editorEdit !== "object" || Array.isArray(editorEdit)) {
          sendJson(res, 400, { error: "editorEdit requires a bound session and an object payload" });
          return;
        }
        const edit = editorEdit as Record<string, unknown>;
        try {
          editorReviewScopes = editorReviewScopesFromEdit(edit);
        } catch (error) {
          sendJson(res, 400, {
            error: error instanceof Error ? error.message : String(error),
            code: "invalid_review_scope",
            kernel: "dsh",
          });
          return;
        }
        try {
          const rawPages = Array.isArray(edit.pages) ? edit.pages : [edit];
          authorizePageEdits(
            runtime.store.resolveRoot(binding),
            rawPages.map((rawPage) => {
              const page =
                rawPage && typeof rawPage === "object" && !Array.isArray(rawPage)
                  ? (rawPage as Record<string, unknown>)
                  : {};
              return {
                authorizationId: String(edit.authorizationId ?? page.authorizationId ?? ""),
                pageId: String(page.pageId ?? ""),
                revision: Number(page.revision),
                pageSha256: String(page.pageSha256 ?? ""),
              };
            }),
          );
          editorEditAuthorized = true;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          sendJson(res, 409, { error: detail, code: "stale_editor_edit", kernel: "dsh" });
          return;
        }
      }
      let userMessage: ConversationMessage | undefined;
      const instruction = discuss
        ? discussionInstruction(text, discussionContext(binding ? runtime.store.resolveRoot(binding) : undefined, body))
        : body.conversationMode === "generate"
          ? generationInstruction(text)
          : text;
      const dataRoot = runtime.dataRoot ?? runtime.workspaceRoot;
      const userText = String(body.userText || text);
      function turnText(root: string | undefined, delivered: readonly EditorAttachment[]): string {
        return turnTextWithReviewScope(
          projectTurnTextWithAttachments(instruction, delivered, root),
          editorReviewScopes,
        );
      }
      try {
        await withSessionTransition(sessionId, async () => {
          const bound = runtime.store.bindingFor(sessionId);
          const root = bound ? runtime.store.resolveRoot(bound) : undefined;
          if (root) assertExpectedAttempt(root, expectedAttemptId);
          if (body.resumeGeneration === true) {
            const current = bound ? runtime.store.inspect(sessionId) : undefined;
            const resumable =
              current &&
              (["paused", "failed"].includes(current.phase.kind) ||
                (bound && currentExecution(runtime, bound, current.phase.kind).recovery.kind === "continue"));
            if (runtime.agentBusy(sessionId) || !resumable) {
              throw new SessionTransitionConflict(
                "generation_resume_conflict",
                "当前任务尚未空闲或已完成，请刷新后查看最新状态",
              );
            }
          } else if (runtime.agentBusy(sessionId)) {
            if (body.steer !== true || modelSelection || editorEdit !== undefined) {
              throw new SessionTransitionConflict("session_busy", "session is busy; wait or stop before continuing");
            }
            const live = runtime.getAgent(sessionId);
            if (!live) throw new Error("unknown session");
            if (root && discussionOnly(root)) {
              throw new SessionTransitionConflict(
                "invalid_conversation_mode",
                "讨论回合不能被纠偏；等它结束后再发送新的消息",
              );
            }
            const delivered = materializeTurnAttachments(root, dataRoot, attachments);
            const message = userTurnMessage(turnText(root, delivered));
            if (root) recordConversationMessage(root, userText, readConversation(root).mode);
            recordAcceptedTurnAttachments(root, delivered);
            live.steer(message);
            return;
          }
          if (modelSelection) {
            await runtime.switchModel(
              sessionId,
              modelSelection.model,
              modelSelection.provider,
              modelSelection.reasoningEffort,
            );
          }
          let agent = runtime.getAgent(sessionId);
          if (!agent) {
            await runtime.resumeAgent(sessionId);
            agent = runtime.getAgent(sessionId);
          }
          if (!agent) throw new Error("unknown session");
          const delivered = materializeTurnAttachments(root, dataRoot, attachments);
          const message = userTurnMessage(turnText(root, delivered));
          if (root) {
            if (!discuss) beginAttempt(root, readAgentError(root));
            const authorizationId = editorEditAuthorized
              ? String((editorEdit as Record<string, unknown>).authorizationId || "")
              : "";
            const reviewSubmissionId = editorReviewScopes?.length
              ? pendingCommentSubmissionId(root, authorizationId)
              : undefined;
            userMessage = recordConversationMessage(
              root,
              userText,
              discuss ? "discuss" : editorEditAuthorized ? "edit" : "generate",
              reviewSubmissionId,
              typeof body.clientRequestId === "string" ? body.clientRequestId : undefined,
            );
            clearRateLimitWait(root);
            recordAcceptedTurnAttachments(root, delivered);
          }
          // Only cancel automatic 429 recovery once validation, model switch, and session open succeed.
          runtime.cancelRateLimitWait(sessionId);
          runtime.markBusy(sessionId);
          agent.followup(
            message,
            resolveEditorEditFollowupOptions(root, editorEditAuthorized, editorEdit, editorReviewScopes),
          );
        });
      } catch (error) {
        if (error instanceof MaterialVerificationError) {
          sendJson(res, 400, { error: error.message, code: "invalid_attachment", kernel: "dsh" });
          return;
        }
        if (error instanceof SessionTransitionConflict) {
          sendJson(res, 409, { error: error.message, code: error.code, kernel: "dsh" });
          return;
        }
        const detail = error instanceof Error ? error.message : String(error);
        sendJson(res, detail.includes("unknown session") ? 404 : 500, { error: detail, kernel: "dsh" });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        sessionId,
        agentStatus: "busy",
        editorEditAuthorized,
        reviewScopeAccepted: Boolean(editorReviewScopes?.length),
        userMessage,
        attachments: attachments.map((attachment) => ({ id: attachment.id, name: attachment.name })),
        kernel: "dsh",
        hostDirected: false,
      });
      return;
    }
    sendJson(res, 404, { error: "not found" });
  })().catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    if (!res.headersSent) sendJson(res, 500, { error: detail });
    else res.end();
  });
}
