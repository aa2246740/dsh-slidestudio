import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { verifyMaterial } from "@open-slidestudio/presentation-run";
import { acquireProjectLease, attachmentsStoreDir } from "@open-slidestudio/slides-tools";
import { createSlidesMcpServer } from "./server.js";
import { SessionClient, tempDir, toolData } from "./testkit.js";

const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const PDF = Buffer.from("%PDF-1.7\nfixture document\n");
const DOCX = Buffer.from("PK\x03\x04fixture document");
const TEST_EDITOR = { kind: "editor-human", ownerId: "editor-human:office-test" } as const;

function storeAttachment(dataRoot: string, id: string, name: string, bytes: Buffer) {
  const dir = attachmentsStoreDir(dataRoot);
  const storeId = sha(dir);
  const originalSha256 = sha(bytes);
  const parser = path.extname(name) === ".pdf" ? "pdf-unpdf-v1" : "docx-v1";
  const summary = { zh: "测试资料" };
  const derivative = JSON.stringify({
    schema: "material-derivative/v1",
    materialId: id,
    kind: "document",
    status: "ok",
    parser: { id: parser },
    source: { extension: path.extname(name), sha256: originalSha256 },
    summary,
    document: { markdown: "Quarterly results", chars: 17, pageCount: 1 },
  });
  const derivativeSha256 = sha(derivative);
  const size = bytes.length;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id), bytes);
  fs.writeFileSync(path.join(dir, `${id}.derivative.json`), derivative);
  fs.writeFileSync(
    path.join(dir, `${id}.meta.json`),
    JSON.stringify({ id, name, storeId, size, originalSha256, derivativeSha256 }),
  );
  const publicRecord = { id, name, size, kind: "document", status: "parsed", parser, summary, needsVision: false };
  return {
    publicRecord,
    receipt: { ...publicRecord, bytes: size, storeId, originalSha256, derivativeSha256 },
  };
}

async function fixture(t: TestContext, input: { name: string; bytes: Buffer; takeLease?: boolean; tamper?: boolean }) {
  const dataRoot = tempDir("office-data");
  const importRoot = tempDir("office-import");
  const outside = tempDir("office-outside");
  const id = "receipt-1";
  const file = path.join(importRoot, input.name);
  fs.writeFileSync(file, input.bytes);
  fs.writeFileSync(path.join(outside, input.name), input.bytes);
  fs.symlinkSync(path.join(outside, input.name), path.join(importRoot, "escape.pdf"));
  const { publicRecord, receipt } = storeAttachment(dataRoot, id, input.name, input.bytes);
  const calls: string[] = [];
  let projectRoot = "";
  const http = createServer(async (req, res) => {
    try {
      calls.push(`${req.method} ${req.url}`);
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/attachments/upload") {
        assert.equal(req.method, "POST");
        assert.equal(req.headers["content-type"], "application/octet-stream");
        assert.equal(req.headers["x-attachment-name"], encodeURIComponent(input.name));
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.deepEqual(Buffer.concat(chunks), input.bytes);
        if (input.takeLease) assert.ok(acquireProjectLease(projectRoot, TEST_EDITOR).ok);
        res.end(JSON.stringify(publicRecord));
      } else if (req.url === `/api/attachments/${id}`) {
        if (input.tamper) {
          fs.appendFileSync(path.join(attachmentsStoreDir(dataRoot), `${id}.derivative.json`), " ");
        }
        res.end(JSON.stringify(receipt));
      } else res.writeHead(404).end("{}");
    } catch (error) {
      res.writeHead(500).end(JSON.stringify({ error: String(error) }));
    }
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const local = http.address();
  assert.ok(local && typeof local === "object");
  const server = createSlidesMcpServer({
    dataRoot,
    editorBaseUrl: `http://127.0.0.1:${local.port}`,
    allowedImportRoots: [importRoot],
  });
  t.after(async () => {
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await server.closeAll();
    for (const root of [dataRoot, importRoot, outside]) fs.rmSync(root, { recursive: true, force: true });
  });
  const c = new SessionClient(server.createSession());
  assert.equal(toolData(await c.call("open_project")).outcome, "created");
  projectRoot = c.session.state.binding?.projectRoot ?? "";
  assert.ok(projectRoot);
  return { c, projectRoot, file, id, calls, escape: path.join(importRoot, "escape.pdf") };
}

for (const input of [
  { name: "季度 复盘.pdf", bytes: PDF },
  { name: "Brief Δ.docx", bytes: DOCX },
]) {
  test(`Office bridge uploads ${path.extname(input.name)}, validates its receipt and materializes the original`, async (t) => {
    const { c, projectRoot, file, id, calls } = await fixture(t, input);
    const imported = await c.call("import_material", { path: file, name: "Reference" });
    assert.equal(imported.isError, undefined, JSON.stringify(imported));
    assert.equal(toolData(imported).materialId, id);
    assert.deepEqual(calls, ["POST /api/attachments/upload", `GET /api/attachments/${id}`]);
    const material = verifyMaterial(projectRoot, id);
    assert.equal(material.name, "Reference");
    assert.deepEqual(material.originalBytes, input.bytes);
  });
}

test("Office bridge refuses an escaped path before upload and rechecks a lease preempted during upload", async (t) => {
  const { c, projectRoot, file, escape, calls } = await fixture(t, { name: "report.pdf", bytes: PDF, takeLease: true });
  assert.equal(toolData(await c.call("import_material", { path: escape })).error, "import_path_outside_roots");
  assert.deepEqual(calls, []);
  const denied = await c.call("import_material", { path: file });
  assert.equal(denied.isError, true);
  assert.equal(toolData(denied).error, "lease-preempted-by-editor");
  assert.equal(fs.existsSync(path.join(projectRoot, "_agent/materials")), false);
});

test("Office bridge refuses a stored derivative whose hash changed", async (t) => {
  const { c, projectRoot, file } = await fixture(t, { name: "report.pdf", bytes: PDF, tamper: true });
  const result = await c.call("import_material", { path: file });
  assert.equal(result.isError, true);
  assert.equal(toolData(result).error, "invalid_editor_attachment");
  assert.equal(fs.existsSync(path.join(projectRoot, "_agent/materials")), false);
});

test("Office bridge refuses a non-loopback editor without sending file bytes", async (t) => {
  const dataRoot = tempDir("office-unavailable");
  const file = path.join(dataRoot, "report.pdf");
  fs.writeFileSync(file, PDF);
  const server = createSlidesMcpServer({
    dataRoot,
    editorBaseUrl: "https://example.invalid",
    allowedImportRoots: [dataRoot],
  });
  t.after(async () => {
    await server.closeAll();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  const c = new SessionClient(server.createSession());
  await c.call("open_project");
  const result = await c.call("import_material", { path: file });
  assert.equal(result.isError, true);
  assert.equal(toolData(result).error, "editor_unavailable_for_office_import");
});
