import { loadProject, projectManifestName, type PptdProject } from "@open-slidestudio/pptd-v2";

export type LoadedProjectSnapshot =
  | { readonly kind: "missing" }
  | { readonly kind: "loaded"; readonly project: PptdProject }
  | { readonly kind: "unreadable"; readonly error: unknown };

export type ProjectOrSnapshot = PptdProject | LoadedProjectSnapshot;

export function isLoadedProjectSnapshot(value: ProjectOrSnapshot | undefined): value is LoadedProjectSnapshot {
  return Boolean(
    value &&
    typeof value === "object" &&
    "kind" in value &&
    (value.kind === "missing" || value.kind === "loaded" || value.kind === "unreadable"),
  );
}

/** Loads a project manifest and pages at most once, distinguishing missing vs unreadable decks. */
export function loadProjectSnapshot(root: string): LoadedProjectSnapshot {
  if (!projectManifestName(root)) return { kind: "missing" };
  try {
    return { kind: "loaded", project: loadProject(root) };
  } catch (error) {
    return { kind: "unreadable", error };
  }
}

export function resolveProjectSnapshot(root: string, projectOrSnapshot?: ProjectOrSnapshot): LoadedProjectSnapshot {
  if (!projectOrSnapshot) return loadProjectSnapshot(root);
  return isLoadedProjectSnapshot(projectOrSnapshot)
    ? projectOrSnapshot
    : { kind: "loaded", project: projectOrSnapshot };
}
