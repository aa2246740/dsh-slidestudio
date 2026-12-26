import fs from "node:fs";
import { withProjectWriteLock } from "@open-slidestudio/pptd-v2";
import { projectExecution, type ProjectExecutionInput } from "./execution.js";
import { readRunLedger, inspectRunLedger } from "./domain/run-ledger.js";
import { resolveProjectPageIdentities } from "./domain/page-identity.js";
import { loadProjectSnapshot } from "./domain/project-snapshot.js";
import { ObservationConflict } from "./domain/project-snapshot.js";
import { assertObservation, type ProjectObservationSnapshot } from "./observation-snapshot.js";

export type ProjectExecutionObservationInput = Omit<ProjectExecutionInput, "identity" | "inspection"> & {
  readonly root: string;
  readonly contextEpochId?: string;
  readonly observation?: ProjectObservationSnapshot;
};

/** IO boundary. Delivery is never inferred from an arbitrary existing export report. */
export function inspectProjectExecution(input: ProjectExecutionObservationInput) {
  if (input.observation) {
    assertObservation(input.root, input.observation, input.contextEpochId);
    if (input.ledger && input.ledger !== input.observation.ledger)
      throw new ObservationConflict("incompatible observation ledger");
    const { ledger, capability } = input.observation;
    return projectExecution({
      ...input,
      ledger,
      capability,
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
      inspection: inspectRunLedger(input.root, input.contextEpochId, process.env, ledger ?? null, {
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
