import fs from "node:fs";
import path from "node:path";
import { convertedOriginOf } from "./delivery-converted.js";
import { queriedMaterialIds } from "./delivery-queries.js";
import { provenanceDesignSource } from "./design-authority.js";
import { materialChunkCount } from "./material-content.js";
import { hasOfficeCharts, OFFICE_CHARTS_PART } from "./material-office-charts.js";
import {
  MATERIALS_MANIFEST_REL,
  readMaterialsManifest,
  verifyMaterial,
  type MaterialKind,
  type MaterialManifestEntry,
  type VerifiedMaterial,
} from "./material-pack.js";
import { PDF_TABLES_PART } from "./material-pdf-tables.js";
import { PALETTE_PART } from "./palette-source.js";
import { type MaterialChunkFact, type RunLedgerV1 } from "./run-ledger.js";
import { readUserColors } from "./user-colors.js";
import {
  chunkKeyOf,
  pageCoverage,
  type DeliveryMaterialProvenance,
  type DeliveryProvenance,
} from "./delivery-provenance.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function documentOf(derivative: unknown): Record<string, unknown> {
  return isRecord(derivative) && isRecord(derivative.document) ? derivative.document : {};
}

function defaultPartForKind(kind: MaterialKind): string {
  if (kind === "document") return "document";
  if (kind === "deck-template") return "design";
  if (kind === "text") return "text";
  return "";
}

function measuredPartChunkCount(material: VerifiedMaterial | undefined, partName: string): number {
  if (!material) return 0;
  try {
    const count = materialChunkCount(material, partName);
    return Number.isSafeInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

function addDocumentImplicitParts(byPart: Map<string, number>, material: VerifiedMaterial | undefined): void {
  if (!material || material.kind !== "document") return;
  if (!byPart.has("document")) {
    const docChunks = measuredPartChunkCount(material, "document");
    if (docChunks > 0) byPart.set("document", docChunks);
  }
  if (hasOfficeCharts(material) && !byPart.has(OFFICE_CHARTS_PART)) {
    const chartChunks = measuredPartChunkCount(material, OFFICE_CHARTS_PART);
    if (chartChunks > 0) byPart.set(OFFICE_CHARTS_PART, chartChunks);
  }
  const doc = documentOf(material.derivative);
  if (Array.isArray(doc.tables) && doc.tables.length > 0 && !byPart.has(PDF_TABLES_PART)) {
    const tableChunks = measuredPartChunkCount(material, PDF_TABLES_PART);
    if (tableChunks > 0) byPart.set(PDF_TABLES_PART, tableChunks);
  }
}

function addUnreadManifestParts(
  byPart: Map<string, number>,
  manifestParts: readonly Record<string, unknown>[],
  readNamedParts: ReadonlySet<string>,
  material: VerifiedMaterial | undefined,
): void {
  for (const part of manifestParts) {
    const name = typeof part.part === "string" ? part.part : "";
    if (!name || name === PALETTE_PART || byPart.has(name)) continue;
    const measured = measuredPartChunkCount(material, name);
    if (measured > 0) {
      byPart.set(name, measured);
    } else if (!material && byPart.size > 0 && !readNamedParts.has(name)) {
      byPart.set(name, 1);
    }
  }
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function mergeManifestCounts(byPart: Map<string, number>, manifestParts: readonly Record<string, unknown>[]): void {
  for (const part of manifestParts) {
    const name = typeof part.part === "string" ? part.part : "";
    if (!name || name === PALETTE_PART) continue;
    const count = positiveInt(part.chunkCount ?? part.chunks);
    if (count !== undefined) byPart.set(name, Math.max(byPart.get(name) ?? 0, count));
  }
}

function mergeFactCounts(byPart: Map<string, number>, facts: readonly MaterialChunkFact[], defaultPart: string): void {
  for (const fact of facts) {
    if (typeof fact.chunkCount !== "number" || !Number.isSafeInteger(fact.chunkCount) || fact.chunkCount < 0) continue;
    const partKey = typeof fact.part === "string" && fact.part.length > 0 ? fact.part : defaultPart;
    byPart.set(partKey, Math.max(byPart.get(partKey) ?? 0, fact.chunkCount));
  }
}

function totalChunkCount(
  facts: readonly MaterialChunkFact[],
  manifestParts: readonly Record<string, unknown>[],
  kind: MaterialKind,
  material: VerifiedMaterial | undefined,
): number | null {
  if (!facts.length) return null;
  const byPart = new Map<string, number>();
  const defaultPart = defaultPartForKind(kind);
  const readNamedParts = new Set(
    facts.map((fact) => fact.part).filter((part): part is string => typeof part === "string" && part.length > 0),
  );
  if (kind !== "table" && (readNamedParts.size > 0 || defaultPart !== "")) {
    mergeManifestCounts(byPart, manifestParts);
  }
  mergeFactCounts(byPart, facts, defaultPart);
  if (kind !== "table") addUnreadManifestParts(byPart, manifestParts, readNamedParts, material);
  addDocumentImplicitParts(byPart, material);
  if (!byPart.size) return null;
  let total = 0;
  for (const count of byPart.values()) total += count;
  return total;
}

function canonicalChunkKey(fact: MaterialChunkFact, kind: MaterialKind): string {
  const part = typeof fact.part === "string" && fact.part.length > 0 ? fact.part : defaultPartForKind(kind);
  return chunkKeyOf(part === fact.part ? fact : { ...fact, part });
}

function tableReadBreakdown(
  kind: MaterialKind,
  facts: readonly MaterialChunkFact[],
): { rowWindowsRead: number; chartChunksRead: number } | undefined {
  if (kind !== "table" || !facts.length) return undefined;
  const chartChunksRead = new Set(
    facts.filter((fact) => fact.part === OFFICE_CHARTS_PART).map((fact) => canonicalChunkKey(fact, kind)),
  ).size;
  if (chartChunksRead === 0) return undefined;
  const rowWindowsRead = new Set(
    facts.filter((fact) => fact.part !== OFFICE_CHARTS_PART).map((fact) => canonicalChunkKey(fact, kind)),
  ).size;
  return { rowWindowsRead, chartChunksRead };
}

function collectMaterialFacts(ledger: RunLedgerV1): Map<string, MaterialChunkFact[]> {
  const factsByMaterial = new Map<string, MaterialChunkFact[]>();
  for (const fact of ledger.facts) {
    // Palette reads measure colours; they are not reading coverage of the material's content.
    if (fact.type !== "material.chunk-returned" || fact.part === PALETTE_PART) continue;
    const list = factsByMaterial.get(fact.materialId) ?? [];
    list.push(fact);
    factsByMaterial.set(fact.materialId, list);
  }
  return factsByMaterial;
}

/** 读取 manifest.json 中每个活跃条目显式声明的 `supersededIds`（遵循首条目优先去重）。 */
function readManifestSupersededIds(root: string): ReadonlyMap<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(root, MATERIALS_MANIFEST_REL), "utf8")) as unknown;
  } catch {
    return result;
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.materials)) return result;
  const seen = new Set<string>();
  for (const raw of parsed.materials) {
    if (!isRecord(raw) || typeof raw.id !== "string") continue;
    const id = raw.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (!Array.isArray(raw.supersededIds)) continue;
    const ids = [
      ...new Set(raw.supersededIds.filter((v): v is string => typeof v === "string").map((v) => v.trim())),
    ].filter((v) => v.length > 0 && v !== id);
    if (ids.length) result.set(id, ids);
  }
  return result;
}

/** 显式血缘优先：将活跃条目声明的非活跃 `supersededIds` 历史阅读归属给该条目并标记已认领。 */
function claimExplicitSupersededFacts(
  manifest: readonly MaterialManifestEntry[],
  manifestIds: ReadonlySet<string>,
  supersededIdsByEntry: ReadonlyMap<string, readonly string[]>,
  factsByMaterial: ReadonlyMap<string, readonly MaterialChunkFact[]>,
): { resolved: Map<string, MaterialChunkFact[]>; claimedOldIds: Set<string> } {
  const resolved = new Map<string, MaterialChunkFact[]>();
  const claimedOldIds = new Set<string>();
  for (const entry of manifest) {
    const oldIds = supersededIdsByEntry.get(entry.id);
    if (!oldIds?.length) continue;
    const list: MaterialChunkFact[] = [];
    for (const oldId of oldIds) {
      if (manifestIds.has(oldId) || claimedOldIds.has(oldId)) continue;
      claimedOldIds.add(oldId);
      const oldFacts = factsByMaterial.get(oldId);
      if (oldFacts?.length) list.push(...oldFacts);
    }
    if (list.length) resolved.set(entry.id, list);
  }
  return { resolved, claimedOldIds };
}

/** 无歧义旧版回退：仅当未被认领的非活跃旧阅读按 SHA 恰好只匹配唯一一个活跃条目时才归属。 */
function attachUniqueShaFallback(
  manifest: readonly MaterialManifestEntry[],
  manifestIds: ReadonlySet<string>,
  factsByMaterial: ReadonlyMap<string, readonly MaterialChunkFact[]>,
  claimedOldIds: ReadonlySet<string>,
  resolved: Map<string, MaterialChunkFact[]>,
): void {
  const activeCountBySha = new Map<string, number>();
  for (const entry of manifest) {
    if (entry.sha256) activeCountBySha.set(entry.sha256, (activeCountBySha.get(entry.sha256) ?? 0) + 1);
  }
  const uniqueActiveBySha = new Map<string, string>();
  for (const entry of manifest) {
    if (entry.sha256 && activeCountBySha.get(entry.sha256) === 1) uniqueActiveBySha.set(entry.sha256, entry.id);
  }
  for (const [materialId, facts] of factsByMaterial.entries()) {
    if (manifestIds.has(materialId) || claimedOldIds.has(materialId)) continue;
    for (const fact of facts) {
      const targetId = fact.materialSha256 ? uniqueActiveBySha.get(fact.materialSha256) : undefined;
      if (!targetId) continue;
      const list = resolved.get(targetId) ?? [];
      list.push(fact);
      resolved.set(targetId, list);
    }
  }
}

export function materialEntries(
  root: string,
  ledger: RunLedgerV1,
  adoptedSourceIds: readonly string[],
): readonly DeliveryMaterialProvenance[] {
  const manifest = readMaterialsManifest(root);
  const manifestIds = new Set(manifest.map((entry) => entry.id));
  const factsByMaterial = collectMaterialFacts(ledger);
  const supersededIdsByEntry = readManifestSupersededIds(root);
  const { resolved: supersededByEntry, claimedOldIds } = claimExplicitSupersededFacts(
    manifest,
    manifestIds,
    supersededIdsByEntry,
    factsByMaterial,
  );
  attachUniqueShaFallback(manifest, manifestIds, factsByMaterial, claimedOldIds, supersededByEntry);
  const queried = queriedMaterialIds(ledger);
  return manifest.map((entry) => {
    const directFacts = factsByMaterial.get(entry.id) ?? [];
    const supersededFacts = supersededByEntry.get(entry.id) ?? [];
    const facts = supersededFacts.length ? [...directFacts, ...supersededFacts] : directFacts;
    const chunksRead = new Set(facts.map((fact) => canonicalChunkKey(fact, entry.kind))).size;
    let material: ReturnType<typeof verifyMaterial> | undefined;
    try {
      material = verifyMaterial(root, entry.id);
    } catch {
      material = undefined;
    }
    const chunkCount = totalChunkCount(facts, entry.parts, entry.kind, material);
    const tableBreakdown = tableReadBreakdown(entry.kind, facts);
    const document = documentOf(material?.derivative);
    const rawPages = Array.isArray(document.pages) ? document.pages : [];
    const lowTextRecords = rawPages.map((page) => (isRecord(page) ? page : {})).filter((page) => page.lowText === true);
    const lowTextPages = lowTextRecords
      .map((page) => page.index)
      .filter((index): index is number => typeof index === "number");
    const imagePages = lowTextRecords
      .filter((page) => page.hasImage === true)
      .map((page) => page.index)
      .filter((index): index is number => typeof index === "number");
    const blankPages = lowTextRecords
      .filter((page) => page.hasImage === false)
      .map((page) => page.index)
      .filter((index): index is number => typeof index === "number");
    const use: string[] = [];
    if (chunksRead > 0) use.push("content");
    if (document.styleProfile !== undefined) use.push("style-hint");
    if (adoptedSourceIds.includes(`material:${entry.id}`)) use.push("design-source");
    if (queried.has(entry.id)) use.push("computed");
    return {
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      chunksRead,
      chunkCount,
      ...(tableBreakdown ?? {}),
      pagesCovered: material ? pageCoverage(material, facts) : null,
      lowTextPages,
      ...(imagePages.length ? { imagePages } : {}),
      ...(blankPages.length ? { blankPages } : {}),
      use,
      ...(typeof document.pageCount === "number" ? { pagesTotal: document.pageCount } : {}),
      ...convertedOriginOf(material?.derivative),
    };
  });
}

export function designSection(root: string): DeliveryProvenance["design"] {
  let runtime: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, "_agent", "runtime.json"), "utf8")) as unknown;
    if (isRecord(parsed)) runtime = parsed;
  } catch {
    // Legacy or missing runtime: the design section stays empty.
  }
  const { designSystemId, hubDesignSystemId, authority } = provenanceDesignSource(root);
  const adoptedSourceIds = Array.isArray(runtime.adoptedSourceIds)
    ? runtime.adoptedSourceIds.filter((value): value is string => typeof value === "string")
    : [];
  const designAspects = Array.isArray(runtime.designAspects)
    ? runtime.designAspects.flatMap((value) => {
        if (!isRecord(value) || typeof value.source !== "string" || !Array.isArray(value.aspects)) {
          return [];
        }
        return [
          {
            source: value.source,
            aspects: value.aspects.filter((aspect): aspect is string => typeof aspect === "string"),
          },
        ];
      })
    : isRecord(runtime.designAspects)
      ? Object.entries(runtime.designAspects).flatMap(([source, aspects]) =>
          Array.isArray(aspects)
            ? [
                {
                  source,
                  aspects: aspects.filter((aspect): aspect is string => typeof aspect === "string"),
                },
              ]
            : [],
        )
      : [];
  return {
    stylePriority: authority
      ? designSystemId
        ? "hub-pack"
        : "attachments"
      : designSystemId
        ? "hub-pack"
        : adoptedSourceIds.length
          ? "attachments"
          : "agent",
    designSystemId,
    ...(authority ? { designAuthority: authority, hubDesignSystemId } : {}),
    adoptedSourceIds,
    designAspects,
    userColors: readUserColors(root),
    components: [],
    styleHintsUsed: [],
  };
}
