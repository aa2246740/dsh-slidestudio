/**
 * `import_material`: copy one local file into the bound project's materials.
 *
 * Fail-closed by default: without configured import roots
 * (`--allow-import-root` / `SLIDESTUDIO_MCP_IMPORT_ROOTS`) every call is refused.
 * The path is canonicalized with `realpath`, so traversal and symlinks that
 * leave every root are refused, as are directories, oversized files and
 * unsupported formats. Path checks run before the writer lease is taken.
 */
import fs from "node:fs";
import path from "node:path";
import { withProjectWriteLock } from "@open-slidestudio/pptd-v2";
import { MATERIAL_MAX_ORIGINAL_BYTES, verifyMaterial } from "@open-slidestudio/presentation-run";
import {
  leaseRefusal,
  MaterialVerificationError,
  materializeSessionAttachments,
  readMaterialsManifest,
  slideTool,
  withProjectLeaseLock,
  verifySessionMaterials,
  writeSessionMaterials,
  type SlideToolContext,
  type SlideToolDefinition,
  type SlideToolResult,
  type SlideToolRuntimeDeps,
} from "@open-slidestudio/slides-tools";
import { IMPORT_FORMATS, MaterialFormatError, materialName, prepareImportedMaterial } from "./material-derivative.js";
import { OFFICE_EXTENSIONS, uploadOfficeMaterial } from "./office-upload.js";
import type { EditorOrigin } from "./sidecar.js";

export type ImportPolicy = {
  /** Directories an MCP client may import from; empty refuses every import. */
  readonly allowedImportRoots: readonly string[];
  readonly dataRoot?: string;
  readonly ensureEditor?: EditorOrigin;
};

type Resolved =
  | {
      readonly ok: true;
      readonly real: string;
      readonly extension: string;
      readonly office: boolean;
      readonly stat: fs.Stats;
    }
  | { readonly ok: false; readonly error: string; readonly detail: string };

function refusal(error: string, detail: string): SlideToolResult {
  return { isError: true, data: { ok: false, error, detail, painted: false } };
}

export function canonicalRoots(roots: readonly string[]): string[] {
  const out: string[] = [];
  for (const root of roots) {
    try {
      const real = fs.realpathSync(root);
      if (fs.statSync(real).isDirectory()) out.push(real);
    } catch {
      // A missing root matches nothing.
    }
  }
  return out;
}

export function within(root: string, real: string): boolean {
  return real.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`);
}

function supportedList(): string {
  return [...Object.keys(IMPORT_FORMATS), ...OFFICE_EXTENSIONS].join(", ");
}

/** Resolve and check an import path without reading its bytes. */
export function resolveImportPath(policy: ImportPolicy, raw: unknown): Resolved {
  if (!policy.allowedImportRoots.length) {
    return {
      ok: false,
      error: "import_roots_not_configured",
      detail: "import_material is disabled: use --allow-import-root, --allow-cwd or SLIDESTUDIO_MCP_IMPORT_ROOTS",
    };
  }
  if (typeof raw !== "string" || !raw.trim() || !path.isAbsolute(raw.trim())) {
    return { ok: false, error: "import_path_not_absolute", detail: "path must be an absolute file path" };
  }
  let real: string;
  try {
    real = fs.realpathSync(raw.trim());
  } catch {
    return { ok: false, error: "import_path_not_found", detail: "no file exists at that path" };
  }
  if (!canonicalRoots(policy.allowedImportRoots).some((root) => within(root, real))) {
    return {
      ok: false,
      error: "import_path_outside_roots",
      detail: "the file resolves outside every configured import root (symlinks and '..' are resolved first)",
    };
  }
  const stat = fs.statSync(real);
  if (!stat.isFile()) return { ok: false, error: "import_path_not_file", detail: "path is not a regular file" };
  if (stat.size > MATERIAL_MAX_ORIGINAL_BYTES) {
    return {
      ok: false,
      error: "import_file_too_large",
      detail: `files are limited to ${MATERIAL_MAX_ORIGINAL_BYTES} bytes`,
    };
  }
  const extension = path.extname(real).toLowerCase();
  const office = OFFICE_EXTENSIONS.includes(extension);
  if (!office && !IMPORT_FORMATS[extension]) {
    return {
      ok: false,
      error: "unsupported_material_format",
      detail: `unsupported file type ${extension || "(none)"}; supported: ${supportedList()}`,
    };
  }
  return { ok: true, real, extension, office, stat };
}

/** Read the resolved file through one descriptor so its type and size are re-checked at read time. */
function readChecked({ real, stat: original }: Extract<Resolved, { ok: true }>): Buffer<ArrayBuffer> {
  const fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new MaterialFormatError("import_path_not_file", "path is not a regular file");
    if (stat.ino !== original.ino || stat.dev !== original.dev) {
      throw new MaterialFormatError("import_file_changed", "The validated import path now points to a different file");
    }
    if (stat.size > MATERIAL_MAX_ORIGINAL_BYTES) {
      throw new MaterialFormatError(
        "import_file_too_large",
        `files are limited to ${MATERIAL_MAX_ORIGINAL_BYTES} bytes`,
      );
    }
    const bytes = Buffer.allocUnsafe(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const read = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!read) break;
      offset += read;
    }
    if (offset !== stat.size) throw new MaterialFormatError("import_file_changed", "File size changed during import");
    return bytes.subarray(0, offset);
  } finally {
    fs.closeSync(fd);
  }
}

function commitMaterials(
  deps: SlideToolRuntimeDeps,
  ctx: SlideToolContext,
  ids: readonly string[],
  write: () => void,
): SlideToolResult {
  ctx.signal?.throwIfAborted();
  const projectRoot = ctx.projectRoot;
  const commit = withProjectWriteLock(projectRoot, () =>
    withProjectLeaseLock(projectRoot, () => {
      const denied = leaseRefusal(deps, ctx);
      if (denied) return { ok: false as const, refusal: denied };
      const existing = new Set(readMaterialsManifest(projectRoot).materials.map((entry) => entry.id));
      const replaced = ids.every((id) => existing.has(id));
      write();
      return { ok: true as const, replaced };
    }),
  );
  if (!commit.ok) return commit.refusal;
  const materials = ids.map((id) => materialSummary(projectRoot, id));
  return {
    data: {
      ok: true,
      outcome: commit.replaced ? "replaced" : "imported",
      ...materials[0],
      ...(materials.length > 1 ? { materials } : {}),
      next: "Call list_materials, then read_material for every part you rely on before using its facts.",
    },
  };
}

function materialSummary(projectRoot: string, id: string) {
  const { name, kind, parser, summaryZh, needsVision, parts, mediaSrc } = verifyMaterial(projectRoot, id);
  return { materialId: id, name, kind, parser, summaryZh, needsVision, parts, ...(mediaSrc ? { mediaSrc } : {}) };
}

async function importOffice(
  deps: SlideToolRuntimeDeps,
  policy: ImportPolicy,
  ctx: SlideToolContext,
  input: { bytes: Buffer<ArrayBuffer>; basename: string; name: string },
): Promise<SlideToolResult> {
  if (!policy.dataRoot) return refusal("editor_unavailable_for_office_import", "No editor data root is configured.");
  const dataRoot = policy.dataRoot;
  const { root, children } = await uploadOfficeMaterial({
    editor: policy.ensureEditor ?? (async () => deps.editorBaseUrl),
    name: input.basename,
    bytes: input.bytes,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  const attachments = children.length ? children : [{ ...root, name: input.name }];
  return commitMaterials(
    deps,
    ctx,
    attachments.map(({ id }) => id),
    () => {
      if (children.length) verifyImagePack(dataRoot, root, children);
      materializeSessionAttachments(ctx.projectRoot, dataRoot, attachments);
    },
  );
}

function verifyImagePack(
  dataRoot: string,
  root: Parameters<typeof verifySessionMaterials>[1][number],
  children: Parameters<typeof verifySessionMaterials>[1],
): void {
  function field(value: unknown, key: string): unknown {
    if (value && typeof value === "object") return Reflect.get(value, key);
    return undefined;
  }
  const [pack] = verifySessionMaterials(dataRoot, [root]);
  const images = field(field(pack?.derivative.image, "pack"), "images");
  const ids = new Set(Array.isArray(images) ? images.map((image: unknown) => field(image, "id")) : []);
  if (ids.size !== children.length || !children.every(({ id }) => ids.has(id))) {
    throw new MaterialFormatError("invalid_editor_attachment", "The ZIP image list differs from its stored receipt.");
  }
}

export function importMaterialTool(deps: SlideToolRuntimeDeps, policy: ImportPolicy): SlideToolDefinition {
  const gated = slideTool(deps, {
    name: "import_material",
    description: `Import one local file from an allowed directory into the bound project's reference materials. Supported: ${supportedList()}. Office, PDF and ZIP use the local editor's attachment parser.`,
    parameters: {
      path: { type: "string", required: true, description: "Absolute path of the file to import" },
      name: { type: "string", description: "Optional display name; defaults to the file name" },
    },
    closed: true,
    readOnly: false,
    async execute(args, ctx) {
      const resolved = resolveImportPath(policy, args.path);
      if (!resolved.ok) return refusal(resolved.error, resolved.detail);
      try {
        const bytes = readChecked(resolved);
        const name = materialName(args.name, resolved.real);
        if (resolved.office) {
          return await importOffice(deps, policy, ctx, { bytes, basename: path.basename(resolved.real), name });
        }
        const prepared = prepareImportedMaterial({
          bytes,
          extension: resolved.extension,
          name,
          ownerId: ctx.caller.id,
        });
        return commitMaterials(deps, ctx, [prepared.attachment.id], () => {
          writeSessionMaterials(ctx.projectRoot, [prepared]);
        });
      } catch (error) {
        if (error instanceof MaterialFormatError) return refusal(error.code, error.message);
        if (error instanceof MaterialVerificationError) return refusal("invalid_editor_attachment", error.message);
        throw error;
      }
    },
  });
  return {
    ...gated,
    async execute(args, ctx) {
      gated.validate?.(args);
      // Refuse before the writer lease: a disabled or invalid import never touches the project.
      const resolved = resolveImportPath(policy, args.path);
      if (!resolved.ok) return refusal(resolved.error, resolved.detail);
      return gated.execute(args, ctx);
    },
  };
}
