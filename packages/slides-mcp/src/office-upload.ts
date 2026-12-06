import { createHash } from "node:crypto";
import type { EditorAttachment, MaterialKind } from "@open-slidestudio/slides-tools";
import { MaterialFormatError } from "./material-derivative.js";
import type { EditorOrigin } from "./sidecar.js";

export const OFFICE_EXTENSIONS = [".docx", ".xlsx", ".pptx", ".potx", ".thmx", ".pdf", ".zip"];
const ATTACHMENT_PATH = "/api/attachments";
const SAFE_ID = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._\u4e00-\u9fff-]{0,299}$/;
const SHA256 = /^[a-f0-9]{64}$/;

function unavailable(): MaterialFormatError {
  return new MaterialFormatError(
    "editor_unavailable_for_office_import",
    "Start the loopback editor for this data root or launch slides-mcp with --auto-editor.",
  );
}

function invalidReceipt(): MaterialFormatError {
  return new MaterialFormatError("invalid_editor_attachment", "The editor attachment receipt could not be verified.");
}

function editorOrigin(raw: string): string {
  const url = new URL(raw);
  const loopback = ["127.0.0.1", "localhost", "[::1]"];
  if (!loopback.includes(url.hostname) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw unavailable();
  }
  return url.origin;
}

async function attachmentJson(
  url: string,
  signal: AbortSignal,
  init: RequestInit = {},
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal, redirect: "error" });
  } catch (error) {
    if (signal.aborted) throw error;
    throw unavailable();
  }
  if ([404, 405, 502, 503, 504].includes(response.status)) {
    await response.body?.cancel();
    throw unavailable();
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw invalidReceipt();
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalidReceipt();
  const record: Record<string, unknown> = { ...body };
  if (!response.ok || record.status !== "parsed") {
    const detail = record.message ?? record.error;
    throw new MaterialFormatError(
      "editor_attachment_rejected",
      typeof detail === "string" ? detail.slice(0, 500) : `Editor intake rejected the file (HTTP ${response.status}).`,
    );
  }
  return record;
}

function isMaterialKind(value: unknown): value is MaterialKind {
  return (
    value === "text" || value === "table" || value === "document" || value === "deck-template" || value === "image"
  );
}

function recordId(id: unknown): string {
  if (typeof id !== "string" || !SAFE_ID.test(id)) throw invalidReceipt();
  return id;
}

function receiptOf(record: Record<string, unknown>, id: string): EditorAttachment {
  const { name, kind, parser, bytes, storeId, originalSha256, derivativeSha256, needsVision, summary } = record;
  const summaryZh = summary && typeof summary === "object" && "zh" in summary ? summary.zh : undefined;
  if (record.id !== id || typeof name !== "string" || !isMaterialKind(kind) || typeof parser !== "string") {
    throw invalidReceipt();
  }
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 1 || typeof storeId !== "string") {
    throw invalidReceipt();
  }
  if (typeof originalSha256 !== "string" || !SHA256.test(originalSha256)) throw invalidReceipt();
  if (typeof derivativeSha256 !== "string" || !SHA256.test(derivativeSha256)) throw invalidReceipt();
  return {
    id,
    name,
    kind,
    parser: typeof record.materialParser === "string" ? record.materialParser : parser,
    bytes,
    storeId,
    originalSha256,
    derivativeSha256,
    needsVision: needsVision === true,
    summaryZh: typeof summaryZh === "string" ? summaryZh : "",
  };
}

export async function uploadOfficeMaterial(input: {
  readonly editor: EditorOrigin;
  readonly name: string;
  readonly bytes: Buffer<ArrayBuffer>;
  readonly signal?: AbortSignal;
}): Promise<{ root: EditorAttachment; children: readonly EditorAttachment[] }> {
  let origin: string;
  try {
    origin = editorOrigin(await input.editor(input.signal));
  } catch {
    input.signal?.throwIfAborted();
    throw unavailable();
  }
  const timeout = AbortSignal.timeout(120_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const base = `${origin}${ATTACHMENT_PATH}`;
  const uploaded = await attachmentJson(`${base}/upload`, signal, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-Attachment-Name": encodeURIComponent(input.name) },
    body: input.bytes,
  });
  const read = async (id: string) => {
    const record = await attachmentJson(`${base}/${encodeURIComponent(id)}`, signal);
    return { record, receipt: receiptOf(record, id) };
  };
  const { receipt: root, record } = await read(recordId(uploaded.id));
  if (
    root.bytes !== input.bytes.length ||
    root.originalSha256 !== createHash("sha256").update(input.bytes).digest("hex")
  ) {
    throw invalidReceipt();
  }
  if (root.parser !== "image-pack-v1") return { root, children: [] };
  const members = record.imageMaterials;
  if (!Array.isArray(members) || !members.length || members.length > 100) throw invalidReceipt();
  const ids = new Set(
    members.map((item: unknown) => recordId(item && typeof item === "object" && "id" in item ? item.id : undefined)),
  );
  const children: EditorAttachment[] = [];
  for (const id of ids) {
    const { receipt } = await read(id);
    if (receipt.kind !== "image" || receipt.parser === "image-pack-v1") throw invalidReceipt();
    children.push(receipt);
  }
  return { root, children };
}
