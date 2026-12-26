import fs from "node:fs";
import path from "node:path";
import {
  composedPageLeftoverIssues,
  persistPageKey,
  writePageSchemaError,
  writePageSchemaIssues,
} from "./layout-qa.js";
import { packColorSourceIds, runtimeDesignSystemId } from "./pack-color-context.js";
import { resolveProjectSnapshot, type ProjectOrSnapshot } from "./project-snapshot.js";
import type { SkillPageInput } from "./skill-pages.js";
import { packColorWriteContext } from "./theme-pack.js";
import type { RunLedgerV1 } from "./run-ledger.js";

export function leftoverComposeBlockers(root: string, projectOrSnapshot?: ProjectOrSnapshot): string[] {
  const snapshot = resolveProjectSnapshot(root, projectOrSnapshot);
  if (snapshot.kind === "missing") return [];
  if (snapshot.kind === "unreadable") {
    return [`project unreadable: ${snapshot.error instanceof Error ? snapshot.error.message : String(snapshot.error)}`];
  }
  try {
    const seen = new Set<string>();
    const blockers: string[] = [];
    for (const issue of composedPageLeftoverIssues(snapshot.project.pages)) {
      if (seen.has(issue.message)) continue;
      seen.add(issue.message);
      blockers.push(issue.message);
    }
    return blockers;
  } catch (error) {
    return [`project unreadable: ${error instanceof Error ? error.message : String(error)}`];
  }
}

export function yamlStructureBlockers(root: string, projectOrSnapshot?: ProjectOrSnapshot): string[] {
  const blockers: string[] = [];
  const snapshot = resolveProjectSnapshot(root, projectOrSnapshot);
  if (snapshot.kind === "missing") return blockers;
  if (snapshot.kind === "unreadable") {
    blockers.push(
      `project unreadable: ${snapshot.error instanceof Error ? snapshot.error.message : String(snapshot.error)}`,
    );
    return blockers;
  }
  try {
    const project = snapshot.project;
    const last = project.pages.at(-1);
    const lastBasename = last ? path.basename(last.path, ".page") : undefined;
    const diskPageCount = project.pages.length;
    const packCtx = packColorWriteContext(packColorSourceIds(root, runtimeDesignSystemId(root)), root);
    for (const loaded of project.pages) {
      const page: SkillPageInput = {
        id: persistPageKey(loaded.path),
        pageType: loaded.page.pageType,
        elements: loaded.page.elements,
        background: loaded.page.background,
      };
      const ctx = {
        lastDiskBasename: lastBasename,
        diskPageCount,
        theme: project.presentation.theme,
        ...packCtx,
      };
      const err = writePageSchemaError(writePageSchemaIssues(page, ctx), page, ctx);
      if (err) blockers.push(`${page.id}: ${err.error}: ${err.detail}`);
    }
  } catch (error) {
    blockers.push(`project unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  return blockers;
}

function legacyExecutionPolicy(root: string): NonNullable<RunLedgerV1["sourcePack"]["executionPolicy"]> {
  const runtimePath = path.join(root, "_agent", "runtime.json");
  if (fs.existsSync(runtimePath)) {
    try {
      const runtime = JSON.parse(fs.readFileSync(runtimePath, "utf8")) as Record<string, unknown>;
      const strict = runtime.strictExecution === true;
      return {
        currentRenderedLayoutRequired:
          strict && typeof runtime.editorBaseUrl === "string" && runtime.editorBaseUrl.trim().length > 0,
        structuralReviewRequired: strict,
      };
    } catch {
      return { currentRenderedLayoutRequired: true, structuralReviewRequired: true };
    }
  }
  const bindingPath = path.join(root, "_agent", "presentation-run.v1.json");
  if (!fs.existsSync(bindingPath)) {
    return { currentRenderedLayoutRequired: false, structuralReviewRequired: false };
  }
  try {
    const binding = JSON.parse(fs.readFileSync(bindingPath, "utf8")) as Record<string, unknown>;
    const boundToEditor = typeof binding.editorBaseUrl === "string" && binding.editorBaseUrl.trim().length > 0;
    return {
      currentRenderedLayoutRequired: boundToEditor,
      structuralReviewRequired: true,
    };
  } catch {
    return { currentRenderedLayoutRequired: true, structuralReviewRequired: true };
  }
}

export function executionPolicyFor(
  root: string,
  ledger: RunLedgerV1,
): NonNullable<RunLedgerV1["sourcePack"]["executionPolicy"]> {
  return ledger.sourcePack.executionPolicy ?? legacyExecutionPolicy(root);
}
