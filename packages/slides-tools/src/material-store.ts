import fs from "node:fs";
import path from "node:path";
import {
  MATERIAL_MAX_LOGO_BYTES,
  MATERIAL_MAX_ORIGINAL_BYTES,
  saveMediaFile,
  templateMaterialPartDescriptorsFromData,
} from "@open-slidestudio/presentation-run";
import { inputSha256, type EditorAttachment } from "./material-input.js";
import { materialPartsFor } from "./material-parts.js";
import { selectLogoCandidate, writeTemplateDesignSource } from "./template-design-source.js";
import { MaterialVerificationError } from "./material-errors.js";
export { materialPartsFor } from "./material-parts.js";
import { convertedTargetExtension, verifiedConvertedPackage, writeConvertedPackage } from "./material-converted.js";
import { verifiedRenderedPages, writeRenderedPages, type RenderedPageBytes } from "./material-pages.js";
import { prepareTemplateAssets, writeTemplateAssets, type TemplateAsset } from "./template-assets.js";
export { MaterialVerificationError } from "./material-errors.js";
export { renderedPageStoreFile, type RenderedPageBytes } from "./material-pages.js";

const DERIVATIVE_SCHEMA = "material-derivative/v1";

type Rec = Record<string, unknown>;

const fail = (message: string): never => {
  throw new MaterialVerificationError(message);
};

const reupload = (name: string, reason: string): never => fail(`资料「${name}」${reason}，请重新上传后再发送`);

/** Upload store shared with the sidecar under `output/attachments/`. */
export function attachmentsStoreDir(dataRootOrWorkspace: string): string {
  return path.resolve(dataRootOrWorkspace, "output", "attachments");
}

/** A store record whose bytes and receipts have all re-verified on disk. */
export type PreparedMaterial = Readonly<{
  attachment: EditorAttachment;
  originalBytes: Buffer;
  convertedBytes?: Buffer;
  derivativeBytes: Buffer;
  derivative: Rec;
  meta: Rec;
  logoBytes?: Buffer;
  raster?: VerifiedRaster;
  templateAssets?: readonly TemplateAsset[];
  renderedPages?: readonly RenderedPageBytes[];
}>;

function storePaths(dir: string, id: string) {
  return {
    original: path.join(dir, id),
    derivative: path.join(dir, `${id}.derivative.json`),
    logo: path.join(dir, `${id}.logo`),
    converted: path.join(dir, `${id}.converted`),
    metadata: path.join(dir, `${id}.meta.json`),
  };
}

function readStoreFile(
  dir: string,
  file: string,
  name: string,
  tooLarge?: string,
  max = MATERIAL_MAX_ORIGINAL_BYTES,
): Buffer {
  const resolved = path.resolve(file);
  if (!resolved.startsWith(path.resolve(dir) + path.sep)) reupload(name, "超出上传存储边界");
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    return reupload(name, "在上传库中不完整或已被删除");
  }
  if (!stat.isFile() || stat.isSymbolicLink()) reupload(name, "在上传库中不完整或已被删除");
  if (stat.size > max) fail(tooLarge ?? `资料「${name}」超过可读取上限，请重新上传后再发送`);
  return fs.readFileSync(resolved);
}

/** Parsers whose upload never reaches a project: a PNG or JPEG converted at intake stands in for it. */
const RASTER_PARSER_IDS: ReadonlySet<string> = new Set(["svg-raster-v1", "avif-raster-v1"]);

type VerifiedRaster = Readonly<{ bytes: Buffer; extension: ".png" | ".jpg" }>;
const RASTER_EXTENSIONS: Readonly<Record<string, VerifiedRaster["extension"]>> = { png: ".png", jpeg: ".jpg" };

/** Re-hashed PNG/JPEG raster for an SVG or AVIF upload; fails closed if missing. */
function verifiedRaster(derivative: Rec, name: string): VerifiedRaster {
  const raster = (derivative.image as Rec | undefined)?.raster as Rec | undefined;
  const extension = typeof raster?.format === "string" ? RASTER_EXTENSIONS[raster.format] : undefined;
  if (extension && typeof raster?.data === "string" && raster.data) {
    const bytes = Buffer.from(raster.data, "base64");
    if (inputSha256(bytes) === raster.sha256) return { bytes, extension };
  }
  return reupload(name, "转换后的图片副本缺失或校验失败");
}

const LOGO_MISMATCH = "模板 Logo 字节缺失或校验失败，请重新上传后再发送";
const LOGO_TOO_LARGE = "模板 Logo 超过可读取上限，请重新上传后再发送";

function verifiedLogoBytes(dir: string, logoPath: string, name: string, derivative: Rec): Buffer | undefined {
  const deck = derivative["deck-template"];
  if (!deck || typeof deck !== "object" || Array.isArray(deck)) return undefined;
  const selected = selectLogoCandidate(deck as Rec);
  if (selected.status === "absent") return undefined;
  if (selected.status !== "ready" || !fs.existsSync(logoPath)) {
    throw new MaterialVerificationError(`资料「${name}」的${LOGO_MISMATCH}`);
  }
  const candidate = selected.candidate;
  const bytes = readStoreFile(dir, logoPath, name, `资料「${name}」的${LOGO_TOO_LARGE}`, MATERIAL_MAX_LOGO_BYTES);
  if (bytes.length !== candidate.bytes || inputSha256(bytes) !== candidate.sha256)
    fail(`资料「${name}」的${LOGO_MISMATCH}`);
  return bytes;
}

type StorePaths = ReturnType<typeof storePaths>;

/** The store meta and original bytes must match the resolved receipt exactly. */
function verifiedStoreRecord(
  dir: string,
  att: EditorAttachment,
  files: StorePaths,
  principal?: string,
): { meta: Rec; originalBytes: Buffer } {
  const { name } = att;
  if (!fs.existsSync(files.metadata)) reupload(name, "在上传库中不存在或已被删除");
  const meta = JSON.parse(readStoreFile(dir, files.metadata, name).toString("utf8")) as Rec;
  if (meta.id !== att.id || meta.storeId !== att.storeId) reupload(name, "不属于当前附件库");
  if (principal && meta.ownerId !== principal) reupload(name, "的归属信息已变化");
  if (meta.originalSha256 !== att.originalSha256 || meta.derivativeSha256 !== att.derivativeSha256)
    reupload(name, "的校验信息已变化");
  const originalBytes = readStoreFile(dir, files.original, name);
  if (originalBytes.length !== meta.size || inputSha256(originalBytes) !== att.originalSha256)
    reupload(name, "原文件已变化");
  return { meta, originalBytes };
}

/** The derivative must re-hash and carry a receipt that names this material and parser. */
function verifiedDerivative(
  dir: string,
  att: EditorAttachment,
  files: StorePaths,
): { derivativeBytes: Buffer; derivative: Rec } {
  const { name } = att;
  const derivativeBytes = readStoreFile(dir, files.derivative, name, `资料「${name}」解析结果过大，无法作为设计源使用`);
  if (inputSha256(derivativeBytes) !== att.derivativeSha256) reupload(name, "解析结果已变化");
  let derivative: Rec;
  try {
    derivative = JSON.parse(derivativeBytes.toString("utf8")) as Rec;
  } catch {
    return reupload(name, "解析凭据无效");
  }
  const source = derivative.source as Rec | undefined;
  const parser = derivative.parser as Rec | undefined;
  const statusOk = derivative.status === "ok" || derivative.status === "partial";
  if (
    derivative.schema !== DERIVATIVE_SCHEMA ||
    derivative.materialId !== att.id ||
    source?.sha256 !== att.originalSha256 ||
    parser?.id !== att.parser ||
    !statusOk
  ) {
    reupload(name, "解析凭据无效");
  }
  return { derivativeBytes, derivative };
}

/** Re-verify every receipt on disk before materializing anything into a project. */
export function prepareSessionMaterials(
  dir: string,
  attachments: readonly EditorAttachment[],
  principal?: string,
): PreparedMaterial[] {
  return attachments.map((attachment) => {
    const { id, name } = attachment;
    const files = storePaths(dir, id);
    const { meta, originalBytes } = verifiedStoreRecord(dir, attachment, files, principal);
    const { derivativeBytes, derivative } = verifiedDerivative(dir, attachment, files);
    const parser = derivative.parser as Rec | undefined;
    const read = (file: string) => readStoreFile(dir, file, name);
    const convertedBytes = verifiedConvertedPackage({ file: files.converted, name, meta, derivative, read });
    const logoBytes = verifiedLogoBytes(dir, files.logo, name, derivative);
    const raster =
      attachment.kind === "image" && RASTER_PARSER_IDS.has(String(parser?.id))
        ? verifiedRaster(derivative, name)
        : undefined;
    const templateAssets =
      attachment.kind === "deck-template" ? prepareTemplateAssets(derivative, convertedBytes ?? originalBytes) : [];
    const renderedPages = attachment.kind === "document" ? verifiedRenderedPages(dir, id, derivative, read) : [];
    return {
      attachment,
      originalBytes,
      derivativeBytes,
      derivative,
      meta,
      ...(convertedBytes ? { convertedBytes } : {}),
      ...(logoBytes ? { logoBytes } : {}),
      ...(raster ? { raster } : {}),
      ...(templateAssets.length ? { templateAssets } : {}),
      ...(renderedPages.length ? { renderedPages } : {}),
    };
  });
}

function materialExtension(prepared: PreparedMaterial): string {
  const source = prepared.derivative.source as Rec | undefined;
  const fromDerivative = typeof source?.extension === "string" ? source.extension.toLowerCase() : "";
  const candidate = fromDerivative || path.extname(prepared.attachment.name).toLowerCase();
  return /^\.[a-z0-9]{1,10}$/.test(candidate) ? candidate : ".bin";
}

export type MaterialsManifest = Readonly<{ version: 1; materials: readonly Rec[] }>;

export function readMaterialsManifest(projectRoot: string): MaterialsManifest {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(projectRoot, "_agent", "materials", "manifest.json"), "utf8"),
    ) as Rec;
    return { version: 1, materials: Array.isArray(parsed.materials) ? parsed.materials : [] };
  } catch {
    return { version: 1, materials: [] };
  }
}

type ImageMedia = { readonly mediaSrc?: string; readonly normalizedSha256?: string };

function writeImageMedia(root: string, dir: string, item: PreparedMaterial, bytes: Buffer, ext: string): ImageMedia {
  const saved = saveMediaFile(
    root,
    `material-${item.attachment.id.slice(0, 8)}`,
    bytes,
    ext.replace(/^\./, "") || "png",
  );
  const normalized = (item.derivative.image as Rec | undefined)?.normalized as Rec | undefined;
  if (typeof normalized?.data !== "string" || !normalized.data) return { mediaSrc: saved.src };
  const normalizedBytes = Buffer.from(normalized.data, "base64");
  const hash = inputSha256(normalizedBytes);
  if (normalized.sha256 !== hash) return { mediaSrc: saved.src };
  fs.writeFileSync(path.join(dir, "normalized.jpg"), normalizedBytes);
  return { mediaSrc: saved.src, normalizedSha256: hash };
}

function templatePartsFrom(dir: string, item: PreparedMaterial) {
  return templateMaterialPartDescriptorsFromData({
    name: item.attachment.name,
    derivative: item.derivative,
    designSourceMarkdown: fs.readFileSync(path.join(dir, "design-source.md"), "utf8"),
    designSourceJson: JSON.parse(fs.readFileSync(path.join(dir, "design-source.json"), "utf8")) as Rec,
  });
}

function materialReceipt(item: PreparedMaterial, image: ImageMedia, media: readonly unknown[], designHashes: Rec): Rec {
  const { attachment, meta } = item;
  return {
    version: 1,
    id: attachment.id,
    name: attachment.name,
    kind: attachment.kind,
    parser: attachment.parser,
    ownerId: typeof meta.ownerId === "string" ? meta.ownerId : undefined,
    originalSha256: attachment.originalSha256,
    derivativeSha256: attachment.derivativeSha256,
    originalBytes: item.originalBytes.length,
    ...(item.convertedBytes ? { convertedSha256: inputSha256(item.convertedBytes) } : {}),
    ...(item.raster ? { rasterSha256: inputSha256(item.raster.bytes) } : {}),
    ...(image.mediaSrc ? { mediaSrc: image.mediaSrc } : {}),
    ...(image.normalizedSha256 ? { normalizedSha256: image.normalizedSha256 } : {}),
    ...(media.length ? { media } : {}),
    ...designHashes,
    materializedAt: new Date().toISOString(),
  };
}

function writeMaterialFiles(dir: string, item: PreparedMaterial): { projectBytes: Buffer; ext: string } {
  fs.mkdirSync(dir, { recursive: true });
  const projectBytes = item.raster?.bytes ?? item.originalBytes;
  const ext = item.raster?.extension ?? materialExtension(item);
  fs.writeFileSync(path.join(dir, `original${ext}`), projectBytes);
  fs.writeFileSync(path.join(dir, "derivative.json"), item.derivativeBytes);
  if (item.convertedBytes)
    writeConvertedPackage(dir, item.convertedBytes, convertedTargetExtension(item.derivative) ?? "");
  return { projectBytes, ext };
}

function documentPageImages(dir: string, item: PreparedMaterial): { pages: number[] } | undefined {
  if (item.attachment.kind !== "document") return undefined;
  const pages = item.renderedPages ?? [];
  writeRenderedPages(dir, pages);
  return pages.length ? { pages: pages.map((page) => page.index).sort((a, b) => a - b) } : undefined;
}

type MaterializedOne = { readonly entry: Rec; readonly attachment: EditorAttachment };

function materializeOne(projectRoot: string, materialsRoot: string, item: PreparedMaterial): MaterializedOne {
  const { attachment, derivative, logoBytes } = item;
  const dir = assertContainedChildDir(materialsRoot, attachment.id);
  const { projectBytes, ext } = writeMaterialFiles(dir, item);
  const imageMedia: ImageMedia =
    attachment.kind === "image" ? writeImageMedia(projectRoot, dir, item, projectBytes, ext) : {};
  const pageImages = documentPageImages(dir, item);
  const media = writeTemplateAssets(dir, projectRoot, attachment.id, item.templateAssets ?? []);
  const designSource =
    attachment.kind === "deck-template"
      ? writeTemplateDesignSource(dir, derivative, projectRoot, attachment.id, logoBytes, media)
      : undefined;
  const parts = materialPartsFor(item, designSource ? templatePartsFrom(dir, item) : undefined);
  const designHashes = designSource ?? {};
  const mediaSrc = designSource?.mediaSrc ?? imageMedia.mediaSrc;
  const receipt = materialReceipt(
    item,
    { mediaSrc, normalizedSha256: imageMedia.normalizedSha256 },
    media,
    designHashes,
  );
  fs.writeFileSync(path.join(dir, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  const entry: Rec = {
    id: attachment.id,
    name: attachment.name,
    kind: attachment.kind,
    summaryZh: attachment.summaryZh,
    ...(mediaSrc ? { mediaSrc } : {}),
    needsVision: attachment.needsVision || media.some((row) => row.role === "template-photo"),
    parser: attachment.parser,
    sha256: attachment.originalSha256,
    parts,
    ...(media.length ? { media } : {}),
    ...(pageImages ? { pageImages } : {}),
  };
  return { entry, attachment: { ...attachment, ...designHashes, ...(mediaSrc ? { mediaSrc } : {}), parts } };
}

const MATERIALS_BOUNDARY_ERR = "项目资料目录超出项目边界或包含符号链接，拒绝写入或清理资料";

function lstatOrMissing(target: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return fail(MATERIALS_BOUNDARY_ERR);
  }
}

function realpathOrFail(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return fail(MATERIALS_BOUNDARY_ERR);
  }
}

/** 严格校验 `_agent` 与 `_agent/materials` 位于项目真实根目录内且不包含符号链接或非目录节点。 */
function assertContainedMaterialsRoot(projectRoot: string, materialsRoot: string, requireExists = false): string {
  const projectResolved = path.resolve(projectRoot);
  const projectReal = realpathOrFail(projectResolved);
  const rel = path.relative(projectResolved, path.resolve(materialsRoot));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) fail(MATERIALS_BOUNDARY_ERR);
  let cursor = projectReal;
  let exists = true;
  for (const segment of rel.split(path.sep)) {
    cursor = path.join(cursor, segment);
    const stat = lstatOrMissing(cursor);
    if (!stat) {
      exists = false;
      break;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail(MATERIALS_BOUNDARY_ERR);
  }
  const expectedReal = path.join(projectReal, rel);
  if (!exists) return requireExists ? fail(MATERIALS_BOUNDARY_ERR) : expectedReal;
  const materialsReal = realpathOrFail(cursor);
  const prefix = projectReal.endsWith(path.sep) ? projectReal : projectReal + path.sep;
  if (!materialsReal.startsWith(prefix) || materialsReal !== expectedReal) fail(MATERIALS_BOUNDARY_ERR);
  return materialsReal;
}

function assertContainedChildDir(containedRoot: string, id: string): string {
  const dir = path.resolve(containedRoot, id);
  if (!dir.startsWith(containedRoot + path.sep)) fail(MATERIALS_BOUNDARY_ERR);
  const stat = lstatOrMissing(dir);
  if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) fail(MATERIALS_BOUNDARY_ERR);
  return dir;
}

function supersededIdsFor(byId: ReadonlyMap<string, Rec>, item: PreparedMaterial): readonly string[] {
  const { id, kind, originalSha256 } = item.attachment;
  if (!originalSha256) return [];
  const stale: string[] = [];
  for (const [existingId, existing] of byId.entries()) {
    if (existingId !== id && existing.sha256 === originalSha256 && existing.kind === kind) stale.push(existingId);
  }
  return stale;
}

function stringIds(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim())
        .filter(Boolean)
    : [];
}

/** 递归继承被替换旧条目的 `supersededIds`（支持 A -> B -> C 多代替换链），去重并排除当前 ID。 */
function collectSupersededLineage(
  byId: ReadonlyMap<string, Rec>,
  item: PreparedMaterial,
  staleIds: readonly string[],
): readonly string[] {
  const { id, kind, originalSha256 } = item.attachment;
  const lineage = new Set<string>();
  const priorSelf = byId.get(id);
  if (priorSelf && priorSelf.sha256 === originalSha256 && priorSelf.kind === kind) {
    for (const prev of stringIds(priorSelf.supersededIds)) lineage.add(prev);
  }
  for (const staleId of staleIds) {
    for (const prev of stringIds(byId.get(staleId)?.supersededIds)) lineage.add(prev);
    lineage.add(staleId);
  }
  lineage.delete(id);
  return [...lineage];
}

const SAFE_MATERIAL_ID = /^[A-Za-z0-9._\u4e00-\u9fff-]+$/;
const isSafeMaterialId = (id: string): boolean =>
  id.length > 0 && id.length <= 300 && id !== "." && id !== ".." && !id.includes("..") && SAFE_MATERIAL_ID.test(id);

function removeSupersededDirs(projectRoot: string, materialsRoot: string, supersededIds: ReadonlySet<string>): void {
  if (!supersededIds.size) return;
  const rootReal = assertContainedMaterialsRoot(projectRoot, materialsRoot);
  if (!fs.existsSync(rootReal)) return;
  for (const id of supersededIds) {
    if (!isSafeMaterialId(id)) continue;
    const dir = path.resolve(rootReal, id);
    if (!dir.startsWith(rootReal + path.sep)) continue;
    try {
      const stat = fs.lstatSync(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(path.dirname(dir)) !== rootReal) continue;
    } catch {
      continue;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function writeSessionMaterials(
  projectRoot: string,
  prepared: readonly PreparedMaterial[],
): readonly EditorAttachment[] {
  const projectResolved = path.resolve(projectRoot);
  const materialsRoot = path.join(projectResolved, "_agent", "materials");
  if (!lstatOrMissing(projectResolved)) {
    if (!prepared.length) return [];
    fs.mkdirSync(projectResolved, { recursive: true });
  }
  assertContainedMaterialsRoot(projectResolved, materialsRoot);
  if (!prepared.length) return [];
  fs.mkdirSync(materialsRoot, { recursive: true });
  const containedRoot = assertContainedMaterialsRoot(projectResolved, materialsRoot, true);
  const byId = new Map<string, Rec>();
  for (const entry of readMaterialsManifest(projectResolved).materials) {
    if (typeof entry.id === "string") byId.set(entry.id, entry);
  }
  const materialized: EditorAttachment[] = [];
  const supersededIds = new Set<string>();
  for (const item of prepared) {
    const staleIds = supersededIdsFor(byId, item);
    const lineage = collectSupersededLineage(byId, item, staleIds);
    const one = materializeOne(projectResolved, containedRoot, item);
    const entry = lineage.length ? { ...one.entry, supersededIds: lineage } : one.entry;
    for (const staleId of staleIds) {
      byId.delete(staleId);
      supersededIds.add(staleId);
    }
    byId.set(item.attachment.id, entry);
    supersededIds.delete(item.attachment.id);
    materialized.push(one.attachment);
  }
  const manifestPath = path.join(containedRoot, "manifest.json");
  const manifestStat = lstatOrMissing(manifestPath);
  if (manifestStat && (manifestStat.isSymbolicLink() || !manifestStat.isFile())) fail(MATERIALS_BOUNDARY_ERR);
  fs.writeFileSync(manifestPath, `${JSON.stringify({ version: 1, materials: [...byId.values()] }, null, 2)}\n`);
  removeSupersededDirs(projectResolved, materialsRoot, supersededIds);
  return materialized;
}

/** Verify the selected store records against their on-disk receipts. */
export function verifySessionMaterials(
  dataRoot: string,
  attachments: readonly EditorAttachment[],
  principal?: string,
): PreparedMaterial[] {
  return prepareSessionMaterials(attachmentsStoreDir(dataRoot), attachments, principal);
}

/** Verify the selected store records and copy them into a project in one step. */
export function materializeSessionAttachments(
  projectRoot: string,
  dataRoot: string,
  attachments: readonly EditorAttachment[],
  principal?: string,
): readonly EditorAttachment[] {
  if (!attachments.length) return attachments;
  return writeSessionMaterials(
    projectRoot,
    prepareSessionMaterials(attachmentsStoreDir(dataRoot), attachments, principal),
  );
}
