import { buildCatalogDto } from "@open-slidestudio/presentation-run";
import {
  defineSlideTool,
  SlideToolArgsError,
  validateArgs,
  type SlideToolContext,
  type SlideToolDefinition,
  type SlideToolRuntimeDeps,
} from "@open-slidestudio/slides-tools";
import { exportDeck, failed, macroError, previewDeck, records, runStatus, type MacroDeck } from "./macro-delivery.js";
import { withProjectStart } from "./project-port.js";

const PLAN_ACTIONS = new Map([
  ["capabilities", "inspect_capabilities"],
  ["plan", "commit_design"],
  ["todo", "write_todo"],
  ["materials", "list_materials"],
  ["read_material", "read_material"],
  ["query_material", "query_material"],
]);
const PAGE_ACTIONS = new Map([
  ["write", "write_page"],
  ["edit", "edit_elements"],
  ["patch", "patch_page_elements"],
  ["read", "read_page"],
  ["delete", "delete_pages"],
  ["layout", "write_layout"],
  ["remove_footers", "batch_remove_footers"],
]);
const text = { type: "string" };
const integer = { type: "integer" };
const strings = { type: "array", items: text };
const payload = { type: "object", additionalProperties: true };
const choice = (...values: string[]) => ({ ...text, enum: values });

function payloadOf(args: Record<string, unknown>): Record<string, unknown> {
  const { action: _action, payload, ...fields } = args;
  return { ...records(payload), ...fields };
}

async function startProject(deck: MacroDeck, repoRoot: string, args: Record<string, unknown>, ctx: SlideToolContext) {
  if (typeof args.pageCount === "number" && (!Number.isSafeInteger(args.pageCount) || args.pageCount < 1)) {
    throw new SlideToolArgsError(["pageCount must be a positive integer"]);
  }
  const theme = typeof args.themeId === "string" ? args.themeId.trim() : "";
  if (theme && !buildCatalogDto(repoRoot).styles.some(({ id }) => id === theme)) {
    return macroError("unknown_theme", `Theme ${theme} is not in the SlideStudio catalog.`);
  }
  try {
    await deck.ensureLiveEditor(ctx.signal);
  } catch {
    return macroError(
      "editor_unavailable",
      "The local editor could not start. Check the editor installation and configuration.",
    );
  }
  const started =
    typeof args.projectId === "string"
      ? await bindProject(deck, args.projectId, ctx)
      : await openProject(deck, args, theme, ctx);
  if (failed(started)) return started;
  const card = deck.card();
  return {
    data: {
      ok: true,
      projectId: card?.projectId,
      editorUrl: card?.editorUrl,
      mode: "macro",
      status: started.data.outcome,
      card,
    },
  };
}

async function bindProject(deck: MacroDeck, projectId: string, ctx: SlideToolContext) {
  const args = { projectId };
  const bound = await deck.call("bind_project", args, ctx);
  if (bound.data.outcome !== "lease-preempted-by-editor" || deck.currentProjectId() !== projectId) return bound;
  const reacquired = await deck.call("reacquire_lease", {}, ctx);
  if (failed(reacquired)) return reacquired;
  return deck.call("bind_project", args, ctx);
}

function openProject(deck: MacroDeck, args: Record<string, unknown>, theme: string, ctx: SlideToolContext) {
  const title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : "SlideStudio deck";
  const brief = [
    typeof args.pageCount === "number" ? `固定 ${args.pageCount} 页` : "",
    title,
    typeof args.language === "string" && args.language.trim() ? `Deck language: ${args.language.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const design = theme
    ? { kind: "explicit-style" as const, designSystemId: theme }
    : { kind: "self-directed" as const };
  return deck.call("open_project", { title }, withProjectStart(ctx, { design, brief }));
}

function themes(deck: MacroDeck, repoRoot: string, args: Record<string, unknown>, ctx: SlideToolContext) {
  if (args.action === "list") {
    const styles = buildCatalogDto(repoRoot).styles.map(({ id, label, category, designSourceId }) => ({
      id,
      label,
      category,
      reference: designSourceId,
    }));
    return { data: { ok: true, themes: styles } };
  }
  const source =
    args.action === "read"
      ? buildCatalogDto(repoRoot).styles.find(({ id }) => id === args.themeId)?.designSourceId
      : args.reference;
  if (args.action === "read" && !source) return macroError("unknown_theme", "Pass a themeId from slides_themes list.");
  if (typeof source !== "string") return deck.call("list_references", {}, ctx);
  const section = args.section;
  const numeric = typeof section === "number" || (typeof section === "string" && /^\d+$/.test(section));
  const sourceId = typeof section === "string" && section && !numeric ? `${source}::${section}` : source;
  return deck.call("read_reference", { sourceId, chunkIndex: numeric ? Number(section) : 0 }, ctx);
}

export function macroTools(deps: SlideToolRuntimeDeps, deck: MacroDeck, repoRoot: string): SlideToolDefinition[] {
  const definitions = [
    defineSlideTool({
      name: "slides_start",
      description: "Create a deck or bind an existing projectId. Returns its editor link and live card.",
      parameters: { title: text, projectId: text, themeId: text, language: text, pageCount: integer },
      closed: true,
      readOnly: false,
      requiresProject: false,
      execute: (args, ctx) => startProject(deck, repoRoot, args, ctx),
    }),
    defineSlideTool({
      name: "slides_import",
      description:
        "Import a local file from an allowed path. Supports text, tables, images, Office, PDF and image ZIPs.",
      parameters: { path: { ...text, required: true }, role: text, label: text },
      closed: true,
      readOnly: false,
      async execute(args, ctx) {
        const result = await deck.call(
          "import_material",
          { path: args.path, ...(args.label ? { name: args.label } : {}) },
          ctx,
        );
        if (failed(result)) return result;
        const next =
          typeof result.data.next === "string"
            ? 'Call slides_plan with action "materials", then action "read_material" for every part you rely on before using its facts.'
            : undefined;
        return {
          ...result,
          data: {
            ...result.data,
            ...(next ? { next } : {}),
            ...(args.role !== undefined ? { role: args.role } : {}),
          },
        };
      },
    }),
    defineSlideTool({
      name: "slides_themes",
      description:
        "List themes, read a theme by themeId, or list required references and read a source by reference and section or chunk index.",
      parameters: {
        action: { ...choice("list", "read", "reference"), required: true },
        themeId: text,
        reference: text,
        section: { oneOf: [text, integer] },
      },
      closed: true,
      readOnly: true,
      requiresProject: false,
      async execute(args, ctx) {
        return themes(deck, repoRoot, args, ctx);
      },
    }),
    defineSlideTool({
      name: "slides_plan",
      description:
        "Inspect capabilities or status, commit design with slidePlan, set todo with items, or list, read and query project materials. Pass canonical fields inline or in payload.",
      parameters: {
        action: { ...choice(...PLAN_ACTIONS.keys(), "status"), required: true },
        payload,
      },
      readOnly: false,
      async execute(args, ctx) {
        if (args.action === "status") return runStatus(ctx.projectRoot);
        return deck.call(PLAN_ACTIONS.get(String(args.action)) ?? "", payloadOf(args), ctx);
      },
    }),
    defineSlideTool({
      name: "slides_page",
      description:
        "Apply a canonical page operation. Write uses id, pageType and elements; read uses pageId; delete uses pageIds. Pass the operation's canonical fields inline or in payload.",
      parameters: { action: { ...choice(...PAGE_ACTIONS.keys()), required: true }, payload },
      readOnly: false,
      execute: (args, ctx) => deck.call(PAGE_ACTIONS.get(String(args.action)) ?? "", payloadOf(args), ctx),
    }),
    defineSlideTool({
      name: "slides_preview",
      description:
        "Read the live deck card, render selected pages, or run structural review. For visual review pass pageId, revision, deliveryToken, verdict and issues.",
      parameters: {
        mode: choice("card", "render", "review"),
        pageId: text,
        pageIds: strings,
        revision: integer,
        deliveryToken: text,
        verdict: choice("pass", "revise"),
        issues: strings,
      },
      closed: true,
      readOnly: false,
      execute: (args, ctx) => previewDeck(deck, args, ctx),
    }),
    defineSlideTool({
      name: "slides_export",
      description:
        "Export an editable PPTX (default), compose the deck, or compose and export. Optionally copy the verified PPTX to outputPath.",
      parameters: { action: choice("compose", "export", "compose_and_export"), outputPath: text },
      closed: true,
      readOnly: false,
      execute: (args, ctx) => exportDeck(deps, deck, args, ctx),
    }),
  ];
  return definitions.map((definition) => ({
    ...definition,
    validate: (args) => validateArgs(deps, definition.inputSchema, args),
  }));
}
