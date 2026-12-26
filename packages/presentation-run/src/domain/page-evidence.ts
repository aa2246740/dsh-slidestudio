import {
  indexLedgerFacts,
  pageRevisionKey,
  rasterGateKey,
  rasterShaKey,
  type LedgerFactIndex,
} from "./ledger-fact-index.js";
import type { PageEvidenceStatus, PageRevisionFact, RasterFact, RunLedgerV1, VisualReviewFact } from "./run-ledger.js";

/** Rasters from before layouts were recorded carry no chrome and show "none". */
export function rasterChrome(raster: Pick<RasterFact, "chromeSha256">): string {
  return raster.chromeSha256 ?? "none";
}

/**
 * Whether a review still covers the current raster. A review of the same page revision stays valid
 * when a re-render changed only the chrome (a layout edit); any other change needs a new review.
 */
export function reviewCoversRaster(
  ledger: RunLedgerV1,
  review: Pick<VisualReviewFact, "pageId" | "revision" | "pageSha256" | "rasterSha256">,
  raster: RasterFact,
  factIndex?: LedgerFactIndex,
): boolean {
  if (review.rasterSha256 === raster.rasterSha256) return true;
  const reviewed = factIndex
    ? factIndex.latestRasterByPageRevSha.get(
        rasterShaKey(review.pageId, review.revision, review.pageSha256, review.rasterSha256),
      )
    : [...ledger.facts]
        .reverse()
        .find(
          (fact): fact is RasterFact =>
            fact.type === "page.raster-committed" &&
            fact.rasterSha256 === review.rasterSha256 &&
            fact.pageId === review.pageId &&
            fact.revision === review.revision &&
            fact.pageSha256 === review.pageSha256,
        );
  return reviewed !== undefined && rasterChrome(reviewed) !== rasterChrome(raster);
}

/** Shared by model-facing progress and the compose readiness gate. */
export function inspectPageEvidence(
  ledger: RunLedgerV1,
  currentPages: Iterable<PageRevisionFact>,
  layoutGateVersion: string,
  chromes: ReadonlyMap<string, string>,
  factIndex?: LedgerFactIndex,
): PageEvidenceStatus[] {
  const index = factIndex ?? indexLedgerFacts(ledger);
  const pages: PageEvidenceStatus[] = [];
  for (const page of currentPages) {
    const latest = index.latestRasterByPageRevGate.get(
      rasterGateKey(page.pageId, page.revision, page.pageSha256, layoutGateVersion),
    );
    // A raster rendered under other chrome shows a layout the deck has since changed.
    const shownChrome = chromes.get(page.pageId);
    const chromeStale = latest !== undefined && shownChrome !== undefined && rasterChrome(latest) !== shownChrome;
    const raster = chromeStale ? undefined : latest;
    const emitted = raster
      ? index.latestEmittedByPageRevRaster.get(
          rasterShaKey(page.pageId, page.revision, page.pageSha256, raster.rasterSha256),
        )
      : undefined;
    const review = index.effectiveReviewsByPage.get(page.pageId)?.get(pageRevisionKey(page.revision, page.pageSha256));
    const covered = Boolean(emitted && review && raster && reviewCoversRaster(ledger, review, raster, index));
    const visualReview = review?.verdict === "revise" ? "revise" : covered && review ? review.verdict : "missing";
    pages.push({
      pageId: page.pageId,
      revision: page.revision,
      pageSha256: page.pageSha256,
      raster: Boolean(raster),
      imageEmitted: Boolean(emitted),
      visualReview,
      layout: raster?.layoutStatus ?? "missing",
      chromeStale,
    });
  }
  return pages.sort((a, b) => a.pageId.localeCompare(b.pageId));
}
