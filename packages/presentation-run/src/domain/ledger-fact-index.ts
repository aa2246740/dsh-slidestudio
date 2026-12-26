import { persistPageKey } from "./page-identity.js";
import type { CanonicalPlanPage } from "./page-plan.js";
import { isReferenceReadFact } from "./reference-facts.js";
import type {
  DeckComposedFact,
  ImageEmittedFact,
  PageRevisionFact,
  RasterFact,
  RunLedgerV1,
  StructuralReviewFact,
  TodoFact,
  VisualReviewFact,
} from "./run-ledger.js";

export type LedgerFactIndex = Readonly<{
  latestContextEpochId: string;
  referenceReadEpochsByChunk: ReadonlyMap<string, ReadonlySet<string>>;
  latestTodo: TodoFact | undefined;
  latestRevisionByKey: ReadonlyMap<string, PageRevisionFact>;
  latestRasterByPageRevGate: ReadonlyMap<string, RasterFact>;
  latestRasterByPageRevSha: ReadonlyMap<string, RasterFact>;
  latestEmittedByPageRevRaster: ReadonlyMap<string, ImageEmittedFact>;
  effectiveReviewsByPage: ReadonlyMap<string, ReadonlyMap<string, VisualReviewFact>>;
  structuralReviews: readonly StructuralReviewFact[];
  composedFacts: readonly DeckComposedFact[];
  layoutRevisions: ReadonlySet<string>;
  hasSuccessfulWebSearch: boolean;
}>;

export function referenceChunkKey(sourceId: string, fileSha256: string, chunkIndex: number): string {
  return JSON.stringify([sourceId, fileSha256, chunkIndex]);
}

export function pageRevisionKey(revision: number, pageSha256: string): string {
  return JSON.stringify([revision, pageSha256]);
}

export function rasterGateKey(
  pageId: string,
  revision: number,
  pageSha256: string,
  layoutGateVersion: string | undefined,
): string {
  return JSON.stringify([pageId, revision, pageSha256, layoutGateVersion]);
}

export function rasterShaKey(pageId: string, revision: number, pageSha256: string, rasterSha256: string): string {
  return JSON.stringify([pageId, revision, pageSha256, rasterSha256]);
}

function indexTodoPlan(todo: TodoFact | undefined): ReadonlyMap<string, CanonicalPlanPage> | undefined {
  if (!Array.isArray(todo?.pagePlan)) return undefined;
  const map = new Map<string, CanonicalPlanPage>();
  for (const item of todo.pagePlan) {
    if (typeof item?.pageId !== "string") continue;
    const key = persistPageKey(item.pageId);
    if (!map.has(key)) map.set(key, item);
  }
  return map;
}

function exhibitContractKeyFromPlan(
  todo: TodoFact | undefined,
  planByPageId: ReadonlyMap<string, CanonicalPlanPage> | undefined,
  pageId: string,
): string {
  const item = planByPageId?.get(pageId);
  // Historical id-only plans cannot prove exhibit equality across replanning.
  if (!Array.isArray(item?.exhibits)) return `legacy:${todo?.todoSha256 ?? "unplanned"}`;
  return JSON.stringify([...new Set(item.exhibits.length ? item.exhibits : ["none"])].sort());
}

function invalidateChangedReviews(
  effectiveReviewsByPage: Map<string, Map<string, VisualReviewFact>>,
  previousTodo: TodoFact | undefined,
  previousPlan: ReadonlyMap<string, CanonicalPlanPage> | undefined,
  nextTodo: TodoFact,
  nextPlan: ReadonlyMap<string, CanonicalPlanPage> | undefined,
): void {
  for (const pageId of effectiveReviewsByPage.keys()) {
    if (
      exhibitContractKeyFromPlan(previousTodo, previousPlan, pageId) !==
      exhibitContractKeyFromPlan(nextTodo, nextPlan, pageId)
    ) {
      effectiveReviewsByPage.delete(pageId);
    }
  }
}

function recordVisualReviewInIndex(
  effectiveReviewsByPage: Map<string, Map<string, VisualReviewFact>>,
  fact: VisualReviewFact,
): void {
  let byRev = effectiveReviewsByPage.get(fact.pageId);
  if (!byRev) {
    byRev = new Map<string, VisualReviewFact>();
    effectiveReviewsByPage.set(fact.pageId, byRev);
  }
  byRev.set(pageRevisionKey(fact.revision, fact.pageSha256), fact);
}

function recordReferenceReadInIndex(
  referenceReadEpochsByChunk: Map<string, Set<string>>,
  sourceId: string,
  fileSha256: string,
  chunkIndex: number,
  contextEpochId: string,
): void {
  const key = referenceChunkKey(sourceId, fileSha256, chunkIndex);
  let epochs = referenceReadEpochsByChunk.get(key);
  if (!epochs) {
    epochs = new Set<string>();
    referenceReadEpochsByChunk.set(key, epochs);
  }
  epochs.add(contextEpochId);
}

/** Single forward pass over `ledger.facts` indexing all latest-fact lookups for inspection. */
export function indexLedgerFacts(ledger: RunLedgerV1): LedgerFactIndex {
  let latestContextEpochId = "";
  const referenceReadEpochsByChunk = new Map<string, Set<string>>();
  let latestTodo: TodoFact | undefined;
  let currentTodoPlan: ReadonlyMap<string, CanonicalPlanPage> | undefined;
  const latestRevisionByKey = new Map<string, PageRevisionFact>();
  const latestRasterByPageRevGate = new Map<string, RasterFact>();
  const latestRasterByPageRevSha = new Map<string, RasterFact>();
  const latestEmittedByPageRevRaster = new Map<string, ImageEmittedFact>();
  const effectiveReviewsByPage = new Map<string, Map<string, VisualReviewFact>>();
  const structuralReviews: StructuralReviewFact[] = [];
  const composedFacts: DeckComposedFact[] = [];
  const layoutRevisions = new Set<string>();
  let hasSuccessfulWebSearch = false;

  for (const fact of ledger.facts) {
    if ("contextEpochId" in fact && fact.contextEpochId) {
      latestContextEpochId = fact.contextEpochId;
    }
    if (isReferenceReadFact(fact)) {
      recordReferenceReadInIndex(
        referenceReadEpochsByChunk,
        fact.sourceId,
        fact.fileSha256,
        fact.chunkIndex,
        fact.contextEpochId,
      );
      continue;
    }
    switch (fact.type) {
      case "todo.committed": {
        const nextPlan = indexTodoPlan(fact);
        invalidateChangedReviews(effectiveReviewsByPage, latestTodo, currentTodoPlan, fact, nextPlan);
        latestTodo = fact;
        currentTodoPlan = nextPlan;
        break;
      }
      case "page.revision-committed":
        latestRevisionByKey.set(persistPageKey(fact.pageId), fact);
        break;
      case "page.raster-committed":
        latestRasterByPageRevGate.set(
          rasterGateKey(fact.pageId, fact.revision, fact.pageSha256, fact.layoutGateVersion),
          fact,
        );
        latestRasterByPageRevSha.set(
          rasterShaKey(fact.pageId, fact.revision, fact.pageSha256, fact.rasterSha256),
          fact,
        );
        break;
      case "page.image-content-emitted":
        latestEmittedByPageRevRaster.set(
          rasterShaKey(fact.pageId, fact.revision, fact.pageSha256, fact.rasterSha256),
          fact,
        );
        break;
      case "page.visual-review-recorded":
        recordVisualReviewInIndex(effectiveReviewsByPage, fact);
        break;
      case "deck.structural-review-recorded":
        structuralReviews.push(fact);
        break;
      case "deck.composed":
        composedFacts.push(fact);
        break;
      case "layout.revision-committed":
        layoutRevisions.add(`${fact.scope}:${fact.layoutId}`);
        break;
      case "web-search.executed":
        if (fact.ok === true) hasSuccessfulWebSearch = true;
        break;
      default:
        break;
    }
  }

  return {
    latestContextEpochId,
    referenceReadEpochsByChunk,
    latestTodo,
    latestRevisionByKey,
    latestRasterByPageRevGate,
    latestRasterByPageRevSha,
    latestEmittedByPageRevRaster,
    effectiveReviewsByPage,
    structuralReviews,
    composedFacts,
    layoutRevisions,
    hasSuccessfulWebSearch,
  };
}
