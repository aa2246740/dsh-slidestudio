/**
 * Releasing a batch review lock that a restarted editor process no longer holds in memory.
 *
 * The in-memory lease dies with the process, but `_agent/ai-review-lock.v1.json` stays on disk
 * until it expires. Its token is the secret only the tab that took the lock received, so a cancel
 * (or failure report) carrying exactly that token proves ownership: the comments are handed back
 * and the durable guard is removed. Acceptance (`applied`) is never recovered this way, because it
 * needs the verification baseline that only the live lease kept.
 */

/**
 * @typedef {{
 *   readReviewAiGuardFile: (root: string) => Record<string, any> | undefined,
 *   removeReviewAiGuard: (root: string) => void,
 *   findReviewThread: (root: string, pagePath: string, commentId: string) => Record<string, any> | undefined,
 *   upsertReviewThread: (native: any, root: string, pagePath: string, comment: object, options?: object) => unknown,
 *   readCommentSubmissions: (root: string) => Array<{id?: unknown, status?: unknown}>,
 *   finishCommentSubmission: (root: string, id: string, status: string, error?: string) => void,
 * }} RestartReleaseDependencies
 */

/**
 * @typedef {{
 *   root: string,
 *   token: unknown,
 *   outcome: string,
 *   failure?: string,
 *   memoryLock?: unknown,
 * }} RestartReleaseRequest
 */

/**
 * The durable batch guard this token owns, or undefined when it does not prove ownership.
 * @param {RestartReleaseRequest} request @param {RestartReleaseDependencies} dependencies
 */
function ownedDurableBatch(request, dependencies) {
  if (request.memoryLock || request.outcome === "applied") return undefined;
  if (typeof request.token !== "string" || !request.token) return undefined;
  const durable = dependencies.readReviewAiGuardFile(request.root);
  if (!durable || typeof durable.token !== "string" || durable.token !== request.token) return undefined;
  return Array.isArray(durable.items) && durable.items.length ? durable : undefined;
}

/**
 * Hand one still-running comment back. @returns {boolean} whether the comment was still running
 * @param {any} native @param {RestartReleaseRequest} request @param {any} item
 * @param {RestartReleaseDependencies} dependencies
 */
function releaseRunningComment(native, request, item, dependencies) {
  const pagePath = typeof item?.pagePath === "string" ? item.pagePath : "";
  const commentId = typeof item?.commentId === "string" ? item.commentId : "";
  if (!pagePath || !commentId) return false;
  const comment = dependencies.findReviewThread(request.root, pagePath, commentId);
  if (!comment || comment.aiStatus !== "running") return false;
  const failed = request.outcome === "failed";
  dependencies.upsertReviewThread(
    native,
    request.root,
    pagePath,
    {
      ...comment,
      revision: comment.revision,
      aiStatus: failed ? "failed" : "idle",
      aiAppliedAt: undefined,
      aiError: failed ? request.failure || "AI 修改失败，可重试" : undefined,
    },
    { scope: comment.scope },
  );
  return true;
}

/**
 * Must run inside the project write lock. Returns the 200 reply when the durable guard was released,
 * or undefined when the caller should keep answering `REVIEW_BATCH_LOCK_UNKNOWN`.
 * @param {any} native @param {RestartReleaseRequest} request @param {RestartReleaseDependencies} dependencies
 */
export function releaseRestartedReviewBatch(native, request, dependencies) {
  const durable = ownedDurableBatch(request, dependencies);
  if (!durable) return undefined;
  /** @type {Array<{pagePath: string, commentId: string}>} */
  const applied = [];
  for (const item of durable.items) {
    if (!releaseRunningComment(native, request, item, dependencies)) continue;
    applied.push({ pagePath: item.pagePath, commentId: item.commentId });
  }
  const status = request.outcome === "failed" ? "failed" : "cancelled";
  // The project holds one review lock at a time, so every receipt still "preparing" belongs to this batch;
  // a receipt that already settled keeps its recorded outcome.
  for (const entry of dependencies.readCommentSubmissions(request.root)) {
    const id = typeof entry?.id === "string" ? entry.id : "";
    if (!id || entry.status !== "preparing") continue;
    dependencies.finishCommentSubmission(request.root, id, status, request.failure);
  }
  dependencies.removeReviewAiGuard(request.root);
  return { ok: true, outcome: request.outcome, applied, released: true, recoveredFromRestart: true };
}
