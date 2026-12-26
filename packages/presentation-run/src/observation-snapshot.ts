import fs from "node:fs";
import path from "node:path";
import { ProjectLockTimeout, withProjectWriteLock, type PptdProject } from "@open-slidestudio/pptd-v2";
import { inspectProjectCapabilities } from "./capabilities.js";
import { resolveProjectPageIdentities, type ProjectIdentityResolution } from "./domain/page-identity.js";
import {
  assertObservationRoot,
  loadProjectSnapshot,
  ObservationConflict,
  type LoadedProjectSnapshot,
} from "./domain/project-snapshot.js";
import {
  ensureRunLedgerExecutionPolicy,
  inspectRunLedger,
  readRunLedger,
  type RunLedgerInspection,
  type RunLedgerV1,
} from "./domain/run-ledger.js";
import { readVerifiedDelivery } from "./export-deck.js";
import type { CapabilitySnapshot, ExecutionDelivery } from "./types.js";

export type ProjectObservationSnapshot = Readonly<{
  root: string;
  project: PptdProject | undefined;
  ledger: RunLedgerV1 | undefined;
  identity: ProjectIdentityResolution;
  capability: CapabilitySnapshot;
  inspection: RunLedgerInspection;
  verifiedDelivery: ExecutionDelivery | null;
}>;

export type ObserveProjectSnapshotOptions = Readonly<{
  contextEpochId?: string;
  env?: NodeJS.ProcessEnv;
  capability?: CapabilitySnapshot;
  executionPolicy?: RunLedgerV1["sourcePack"]["executionPolicy"];
  timeoutMs?: number;
}>;

export function assertObservation(root: string, observation: ProjectObservationSnapshot, contextEpochId?: string) {
  assertObservationRoot(root, observation);
  const { inspection } = observation;
  if (inspection.initialized && contextEpochId !== undefined && (inspection.contextEpochId ?? "") !== contextEpochId) {
    throw new ObservationConflict("observation belongs to another context epoch");
  }
}

function identityFromSnapshot(root: string, snapshot: LoadedProjectSnapshot): ProjectIdentityResolution {
  if (snapshot.kind === "loaded") return resolveProjectPageIdentities(snapshot.project);
  if (snapshot.kind === "unreadable") {
    return {
      kind: "unreadable",
      detail: snapshot.error instanceof Error ? snapshot.error.message : String(snapshot.error),
    };
  }
  const abs = path.resolve(root);
  const isDir = fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory();
  return {
    kind: "unreadable",
    detail: isDir ? `no .pptd under ${abs}` : `manifest must be a .pptd file: ${abs}`,
  };
}

export function observeProjectSnapshot(
  root: string,
  options: ObserveProjectSnapshotOptions = {},
): ProjectObservationSnapshot {
  const env = options.env ?? process.env;
  let entered = false;
  const observe = (): ProjectObservationSnapshot => {
    entered = true;
    const ledger = options.executionPolicy
      ? ensureRunLedgerExecutionPolicy(root, options.executionPolicy)
      : readRunLedger(root);
    const projectSnapshot = loadProjectSnapshot(root);
    const capability = options.capability ?? inspectProjectCapabilities(root, env);
    const inspection = inspectRunLedger(root, options.contextEpochId, env, ledger ?? null, {
      projectSnapshot,
      capability,
    });
    return {
      root,
      project: projectSnapshot.kind === "loaded" ? projectSnapshot.project : undefined,
      ledger,
      identity: identityFromSnapshot(root, projectSnapshot),
      capability,
      inspection,
      verifiedDelivery: readVerifiedDelivery(root, ledger ?? null),
    };
  };
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) return observe();
  try {
    return withProjectWriteLock(root, observe, { existingOnly: true, timeoutMs: options.timeoutMs });
  } catch (error) {
    // A read-only mount cannot create a lock. Never retry errors from inside the observation.
    if (entered || !["EACCES", "EROFS", "EPERM", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? ""))
      throw error;
    const lock = path.join(root, ".pptd-write.lock");
    if (fs.existsSync(lock)) throw new ProjectLockTimeout("project is being written");
    const result = observe();
    if (fs.existsSync(lock)) throw new ProjectLockTimeout("project is being written");
    return result;
  }
}
