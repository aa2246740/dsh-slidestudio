import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { buildCatalogDto, EXPECTED_VISUAL_FILES, loadReferenceCatalog, resolveRepoRoot } from "./catalog.js";
import {
  buildDesignSystemDirectory,
  canonicalDesignSystemId,
  designSystemSelectionRows,
  loadDesignSystemCards,
} from "./design-system-cards.js";
import { createPresentationRun } from "./run.js";

const repoRoot = resolveRepoRoot();
const cards = loadDesignSystemCards(repoRoot);

async function listing(t: TestContext, args: Record<string, unknown>) {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "design-cards-"));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  const run = createPresentationRun({ repoRoot });
  const handle = await run.open({
    projectRoot,
    sessionId: "design-cards",
    editorBaseUrl: "",
    brief: "风格卡验收",
    design: { kind: "self-directed" },
    provider: { providerId: "test", modelId: "test" },
  });
  return run.execute(
    { name: "list_references", args },
    { ...handle, abortSignal: new AbortController().signal, toolCallId: "cards" },
  );
}

describe("design-system directory", () => {
  it("lists each canonical clean-room pack once with zero duplicate entries", () => {
    assert.equal(cards.length, EXPECTED_VISUAL_FILES);
    const ids = cards.map((card) => card.id);
    assert.equal(new Set(ids).size, ids.length);
    const atelier = cards.find((card) => card.id === "consulting/atelier-mineral-daylight")!;
    assert.equal(atelier.sourceId, "openkimi:reference/design_system/consulting/atelier-mineral-daylight/design.md");
    assert.equal(canonicalDesignSystemId(cards, "atelier"), "consulting/atelier-mineral-daylight");
    assert.equal(canonicalDesignSystemId(cards, "meridian"), "academic/oxford-meridian-defense");
    assert.equal(canonicalDesignSystemId(cards, "verdigris"), "work/verdigris-ledger-monthly");
    assert.equal(
      canonicalDesignSystemId(cards, "extra/swiss-monochrome-manifesto"),
      "extra/swiss-monochrome-manifesto",
    );
    assert.equal(buildDesignSystemDirectory(repoRoot), cards);
  });

  it("gives every pack a compact card with palette, tone and best fit taken from its source", () => {
    for (const card of cards) {
      assert.ok(card.palette.length >= 3 && card.palette.length <= 5, card.id);
      for (const hex of card.palette) assert.match(hex, /^#[0-9A-F]{6}$/);
      assert.ok(card.tone.length > 10 && card.tone.length <= 80, `${card.id} tone`);
      assert.ok(card.fit.length > 10 && card.fit.length <= 64, `${card.id} fit`);
      assert.ok(card.card.length <= 220, `${card.id} card is ${card.card.length} chars`);
      assert.equal(card.card.includes("\n"), false);
      assert.ok(card.card.startsWith(card.palette.join(" ")));
    }
    const atelier = cards.find((card) => card.id === "consulting/atelier-mineral-daylight")!;
    assert.deepEqual(atelier.palette.slice(0, 2), ["#FCFBF9", "#F8F7F4"]);
    assert.ok(atelier.tone.length > 20);
  });

  it("maps every catalog style and visual preview to exactly one card", () => {
    for (const style of buildCatalogDto(repoRoot).styles) {
      assert.ok(canonicalDesignSystemId(cards, style.id), style.id);
    }
    for (const visual of loadReferenceCatalog(repoRoot).visuals) {
      assert.ok(canonicalDesignSystemId(cards, visual.designSystemId ?? ""), visual.sourceId);
    }
  });
});

describe("list_references design-system cards", () => {
  it('kind:"design" returns every canonical pack once within 16 KiB', async (t) => {
    const result = await listing(t, { kind: "design" });
    const rows = result.payload.designSystems as ReturnType<typeof designSystemSelectionRows>;
    assert.equal(rows.length, EXPECTED_VISUAL_FILES);
    assert.equal(result.payload.sources, undefined);
    const bytes = Buffer.byteLength(JSON.stringify(result), "utf8");
    t.diagnostic(`kind:design receipt ${bytes} bytes for ${rows.length} packs`);
    assert.ok(bytes <= 16 * 1024, `${bytes} bytes`);
    for (const row of rows)
      assert.deepEqual(
        Object.keys(row).sort(),
        row.aliases ? ["aliases", "card", "id", "sourceId"] : ["card", "id", "sourceId"],
      );
    const filtered = await listing(t, { kind: "design", family: "finance", tag: "ledger" });
    assert.deepEqual(
      (filtered.payload.designSystems as { id: string }[]).map((row) => row.id),
      ["finance/obsidian-gold-ledger"],
    );
  });

  it("adds deduplicated cards to a family listing without changing its rows", async (t) => {
    const academic = await listing(t, { family: "academic" });
    assert.equal((academic.payload.sources as unknown[]).length, 4, "design.md + preview rows are unchanged");
    assert.equal((academic.payload.designSystems as unknown[]).length, 2, "each pack appears once");
    const industry = await listing(t, { family: "industry" });
    assert.equal((industry.payload.sources as unknown[]).length, 6, "3 design.md + 3 preview rows");
    assert.equal((industry.payload.designSystems as unknown[]).length, 3, "each industry pack appears once");
  });
});
