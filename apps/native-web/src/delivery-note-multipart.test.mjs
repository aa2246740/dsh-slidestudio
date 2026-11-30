import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  buildSystemDeliveryNote,
  cleanupScratchRoots,
  projectCopy,
  provenanceFixture,
  writeMetadata,
} from "./delivery-note-test-fixture.mjs";

afterEach(cleanupScratchRoots);

describe("delivery note provenance: multi-part & mixed-part read status", () => {
  it("reports partial progress for docx with unread charts instead of 已读完全部 1 段", () => {
    const projectRoot = projectCopy("24-page");
    writeMetadata(
      projectRoot,
      "delivery-provenance.v1.json",
      provenanceFixture({
        materials: [
          {
            id: "report-docx",
            name: "季度复盘.docx",
            kind: "document",
            chunksRead: 1,
            chunkCount: 2,
            pagesCovered: null,
            lowTextPages: [],
            use: ["content"],
          },
        ],
      }),
    );
    const lines = buildSystemDeliveryNote({ projectRoot }).lines;
    assert.ok(lines.includes("参考资料：季度复盘.docx — 已读取 1/2 段。"), lines.join("\n"));
  });

  it("reports 6-part template progress accurately when mixed with a legacy unnamed read", () => {
    const projectRoot = projectCopy("24-page");
    writeMetadata(
      projectRoot,
      "delivery-provenance.v1.json",
      provenanceFixture({
        materials: [
          {
            id: "tpl-pptx",
            name: "模板底稿.pptx",
            kind: "deck-template",
            chunksRead: 4,
            chunkCount: 6,
            pagesCovered: null,
            lowTextPages: [],
            use: ["content"],
          },
        ],
      }),
    );
    const lines = buildSystemDeliveryNote({ projectRoot }).lines;
    assert.ok(lines.includes("参考资料：模板底稿.pptx — 已读取 4/6 段。"), lines.join("\n"));
  });

  it("distinguishes table row windows and embedded chart chunks while preserving pure row-window wording", () => {
    const projectRoot = projectCopy("24-page");
    writeMetadata(
      projectRoot,
      "delivery-provenance.v1.json",
      provenanceFixture({
        materials: [
          {
            id: "xlsx-mixed",
            name: "经营台账.xlsx",
            kind: "table",
            chunksRead: 3,
            chunkCount: 2,
            rowWindowsRead: 2,
            chartChunksRead: 1,
            pagesCovered: null,
            lowTextPages: [],
            use: ["content"],
          },
          {
            id: "xlsx-charts-only",
            name: "图表汇总.xlsx",
            kind: "table",
            chunksRead: 1,
            chunkCount: 1,
            rowWindowsRead: 0,
            chartChunksRead: 1,
            pagesCovered: null,
            lowTextPages: [],
            use: ["content"],
          },
          {
            id: "csv-legacy",
            name: "原始明细.csv",
            kind: "table",
            chunksRead: 2,
            chunkCount: null,
            pagesCovered: null,
            lowTextPages: [],
            use: ["content"],
          },
        ],
      }),
    );
    const lines = buildSystemDeliveryNote({ projectRoot }).lines;
    assert.ok(lines.includes("参考资料：经营台账.xlsx — 已读取 2 个行区间、1 段图表。"), lines.join("\n"));
    assert.ok(lines.includes("参考资料：图表汇总.xlsx — 已读取 1 段图表。"), lines.join("\n"));
    assert.ok(lines.includes("参考资料：原始明细.csv — 已读取 2 个行区间。"), lines.join("\n"));
  });
});
