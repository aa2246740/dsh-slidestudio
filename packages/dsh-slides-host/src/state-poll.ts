import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { ProjectLockTimeout } from "@open-slidestudio/pptd-v2";
import {
  inspectProjectExecution,
  ObservationConflict,
  observeProjectSnapshot,
  type ProjectObservationSnapshot,
} from "@open-slidestudio/presentation-run";
import type { SlidesHostRuntime } from "./routes.js";
import type { SliceSessionBinding } from "./protocol.js";
import { isUnrecoverableFault, readAgentError, readRateLimitWait } from "./agent-fault.js";
import { readAttempt } from "./session-transition.js";
import { hasActiveLiveTurn, markInterruptedTurn } from "./interruption.js";
import { sendJson } from "./http-json.js";
import { sessionForbidden } from "./project-access.js";

function observeSession(runtime: SlidesHostRuntime, sessionId: string, root?: string) {
  const run = root ? runtime.presentation?.hydrate?.(root, { sessionId }) : undefined;
  const observation = run?.observation ?? (root ? observeProjectSnapshot(root, { timeoutMs: 0 }) : undefined);
  return { run, observation };
}

/** The read endpoint and recovery transition use the same live projection. */
function currentExecution(
  runtime: SlidesHostRuntime,
  binding: SliceSessionBinding,
  phase: string,
  observation: ProjectObservationSnapshot,
) {
  const root = runtime.store.resolveRoot(binding);
  const wait = readRateLimitWait(root);
  const fault = readAgentError(root);
  return inspectProjectExecution({
    root,
    agentBusy: runtime.agentBusy(binding.dshSessionId) || hasActiveLiveTurn(root, binding.dshSessionId),
    retryScheduled: Boolean(wait && wait.nextRetryAt > Date.now()),
    capability: observation.capability,
    verifiedDelivery: observation.verifiedDelivery,
    currentAttemptId: readAttempt(root)?.attemptId ?? null,
    observation,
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

export async function handleStatePoll(
  runtime: SlidesHostRuntime,
  sessionId: string,
  res: ServerResponse,
  principal: string,
) {
  for (let attempt = 0; ; attempt++) {
    if (attempt && sessionForbidden(runtime, sessionId, principal)) return sendJson(res, 403, { error: "forbidden" });
    try {
      return await sendStatePoll(runtime, sessionId, res);
    } catch (error) {
      if (error instanceof ObservationConflict) return sendJson(res, 409, { error: error.message });
      if (!(error instanceof ProjectLockTimeout)) throw error;
      if (attempt === 5) {
        res.setHeader("Retry-After", "1");
        return sendJson(res, 503, { error: "project is being written" });
      }
      await delay(10 * 2 ** attempt);
    }
  }
}

async function sendStatePoll(runtime: SlidesHostRuntime, sessionId: string, res: ServerResponse): Promise<void> {
  const binding = runtime.store.bindingFor(sessionId);
  // A dead turn outlives its agent only on disk: when nothing is busy, a
  // trace turn still open means the process that owned it is gone. Mark it
  // interrupted before projecting so the reader sees paused, not thinking.
  const boundRoot = binding ? runtime.store.resolveRoot(binding) : undefined;
  const { run, observation } = observeSession(runtime, sessionId, boundRoot);
  const liveBusy = runtime.agentBusy(sessionId) || Boolean(boundRoot && hasActiveLiveTurn(boundRoot, sessionId));
  if (boundRoot && !liveBusy) {
    try {
      markInterruptedTurn(boundRoot);
    } catch {
      /* best-effort: observation must never fail on a trace write */
    }
  }
  const snap = runtime.store.inspect(sessionId, observation);
  const inspection = run ? await runtime.presentation.inspect(sessionId, observation) : undefined;
  const attempt = boundRoot ? readAttempt(boundRoot) : undefined;
  const execution =
    observation && binding ? currentExecution(runtime, binding, snap.phase.kind, observation) : undefined;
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
}

export function canResumeGeneration(runtime: SlidesHostRuntime, binding: SliceSessionBinding): boolean {
  const root = runtime.store.resolveRoot(binding);
  try {
    const { observation } = observeSession(runtime, binding.dshSessionId, root);
    if (!observation) return false;
    const { phase } = runtime.store.inspect(binding.dshSessionId, observation);
    return (
      ["paused", "failed"].includes(phase.kind) ||
      currentExecution(runtime, binding, phase.kind, observation).recovery.kind === "continue"
    );
  } catch (error) {
    if (error instanceof ObservationConflict || error instanceof ProjectLockTimeout) return false;
    throw error;
  }
}
