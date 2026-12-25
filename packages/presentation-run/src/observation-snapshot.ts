import fs from "node:fs";
import path from "node:path";
import { withProjectWriteLock, type PptdProject } from "@open-slidestudio/pptd-v2";
import { inspectProjectCapabilities } from "./capabilities.js";
import { resolveProjectPageIdentities, type ProjectIdentityResolution } from "./domain/page-identity.js";
import { loadProjectSnapshot, type LoadedProjectSnapshot } from "./domain/project-snapshot.js";
import { inspectRunLedger, readRunLedger, type RunLedgerInspection, type RunLedgerV1 } from "./domain/run-ledger.js";
import type { CapabilitySnapshot } from "./types.js";

export type ProjectObservationSnapshot = Readonly<{
  root: string;
  projectSnapshot: LoadedProjectSnapshot;
  project: PptdProject | undefined;
  ledger: RunLedgerV1 | undefined;
  identity: ProjectIdentityResolution;
  capability: CapabilitySnapshot;
  inspection: RunLedgerInspection;
}>;

export type ObserveProjectSnapshotOptions = Readonly<{
  contextEpochId?: string;
  env?: NodeJS.ProcessEnv;
  capability?: CapabilitySnapshot;
}>;

function identityFromSnapshot(root: string, snapshot: LoadedProjectSnapshot): ProjectIdentityResolution {
  if (snapshot.kind === "loaded") return resolveProjectPageIdentities(snapshot.project);
  if (snapshot.kind === "unreadable") {
    return {
      kind: "unreadable",
      detail: snapshot.error instanceof Error ? snapshot.error.message : String(snapshot.error),
    };
  }
  const abs = path.resolve(root);
  const isDir = fs.existsSync(abs) && fs.statSync(abs).isDirectory();
  return {
    kind: "unreadable",
    detail: isDir ? `no .pptd under ${abs}` : `manifest must be a .pptd file: ${abs}`,
  };
}

/**
 * Loads the project, reads `run-ledger.v1.json`, resolves page identities, and
 * runs `inspectRunLedger` once under `withProjectWriteLock` when `root` exists.
 * Missing roots are never created as a side effect of observation.
 */
export function observeProjectSnapshot(
  root: string,
  options: ObserveProjectSnapshotOptions = {},
): ProjectObservationSnapshot {
  const env = options.env ?? process.env;
  const observe = (): ProjectObservationSnapshot => {
    const projectSnapshot = loadProjectSnapshot(root);
    const project = projectSnapshot.kind === "loaded" ? projectSnapshot.project : undefined;
    const ledger = readRunLedger(root);
    const capability = options.capability ?? inspectProjectCapabilities(root, env);
    const identity = identityFromSnapshot(root, projectSnapshot);
    const inspection = inspectRunLedger(root, options.contextEpochId, env, ledger, {
      projectSnapshot,
      capability,
    });
    return {
      root,
      projectSnapshot,
      project,
      ledger,
      identity,
      capability,
      inspection,
    };
  };
  return fs.existsSync(root) && fs.statSync(root).isDirectory() ? withProjectWriteLock(root, observe) : observe();
}
