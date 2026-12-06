import fs from "node:fs";
import path from "node:path";
import type { DesignAspect } from "./design-aspects.js";
import { authorityCatalogPackId, readDesignAuthority } from "./design-authority.js";

// Keep these product names aligned with the Hub; a parity test checks the public catalog labels.
const STYLE_NAMES: Readonly<Record<string, string>> = {
  "academic/mochi-bento-workshop": "麻薯便当",
  "academic/oxford-meridian-defense": "牛津经纬",
  "consulting/atelier-mineral-daylight": "晨光原石",
  "consulting/forest-transformation": "深林转型",
  "enterprise/indigo-pulse-board": "靛脉看板",
  "enterprise/slate-executive-strategy": "建筑刊物",
  "extra/swiss-monochrome-manifesto": "瑞士黑白",
  "finance/burgundy-equity-research": "酒红研报",
  "finance/obsidian-gold-ledger": "黑金账本",
  "industry/carbon-ai-keynote": "碳黑光学",
  "industry/steel-smart-manufacturing": "精钢智造",
  "industry/tidal-glow-health": "潮汐微光",
  "promotion/basalt-optics-keynote": "玄石光学",
  "promotion/cobalt-product-launch": "克莱因蓝",
  "work/terracotta-warm-annual": "陶土暖砂",
  "work/verdigris-ledger-monthly": "松青月报",
};

export function stylePackDisplayName(id: string): string {
  return STYLE_NAMES[id] ?? id;
}

/**
 * Structured request/runtime only; attachment or brief wording never grants style authority.
 * A valid current authority replaces the Hub pack; a material authority means no catalog
 * pack governs, and `hub-choice` keeps the original Hub choice.
 */
export function selectedStylePackId(root: string, requested?: string): string | undefined {
  if (requested !== undefined) {
    const explicit = requested.trim();
    return explicit && explicit !== "freestyle" ? explicit : undefined;
  }
  let hub: unknown;
  const file = path.join(root, "_agent", "runtime.json");
  if (fs.existsSync(file)) {
    hub = (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>).designSystemId;
  }
  const hubId = typeof hub === "string" ? hub.trim() : "";
  const reading = readDesignAuthority(root);
  const effective = reading.kind === "valid" ? authorityCatalogPackId(reading.authority, hubId) : hubId;
  return effective && effective !== "freestyle" ? effective : undefined;
}

export function attachmentStylePriorityRefusal(
  packId: string | undefined,
  name: string,
  aspects: readonly DesignAspect[],
): string | undefined {
  if (!packId || !aspects.some((aspect) => ["palette", "fonts", "decorations"].includes(aspect))) {
    return undefined;
  }
  return (
    `你在首页选择了风格「${stylePackDisplayName(packId)}」，配色和字体以该风格为准；` +
    `附件「${name}」可用于 Logo、照片、内容和数据，版式仅作参考。` +
    "若用户明确要求按该附件风格制作，请按用户原话或本轮有效回答声明 designAuthority: material:<id>，并声明对应的视觉用途；不要让用户回首页改设置。"
  );
}
