import { inspectGenerationActivitySnapshot } from "@open-slidestudio/presentation-run";
import { withProjectWriteLock } from "@open-slidestudio/pptd-v2";
import {
  leaseRefusal,
  withProjectLeaseLock,
  type SlideToolContext,
  type SlideToolResult,
  type SlideToolRuntimeDeps,
} from "@open-slidestudio/slides-tools";
import { exportDestination, exportedArtifact, ExportPathError, publishExport } from "./export-output.js";
import type { readDeckCard } from "./deck-card.js";
import type { EditorOrigin } from "./sidecar.js";

export type CanonicalCall = (
  name: string,
  args: Record<string, unknown>,
  ctx: SlideToolContext,
) => Promise<SlideToolResult>;

export type MacroDeck = {
  readonly call: CanonicalCall;
  readonly card: (ctx?: SlideToolContext) => ReturnType<typeof readDeckCard> | undefined;
  readonly ensureEditor: EditorOrigin;
  readonly ensureLiveEditor: EditorOrigin;
  readonly currentProjectId: () => string | undefined;
  readonly allowedExportRoots: readonly string[];
};

export function records(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

export function failed(result: SlideToolResult): boolean {
  return result.isError === true || result.data.ok === false || result.data.outcome === "rejected";
}

export function macroError(error: string, detail: string): SlideToolResult {
  return { isError: true, data: { ok: false, error, detail } };
}

export function runStatus(projectRoot: string): SlideToolResult {
  const { activity, inspection, execution } = inspectGenerationActivitySnapshot(projectRoot);
  return {
    data: {
      ok: true,
      phase: activity.phase,
      plannedPageCount: inspection.todoCount,
      draftedPageCount: inspection.pages.length,
      composeReady: inspection.composeReady,
      composeBlockers: inspection.composeBlockers,
      execution,
    },
  };
}

function withCard(result: SlideToolResult, deck: MacroDeck, ctx: SlideToolContext): SlideToolResult {
  return { ...result, data: { ...result.data, card: deck.card(ctx) } };
}

async function renderSelected(
  deck: MacroDeck,
  ids: readonly string[],
  ctx: SlideToolContext,
): Promise<SlideToolResult> {
  const renders: SlideToolResult[] = [];
  for (const pageId of ids) {
    const rendered = await deck.call(
      "render_page",
      { pageId },
      { ...ctx, callId: `${ctx.callId}:render:${renders.length}` },
    );
    renders.push(rendered);
    if (failed(rendered)) break;
  }
  const last = renders.at(-1);
  if (!last) return macroError("invalid_arguments", "Choose a pageId or write a page before rendering.");
  if (renders.length === 1) return last;
  const deliveries = renders.flatMap((rendered) => (rendered.onContentDelivered ? [rendered.onContentDelivered] : []));
  return {
    data: { ok: !failed(last), renders: renders.map((rendered) => rendered.data) },
    ...(last.isError ? { isError: true } : {}),
    content: renders.flatMap((rendered) => rendered.content ?? []),
    ...(deliveries.length
      ? {
          onContentDelivered: async () => {
            for (const delivered of deliveries) await delivered();
          },
        }
      : {}),
  };
}

export async function previewDeck(
  deck: MacroDeck,
  args: Record<string, unknown>,
  ctx: SlideToolContext,
): Promise<SlideToolResult> {
  try {
    await deck.ensureEditor(ctx.signal);
  } catch {
    return macroError(
      "editor_unavailable",
      "The local editor could not start. Check the editor installation and configuration.",
    );
  }
  if (args.mode === "review") {
    const { mode: _mode, pageIds: _pageIds, pageId, ...review } = args;
    const result =
      Object.keys(review).length === 0
        ? await deck.call("review_pages", {}, ctx)
        : await deck.call("review_page", { pageId, ...review }, ctx);
    return withCard(result, deck, ctx);
  }
  if (args.mode === "render") {
    const provided = Array.isArray(args.pageIds)
      ? args.pageIds.filter((id): id is string => typeof id === "string")
      : [];
    if (typeof args.pageId === "string") provided.unshift(args.pageId);
    if (!provided.length) {
      const first = deck.card(ctx)?.pages[0]?.id;
      if (first) provided.push(first);
    }
    return withCard(await renderSelected(deck, [...new Set(provided)], ctx), deck, ctx);
  }
  const card = deck.card(ctx);
  return { data: { ok: true, ...card, ...(typeof args.pageId === "string" ? { pageId: args.pageId } : {}) } };
}

export async function exportDeck(
  deps: SlideToolRuntimeDeps,
  deck: MacroDeck,
  args: Record<string, unknown>,
  ctx: SlideToolContext,
): Promise<SlideToolResult> {
  try {
    return await deliver(deps, deck, args, ctx);
  } catch (error) {
    if (error instanceof ExportPathError) return macroError("export_path_refused", error.message);
    throw error;
  }
}

async function deliver(
  deps: SlideToolRuntimeDeps,
  deck: MacroDeck,
  args: Record<string, unknown>,
  ctx: SlideToolContext,
): Promise<SlideToolResult> {
  const action = args.action ?? "export";
  if (action === "compose" && args.outputPath !== undefined) {
    return macroError("invalid_arguments", "outputPath requires export or compose_and_export.");
  }
  const roots = [ctx.projectRoot, ...deck.allowedExportRoots];
  const outputPath = exportDestination(args.outputPath, roots);
  if (action !== "export") {
    const title = deck.card(ctx)?.title ?? "SlideStudio deck";
    const composed = await deck.call("compose_deck", { title }, { ...ctx, callId: `${ctx.callId}:compose` });
    if (action === "compose" || failed(composed)) return withCard(composed, deck, ctx);
  }
  const exported = await deck.call("export_deck", {}, { ...ctx, callId: `${ctx.callId}:export` });
  if (failed(exported)) return withCard(exported, deck, ctx);
  ctx.signal?.throwIfAborted();
  const artifact = exportedArtifact(ctx.projectRoot, records(exported.data.payload));
  if (outputPath) {
    const refusal = withProjectWriteLock(ctx.projectRoot, () =>
      withProjectLeaseLock(ctx.projectRoot, () => {
        const denied = leaseRefusal(deps, ctx);
        if (denied) return denied;
        publishExport(artifact, outputPath, roots);
        return undefined;
      }),
    );
    if (refusal) return refusal;
  }
  const card = deck.card(ctx);
  return {
    data: {
      ok: true,
      exportedPath: artifact.file,
      outputPath: outputPath ?? null,
      bytes: artifact.bytes,
      nativeCoverage: artifact.nativeCoverage,
      editorUrl: card?.editorUrl,
      ...(card?.lastExport?.downloadUrl ? { downloadUrl: card.lastExport.downloadUrl } : {}),
      card,
    },
  };
}
