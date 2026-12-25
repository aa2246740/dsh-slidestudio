import fs from "node:fs";
import { withProjectWriteLock } from "@open-slidestudio/pptd-v2";
import { projectExecution, type ProjectExecutionInput } from "./execution.js";
import { readRunLedger, inspectRunLedger } from "./domain/run-ledger.js";
import { resolveProjectPageIdentities } from "./domain/page-identity.js";
import { loadProjectSnapshot } from "./domain/project-snapshot.js";
import type { ProjectObservationSnapshot } from "./observation-snapshot.js";

export type ProjectExecutionObservationInput = Omit<ProjectExecutionInput, "identity" | "inspection"> & {
  readonly root: string;
  readonly contextEpochId?: string;
  readonly observation?: ProjectObservationSnapshot;
};

/** IO boundary. Delivery is never inferred from an arbitrary existing export report. */
export function inspectProjectExecution(input: ProjectExecutionObservationInput) {
  if (input.observation) {
    const ledger = input.ledger ?? input.observation.ledger;
    return projectExecution({
      ...input,
      ledger,
      identity: input.observation.identity,
      inspection: input.observation.inspection,
    });
  }
  const observe = () => {
    const ledger = input.ledger ?? readRunLedger(input.root);
    const projectSnapshot = loadProjectSnapshot(input.root);
    return projectExecution({
      ...input,
      ledger,
      identity:
        projectSnapshot.kind === "loaded"
          ? resolveProjectPageIdentities(projectSnapshot.project)
          : resolveProjectPageIdentities(input.root),
      inspection: inspectRunLedger(input.root, input.contextEpochId, process.env, ledger, {
        projectSnapshot,
        capability: input.capability,
      }),
    });
  };
  // Missing roots must not be created as a side effect of observation.
  return fs.existsSync(input.root) && fs.statSync(input.root).isDirectory()
    ? withProjectWriteLock(input.root, observe)
    : observe();
}
