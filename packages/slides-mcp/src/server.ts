/** The transport-independent MCP server: shared runtime plus a session registry. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPresentationRun, resolveRepoRoot, type PresentationRun } from "@open-slidestudio/presentation-run";
import type { SlideToolDefinition, SlideToolRuntimeDeps } from "@open-slidestudio/slides-tools";
import type { McpSessionState } from "./project-port.js";
import { McpSession } from "./session.js";
import { EditorSidecar, type SidecarOptions } from "./sidecar.js";

export const DEFAULT_EDITOR_URL = "http://127.0.0.1:55200";

export type SlidesMcpConfig = {
  /** Directory owning `output/dsh-slices/` (the SlideStudio data root). */
  readonly dataRoot: string;
  /** Native editor origin used by `open_in_editor`. */
  readonly editorBaseUrl?: string;
  readonly mode?: "full" | "macro";
  readonly autoEditor?: boolean;
  readonly sidecarOptions?: Pick<SidecarOptions, "spawnEditor" | "checkHealth" | "healthTimeoutMs">;
  /** Checkout or package root holding the reference catalog; discovered when omitted. */
  readonly repoRoot?: string;
  /** Directories `import_material` may read from. Empty (the default) refuses every import. */
  readonly allowedImportRoots?: readonly string[];
  readonly allowedExportRoots?: readonly string[];
  /** False drops image content and declares a text-only provider route. */
  readonly acceptsImages?: boolean;
  readonly clientLabel?: string;
  readonly writerLeaseTtlMs?: number;
  readonly presentation?: PresentationRun;
  readonly extraTools?: (deps: SlideToolRuntimeDeps, state: McpSessionState) => SlideToolDefinition[];
  /** Diagnostics sink; defaults to stderr (stdout belongs to the stdio transport). */
  readonly log?: (line: string) => void;
};

export type SlidesMcpServer = {
  readonly config: Readonly<{ dataRoot: string; editorBaseUrl: string; acceptsImages: boolean }>;
  createSession(): McpSession;
  session(id: string): McpSession | undefined;
  /** Close one session and release its leases. Returns false for an unknown id. */
  closeSession(id: string): boolean;
  /** Close every session (process shutdown). */
  closeAll(): Promise<void>;
  readonly sessionCount: number;
};

function stderrLog(line: string): void {
  process.stderr.write(`${line}\n`);
}

function moduleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

function catalogRoot(config: SlidesMcpConfig, mode: "full" | "macro", autoEditor: boolean): string | undefined {
  if (config.repoRoot) return config.repoRoot;
  if (config.presentation && mode === "full" && !autoEditor) return undefined;
  return resolveRepoRoot(moduleDir());
}

export function createSlidesMcpServer(config: SlidesMcpConfig): SlidesMcpServer {
  if (!config.dataRoot || !path.isAbsolute(config.dataRoot)) {
    throw new Error("slides-mcp needs an absolute --data-root");
  }
  const dataRoot = path.resolve(config.dataRoot);
  const editorBaseUrl = (config.editorBaseUrl ?? DEFAULT_EDITOR_URL).replace(/\/+$/, "");
  const acceptsImages = config.acceptsImages !== false;
  const log = config.log ?? stderrLog;
  const mode = config.mode ?? "full";
  const autoEditor = config.autoEditor === true && config.editorBaseUrl === undefined;
  const repoRoot = catalogRoot(config, mode, autoEditor);
  const presentation = config.presentation ?? createPresentationRun(repoRoot ? { repoRoot } : {});
  const sessions = new Map<string, McpSession>();
  const closing = new Set<Promise<void>>();
  const options = {
    dataRoot,
    editorBaseUrl,
    presentation,
    acceptsImages,
    mode,
    ...(repoRoot ? { repoRoot } : {}),
    ...(config.sidecarOptions?.checkHealth ? { checkEditorHealth: config.sidecarOptions.checkHealth } : {}),
    allowedImportRoots: [...(config.allowedImportRoots ?? [])],
    allowedExportRoots: [...(config.allowedExportRoots ?? config.allowedImportRoots ?? [])],
    log,
    ...(config.clientLabel ? { clientLabel: config.clientLabel } : {}),
    ...(config.writerLeaseTtlMs ? { writerLeaseTtlMs: config.writerLeaseTtlMs } : {}),
    ...(config.extraTools ? { extraTools: config.extraTools } : {}),
  };
  function close(session: McpSession): void {
    sessions.delete(session.id);
    session.close();
    const pending = session.editorClosed.finally(() => closing.delete(pending));
    closing.add(pending);
  }
  return {
    config: { dataRoot, editorBaseUrl, acceptsImages },
    createSession() {
      const sidecar =
        autoEditor && repoRoot ? new EditorSidecar({ ...config.sidecarOptions, dataRoot, repoRoot }) : undefined;
      const session = new McpSession({ ...options, ...(sidecar ? { sidecar } : {}) });
      sessions.set(session.id, session);
      return session;
    },
    session: (id) => sessions.get(id),
    closeSession(id) {
      const session = sessions.get(id);
      if (!session) return false;
      close(session);
      return true;
    },
    async closeAll() {
      for (const session of sessions.values()) close(session);
      await Promise.all(closing);
    },
    get sessionCount() {
      return sessions.size;
    },
  };
}
