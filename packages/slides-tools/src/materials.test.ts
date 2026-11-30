import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { persistPresentationRunProvider } from "@open-slidestudio/presentation-run";
import type { SlideToolDefinition } from "./contract.js";
import { ImageCodecUnavailableError, loadImageCodec, setImageCodecLoader } from "./image-codec.js";
import { composeImageOverview } from "./image-overview.js";
import {
  MaterialVerificationError,
  readMaterialsManifest,
  writeSessionMaterials,
  type PreparedMaterial,
} from "./material-store.js";
import { createSlideTools } from "./suite.js";
import { contextFor, makeProject, recordingPresentation, runtimeDeps } from "./testkit.js";

afterEach(() => setImageCodecLoader(undefined));

const missingCodec = () => Promise.reject(new Error("Cannot find module 'sharp'"));

function materialTools(reply: Parameters<typeof recordingPresentation>[0]) {
  const { presentation, calls } = recordingPresentation(reply);
  const byName = new Map<string, SlideToolDefinition>(
    createSlideTools(runtimeDeps(presentation)).map((tool) => [tool.name, tool]),
  );
  return { byName, calls };
}

function visionProject(acceptsImages: boolean): string {
  const root = makeProject([]);
  fs.mkdirSync(path.join(root, "_agent"), { recursive: true });
  fs.writeFileSync(path.join(root, "_agent", "presentation-run.v1.json"), JSON.stringify({ version: 1 }));
  const persisted = persistPresentationRunProvider(root, {
    providerId: "test",
    modelId: "vision-model",
    ready: true,
    modelInputModalities: acceptsImages ? ["text", "image"] : ["text"],
  });
  assert.equal(persisted, true);
  return root;
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

test("view_material returns the picture as a neutral image block and strips raw bytes from data", async () => {
  const root = visionProject(true);
  const { byName, calls } = materialTools((command) =>
    command.name === "view_material"
      ? { payload: { materialId: "img-1", kind: "image", imageBytesBase64: JPEG.toString("base64") } }
      : {},
  );
  const out = await byName.get("view_material")!.execute({ materialId: "img-1" }, contextFor(root));
  assert.equal(out.data.ok, true);
  assert.equal("imageBytesBase64" in (out.data.payload as Record<string, unknown>), false);
  assert.equal(out.content?.length, 1);
  const block = out.content![0]!;
  assert.ok(block.type === "image");
  assert.equal(block.mediaType, "image/jpeg");
  assert.equal(block.name, "img-1.jpg");
  assert.deepEqual(Buffer.from(block.data), JPEG);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["view_material"],
  );
});

test("view_material and record_material_notes refuse a text-only model without calling the domain", async () => {
  const root = visionProject(false);
  const { byName, calls } = materialTools(() => ({}));
  const viewed = await byName.get("view_material")!.execute({ materialId: "img-1" }, contextFor(root));
  assert.equal((viewed.data.payload as Record<string, unknown>).error, "vision_unavailable");
  assert.equal(viewed.content, undefined);
  const noted = await byName
    .get("record_material_notes")!
    .execute({ materialId: "img-1", caption: "封面照片", suggestedUse: "page" }, contextFor(root));
  assert.equal((noted.data.payload as Record<string, unknown>).error, "vision_unavailable");
  assert.deepEqual(calls, []);
});

test("record_material_notes forwards the notes for an image-capable model", async () => {
  const root = visionProject(true);
  const { byName, calls } = materialTools(() => ({ payload: { recorded: true } }));
  const args = { materialId: "img-1", caption: "封面照片", suggestedUse: "page", focus: [0.5, 0.4] };
  const out = await byName.get("record_material_notes")!.execute(args, contextFor(root));
  assert.equal(out.data.ok, true);
  assert.deepEqual(calls, [{ name: "record_material_notes", args }]);
});

test("a host that cannot deliver images fails view_material closed with an explicit reason", async () => {
  const root = visionProject(true);
  const { byName } = materialTools(() => ({
    payload: { materialId: "img-1", kind: "image", imageBytesBase64: JPEG.toString("base64") },
  }));
  await assert.rejects(
    byName.get("view_material")!.execute({ materialId: "img-1" }, { ...contextFor(root), acceptsImageContent: false }),
    /attachments service is not mounted/,
  );
});

test("image-overview degrades to a typed refusal when the image codec is unavailable", async () => {
  setImageCodecLoader(missingCodec);
  await assert.rejects(loadImageCodec(), ImageCodecUnavailableError);
  await assert.rejects(composeImageOverview([{ number: 1, bytes: JPEG }]), ImageCodecUnavailableError);

  const root = visionProject(true);
  const dir = path.join(root, "_agent", "materials", "img-1");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "original.jpg"), JPEG);
  const sha256 = crypto.createHash("sha256").update(JPEG).digest("hex");
  const overviewPlan = {
    kind: "all-images",
    materialId: "all-images",
    name: "全部图片",
    total: 1,
    truncated: false,
    tiles: [{ number: 1, materialId: "img-1", name: "cover.jpg", file: "_agent/materials/img-1/original.jpg", sha256 }],
  };
  const { byName, calls } = materialTools((command) =>
    command.name === "view_material" ? { payload: { overviewPlan } } : {},
  );
  const out = await byName.get("view_material")!.execute({ materialId: "all-images" }, contextFor(root));
  assert.equal(out.data.ok, false);
  assert.equal((out.data.payload as Record<string, unknown>).error, "image_codec_unavailable");
  assert.match(String(out.data.detail), /sharp/);
  assert.equal(out.content, undefined, "no image block is streamed");
  assert.deepEqual(
    calls.map((call) => call.name),
    ["view_material"],
    "the overview is not recorded as viewed",
  );
});

test("a deck-template photo degrades with a Chinese reason when the codec is unavailable", async () => {
  setImageCodecLoader(missingCodec);
  const root = visionProject(true);
  const { byName } = materialTools(() => ({
    payload: { materialId: "tpl-1", kind: "deck-template", imageBytesBase64: JPEG.toString("base64") },
  }));
  const out = await byName.get("view_material")!.execute({ materialId: "tpl-1", mediaId: "photo-1" }, contextFor(root));
  assert.equal(out.data.ok, false);
  assert.equal((out.data.payload as Record<string, unknown>).error, "image_codec_unavailable");
  assert.equal(out.content, undefined);
});

test("list_materials, read_material and query_material are read-only pass-throughs", async () => {
  const root = makeProject([]);
  const { byName, calls } = materialTools(() => ({ payload: { rows: [] } }));
  for (const name of ["list_materials", "read_material", "query_material"]) {
    assert.equal(byName.get(name)!.readOnly, true, name);
  }
  const query = {
    materialId: "sales",
    part: "rows",
    groupBy: ["区域"],
    measures: [{ op: "sum", column: "收入", as: "收入合计" }],
  };
  const out = await byName.get("query_material")!.execute(query, contextFor(root));
  assert.equal(out.data.ok, true);
  assert.deepEqual(calls, [{ name: "query_material", args: query }]);
  assert.equal(fs.existsSync(path.join(root, "_agent", "writer-lease.v1.json")), false);
});

function preparedDocument(id: string, name: string, originalBytes: Buffer, revision?: number): PreparedMaterial {
  const originalSha256 = crypto.createHash("sha256").update(originalBytes).digest("hex");
  const derivative = {
    schema: "material-derivative/v1",
    materialId: id,
    kind: "document",
    source: { name, bytes: originalBytes.length, sha256: originalSha256, extension: ".docx" },
    parser: { id: "docx-ooxml-v1", ...(revision !== undefined ? { revision } : {}), engine: "test" },
    status: "ok",
    truncated: { applied: false },
    warnings: [],
    summary: { zh: `${name} 摘要` },
    document: { blocks: [{ type: "paragraph", text: "正文" }], charts: [] },
  };
  const derivativeBytes = Buffer.from(`${JSON.stringify(derivative, null, 2)}\n`, "utf8");
  const derivativeSha256 = crypto.createHash("sha256").update(derivativeBytes).digest("hex");
  return {
    attachment: {
      id,
      storeId: "store-1",
      name,
      kind: "document",
      parser: "docx-ooxml-v1",
      summaryZh: `${name} 摘要`,
      needsVision: false,
      bytes: originalBytes.length,
      originalSha256,
      derivativeSha256,
    },
    originalBytes,
    derivativeBytes,
    derivative,
    meta: { id, storeId: "store-1", size: originalBytes.length, originalSha256, derivativeSha256 },
  };
}

test("writeSessionMaterials replaces superseded same-SHA entries and cleans old dirs while preserving same-id idempotency", () => {
  const root = makeProject([]);
  const sharedBytes = Buffer.from("identical docx bytes");
  const otherBytes = Buffer.from("unrelated docx bytes");
  writeSessionMaterials(root, [
    preparedDocument("stale-id", "季度报告.docx", sharedBytes, 1),
    preparedDocument("other-id", "其他材料.docx", otherBytes, 2),
  ]);
  assert.equal(fs.existsSync(path.join(root, "_agent", "materials", "stale-id")), true);

  // Re-uploading the exact same bytes under a new id supersedes the stale entry and removes its folder.
  writeSessionMaterials(root, [preparedDocument("fresh-id", "季度报告.docx", sharedBytes, 2)]);
  const afterReplace = readMaterialsManifest(root).materials;
  assert.deepEqual(
    afterReplace.map((entry) => entry.id),
    ["other-id", "fresh-id"],
  );
  assert.equal("supersededIds" in afterReplace[0]!, false);
  assert.deepEqual(afterReplace[1]!.supersededIds, ["stale-id"]);
  assert.equal(fs.existsSync(path.join(root, "_agent", "materials", "stale-id")), false);
  assert.equal(fs.existsSync(path.join(root, "_agent", "materials", "fresh-id")), true);
  assert.equal(fs.existsSync(path.join(root, "_agent", "materials", "other-id")), true);

  // Same-id re-materialization stays idempotent, preserves supersededIds, and keeps the folder intact.
  writeSessionMaterials(root, [preparedDocument("fresh-id", "季度报告.docx", sharedBytes, 2)]);
  const afterIdempotent = readMaterialsManifest(root).materials;
  assert.deepEqual(
    afterIdempotent.map((entry) => entry.id),
    ["other-id", "fresh-id"],
  );
  assert.deepEqual(afterIdempotent[1]!.supersededIds, ["stale-id"]);
  assert.equal(fs.existsSync(path.join(root, "_agent", "materials", "fresh-id")), true);
});

test("writeSessionMaterials inherits multi-generation supersededIds without replacing other same-SHA kinds", () => {
  const root = makeProject([]);
  const sharedBytes = Buffer.from("multi-gen shared bytes");
  const sharedSha = crypto.createHash("sha256").update(sharedBytes).digest("hex");
  const materialsRoot = path.join(root, "_agent", "materials");
  fs.mkdirSync(materialsRoot, { recursive: true });
  fs.writeFileSync(
    path.join(materialsRoot, "manifest.json"),
    JSON.stringify({
      version: 1,
      materials: [
        { id: "active-tpl", name: "模板.pptx", kind: "deck-template", sha256: sharedSha, parts: [] },
        { id: "old-1", name: "报告v1.docx", kind: "document", sha256: sharedSha, parts: [] },
      ],
    }),
  );

  writeSessionMaterials(root, [preparedDocument("old-2", "报告v2.docx", sharedBytes, 2)]);
  const gen2 = new Map(readMaterialsManifest(root).materials.map((entry) => [String(entry.id), entry]));
  assert.equal("supersededIds" in gen2.get("active-tpl")!, false);
  assert.deepEqual(gen2.get("old-2")!.supersededIds, ["old-1"]);

  writeSessionMaterials(root, [preparedDocument("fresh", "报告v3.docx", sharedBytes, 3)]);
  const gen3 = new Map(readMaterialsManifest(root).materials.map((entry) => [String(entry.id), entry]));
  assert.deepEqual([...gen3.keys()], ["active-tpl", "fresh"]);
  assert.equal("supersededIds" in gen3.get("active-tpl")!, false);
  assert.deepEqual(gen3.get("fresh")!.supersededIds, ["old-1", "old-2"]);
});

test("writeSessionMaterials refuses symlinked _agent or _agent/materials and preserves external sentinel files", () => {
  const sharedBytes = Buffer.from("symlink escape payload");
  const sharedSha = crypto.createHash("sha256").update(sharedBytes).digest("hex");

  // Case 1: _agent/materials itself is a symlink pointing outside the project.
  const externalMaterials = fs.mkdtempSync(path.join(os.tmpdir(), "materials-symlink-root-"));
  try {
    const sentinel = path.join(externalMaterials, "sentinel.txt");
    const staleKeep = path.join(externalMaterials, "stale-id", "keep.txt");
    const extManifest = path.join(externalMaterials, "manifest.json");
    const originalManifest = JSON.stringify({
      version: 1,
      materials: [{ id: "stale-id", name: "旧资料.docx", kind: "document", sha256: sharedSha, parts: [] }],
    });
    fs.mkdirSync(path.dirname(staleKeep), { recursive: true });
    fs.writeFileSync(sentinel, "external sentinel");
    fs.writeFileSync(staleKeep, "external old dir must survive");
    fs.writeFileSync(extManifest, originalManifest);

    const root = makeProject([]);
    fs.mkdirSync(path.join(root, "_agent"), { recursive: true });
    fs.symlinkSync(externalMaterials, path.join(root, "_agent", "materials"), "dir");

    assert.throws(
      () => writeSessionMaterials(root, [preparedDocument("fresh-id", "越界写入.docx", sharedBytes, 2)]),
      MaterialVerificationError,
    );
    assert.equal(fs.existsSync(path.join(externalMaterials, "fresh-id")), false);
    assert.equal(fs.readFileSync(sentinel, "utf8"), "external sentinel");
    assert.equal(fs.readFileSync(staleKeep, "utf8"), "external old dir must survive");
    assert.equal(fs.readFileSync(extManifest, "utf8"), originalManifest);
  } finally {
    fs.rmSync(externalMaterials, { recursive: true, force: true });
  }

  // Case 2: _agent itself is a symlink pointing outside the project.
  const externalAgent = fs.mkdtempSync(path.join(os.tmpdir(), "materials-symlink-agent-"));
  try {
    const staleKeep = path.join(externalAgent, "materials", "stale-id", "keep.txt");
    const extManifest = path.join(externalAgent, "materials", "manifest.json");
    const originalManifest = JSON.stringify({
      version: 1,
      materials: [{ id: "stale-id", name: "旧资料.docx", kind: "document", sha256: sharedSha, parts: [] }],
    });
    fs.mkdirSync(path.dirname(staleKeep), { recursive: true });
    fs.writeFileSync(staleKeep, "agent symlink old dir must survive");
    fs.writeFileSync(extManifest, originalManifest);

    const root = makeProject([]);
    fs.symlinkSync(externalAgent, path.join(root, "_agent"), "dir");

    assert.throws(
      () => writeSessionMaterials(root, [preparedDocument("fresh-id", "越界写入.docx", sharedBytes, 2)]),
      MaterialVerificationError,
    );
    assert.equal(fs.existsSync(path.join(externalAgent, "materials", "fresh-id")), false);
    assert.equal(fs.readFileSync(staleKeep, "utf8"), "agent symlink old dir must survive");
    assert.equal(fs.readFileSync(extManifest, "utf8"), originalManifest);
  } finally {
    fs.rmSync(externalAgent, { recursive: true, force: true });
  }

  // Case 3: _agent/materials is a regular file instead of a directory.
  const fileRoot = makeProject([]);
  fs.mkdirSync(path.join(fileRoot, "_agent"), { recursive: true });
  fs.writeFileSync(path.join(fileRoot, "_agent", "materials"), "not a dir");
  assert.throws(
    () => writeSessionMaterials(fileRoot, [preparedDocument("fresh-id", "非目录.docx", sharedBytes, 2)]),
    MaterialVerificationError,
  );
});

test("writeSessionMaterials refuses to remove unsafe superseded IDs or symlinked material dirs", () => {
  const root = makeProject([]);
  const sharedBytes = Buffer.from("shared docx bytes for safety boundary");
  const sharedSha = crypto.createHash("sha256").update(sharedBytes).digest("hex");
  const materialsRoot = path.join(root, "_agent", "materials");
  const outsideDir = path.join(root, "_agent", "outside-victim");
  const symlinkTarget = path.join(root, "_agent", "symlink-victim");
  const symlinkDir = path.join(materialsRoot, "symlink-stale-id");
  const legitStaleDir = path.join(materialsRoot, "legit-stale-id");

  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, "keep.txt"), "must survive");
  fs.mkdirSync(symlinkTarget, { recursive: true });
  fs.writeFileSync(path.join(symlinkTarget, "keep.txt"), "must survive symlink");
  fs.mkdirSync(legitStaleDir, { recursive: true });
  fs.symlinkSync(symlinkTarget, symlinkDir, "dir");

  fs.writeFileSync(
    path.join(materialsRoot, "manifest.json"),
    JSON.stringify({
      version: 1,
      materials: [
        { id: "../outside-victim", name: "traversal.docx", kind: "document", sha256: sharedSha, parts: [] },
        { id: "symlink-stale-id", name: "symlink.docx", kind: "document", sha256: sharedSha, parts: [] },
        { id: "legit-stale-id", name: "legit.docx", kind: "document", sha256: sharedSha, parts: [] },
      ],
    }),
  );

  writeSessionMaterials(root, [preparedDocument("fresh-safe-id", "安全替换.docx", sharedBytes, 2)]);

  assert.equal(fs.existsSync(path.join(outsideDir, "keep.txt")), true);
  assert.equal(fs.existsSync(path.join(symlinkTarget, "keep.txt")), true);
  assert.equal(fs.lstatSync(symlinkDir).isSymbolicLink(), true);
  assert.equal(fs.existsSync(legitStaleDir), false);
  assert.deepEqual(
    readMaterialsManifest(root).materials.map((entry) => entry.id),
    ["fresh-safe-id"],
  );
});
