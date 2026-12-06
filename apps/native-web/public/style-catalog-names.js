/**
 *  Style-pack display names shared by the Hub picker and the editor's restored style-priority hint, so one pack always reads under the same name.
 */

/** @typedef {Readonly<{label?: string, title?: string}>} NamedStyle */

/** Hub display names; the catalog's label is the fallback.
 * @type {Readonly<Record<string, string>>} */
export const STYLE_NAME_TABLE = {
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

export const STYLE_NAMES = new Map(Object.entries(STYLE_NAME_TABLE));

/** One display-name rule for every surface that names a style pack.
 * @param {string} styleId @param {NamedStyle|undefined} style */
export function styleDisplayName(styleId, style) {
  return STYLE_NAMES.get(styleId) || style?.label || style?.title || styleId;
}
