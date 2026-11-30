// Timeout-bounded fetch helpers shared by client-resilience.js.
import { t } from "./i18n.js";

/** @typedef {{ setTimeout: (fn: () => void, ms: number) => unknown, clearTimeout: (id: any) => void }} TimersLike */

export const GENERATION_POLL_TIMEOUT_MS = 10_000;

/** @param {string} message */
function timeoutError(message) {
  const error = new Error(message);
  error.name = "TimeoutError";
  return error;
}

/** @returns {Error} */
function abortError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

/**
 * Race a promise (such as `response.json()`) against an `AbortSignal` so
 * stalled response bodies and mock promises reject immediately on timeout or
 * cancellation instead of hanging forever.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<T>}
 */
function awaitWithAbort(promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason ?? abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Shared AbortController + timeout handle for `fetchWithTimeout` and
 * `fetchJsonWithTimeout` (honours an optional caller `outer` signal).
 * @param {number} timeoutMs @param {AbortSignal | null | undefined} outer @param {TimersLike} timers
 */
function startRequestDeadline(timeoutMs, outer, timers) {
  const controller = new AbortController();
  const message = () => t("请求超时（{seconds} 秒）", { seconds: timeoutMs / 1000 });
  let timedOut = false;
  const onOuterAbort = () => controller.abort(outer?.reason);
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener("abort", onOuterAbort, { once: true });
  const timer = timers.setTimeout(() => {
    timedOut = true;
    controller.abort(timeoutError(message()));
  }, timeoutMs);
  return {
    signal: controller.signal,
    rethrow: (/** @type {unknown} */ error) => {
      throw timedOut ? timeoutError(message()) : error;
    },
    cleanup: () => {
      timers.clearTimeout(timer);
      outer?.removeEventListener("abort", onOuterAbort);
    },
  };
}

/**
 * Release the body of a response the caller will not read. A chunked 502 from
 * a proxy with no upstream otherwise keeps the connection open, which blocks
 * network-idle waits (headless page capture) and leaks a socket.
 * @param {Pick<Response, "body" | "bodyUsed"> | null | undefined} response
 */
export async function discardUnreadBody(response) {
  if (!response || response.bodyUsed || !response.body) return;
  try {
    await response.body.cancel();
  } catch {
    // Already closed or errored: nothing left to release.
  }
}

/**
 * `fetch` + JSON body read under one shared deadline. Both response headers and
 * body decoding must complete before `timeoutMs`, otherwise the request is
 * aborted and rejects with `TimeoutError`. A caller `init.signal` can cancel
 * the request earlier (for example when manual Reconnect supersedes a hung
 * poll).
 * @param {string | URL} input
 * @param {RequestInit} [init]
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch, timers?: TimersLike, readErrorJson?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, status: number, statusText: string, data: any }>}
 */
export async function fetchJsonWithTimeout(input, init = {}, options = {}) {
  const { timeoutMs = GENERATION_POLL_TIMEOUT_MS, fetchImpl = globalThis.fetch, readErrorJson = false } = options;
  const deadline = startRequestDeadline(
    timeoutMs,
    init.signal,
    /** @type {TimersLike} */ (options.timers ?? globalThis),
  );
  try {
    const response = await awaitWithAbort(fetchImpl(input, { ...init, signal: deadline.signal }), deadline.signal);
    if (!response.ok) {
      let data = null;
      if (readErrorJson && (response.headers?.get?.("content-type") || "").includes("application/json")) {
        // A malformed error body reads as no data, but a deadline or caller abort still rejects:
        // a hung 503 body must time out instead of passing for a settled `{ ok: false }`.
        data = await awaitWithAbort(response.json(), deadline.signal).catch((error) => {
          if (deadline.signal.aborted) throw error;
          return null;
        });
      } else {
        await discardUnreadBody(response);
      }
      return { ok: false, status: response.status, statusText: response.statusText || "", data };
    }
    const data = await awaitWithAbort(response.json(), deadline.signal);
    return { ok: true, status: response.status, statusText: response.statusText || "", data };
  } catch (error) {
    deadline.rethrow(error);
    throw error;
  } finally {
    deadline.cleanup();
  }
}

/**
 * `fetch` with a deadline. The request is aborted through an AbortController
 * after `timeoutMs`; a caller signal still aborts it earlier. A timeout rejects
 * with an Error named "TimeoutError" (transient per transientAiReviewStateError).
 * @param {string | URL} input
 * @param {RequestInit} [init]
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch, timers?: TimersLike }} [options]
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(input, init = {}, options = {}) {
  const { timeoutMs = 15_000, fetchImpl = globalThis.fetch } = options;
  const deadline = startRequestDeadline(
    timeoutMs,
    init.signal,
    /** @type {TimersLike} */ (options.timers ?? globalThis),
  );
  try {
    return await fetchImpl(input, { ...init, signal: deadline.signal });
  } catch (error) {
    deadline.rethrow(error);
    throw error;
  } finally {
    deadline.cleanup();
  }
}

/**
 * GET a JSON document; a non-OK status cancels the unread body and yields
 * `null` instead of throwing, so optional data (for example `/slides/catalog`
 * when no kernel listens) degrades to "not loaded yet".
 * @param {string | URL} input
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch, timers?: TimersLike }} [options]
 * @returns {Promise<{ ok: true, status: number, data: unknown } | { ok: false, status: number, data: null }>}
 */
export async function fetchJsonOrDiscard(input, options = {}) {
  /** @type {Response} */
  let response;
  try {
    response = await fetchWithTimeout(input, {}, options);
  } catch {
    return { ok: false, status: 0, data: null };
  }
  if (!response.ok) {
    await discardUnreadBody(response);
    return { ok: false, status: response.status, data: null };
  }
  try {
    return { ok: true, status: response.status, data: await response.json() };
  } catch {
    return { ok: false, status: response.status, data: null };
  }
}
