import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { readPageDataIndex, formatPageDataContext } from "./index.js";

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "page-index-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const agent = path.join(root, "_agent");
  fs.mkdirSync(agent);
  return { root, agent, file: path.join(agent, "page-data-index.v1.json") };
}

test("only the requested page contributes bounded, single-line lookup fields", (t) => {
  const { root, file } = fixture(t);
  const page = {
    title: "趋势",
    summary: "同比\n变化",
    notes: "长".repeat(8000),
    materialIds: ["m1", "m2"],
    metrics: ["收入"],
  };
  const data = {
    version: 1,
    period: "2026-11",
    pages: { analysis: page, "2": { title: "other" } },
  };
  fs.writeFileSync(file, JSON.stringify(data));
  const index = readPageDataIndex(root);
  assert.deepEqual(index, data);
  const context = formatPageDataContext(index, "analysis");
  for (const value of ["趋势", "同比\\n变化", "2026-11", "收入", "m1", "m2"]) assert.ok(context.includes(value));
  assert.ok(context.length <= 4000);
  assert.doesNotMatch(context, /other/);
  assert.equal(formatPageDataContext(index, "toString"), "");
  assert.equal(formatPageDataContext(null, "analysis"), "");
});

test("rejects missing, malformed, oversized and mixed-validity indexes as a whole", (t) => {
  const { root, file } = fixture(t);
  assert.equal(readPageDataIndex(root), null);
  for (const value of [
    "{",
    " ".repeat(256 * 1024) + '{"version":1,"pages":{}}',
    ...[
      { version: 2, pages: {} },
      { version: 1, pages: [] },
      { version: 1, pages: {}, period: 3 },
      ...[null, [], { notes: false }, { metrics: ["x", 1] }, { materialIds: "id" }, { unknown: "" }].map((bad) => ({
        version: 1,
        pages: { ok: {}, bad },
      })),
    ].map((item) => JSON.stringify(item)),
  ]) {
    fs.writeFileSync(file, value);
    assert.equal(readPageDataIndex(root), null);
  }
});

test("never follows a symbolic link at the root, agent or file boundary", (t) => {
  const { root, file, agent } = fixture(t);
  const target = path.join(root, "valid");
  fs.writeFileSync(target, '{"version":1,"pages":{}}');
  fs.symlinkSync(target, file);
  assert.equal(readPageDataIndex(root), null);
  fs.unlinkSync(file);
  fs.renameSync(target, file);
  fs.symlinkSync(root, target);
  assert.equal(readPageDataIndex(target), null);
  fs.renameSync(agent, agent + "-real");
  fs.symlinkSync(agent + "-real", agent);
  assert.equal(readPageDataIndex(root), null);
});
