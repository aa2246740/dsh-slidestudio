/**
 * Cached chart data reader. It deliberately reads only cached OOXML values;
 * workbook relationships are metadata and are never opened or fetched.
 */
import { attrOf, childElements, descendantsOf, firstOf, localNameOf, textOf } from "./ooxml.mjs";
import { gradientsOf, resolveColor } from "./pptx-colors.mjs";
import { MaterialRejection } from "../zip-guard.mjs";

/** @typedef {import("./ooxml.mjs").DomNode} Node */
/** @typedef {{colors:Record<string,string|null>}} Theme */
/** @typedef {{remaining: number, remainingTextBytes: number}} ChartCellBudget */
/** @typedef {{cacheRemaining: number, fileBudget?: ChartCellBudget}} ChartTextTracker */

/** @type {Record<string,string>} */
const TYPE_BY_ELEMENT = {
  barChart: "bar",
  lineChart: "line",
  pieChart: "pie",
  areaChart: "area",
  radarChart: "radar",
  doughnutChart: "doughnut",
  scatterChart: "scatter",
};
export const MAX_CACHE_POINTS = 100_000;
export const MAX_FILE_CHART_CELLS = 500_000;
export const MAX_CHART_TEXT_BYTES = 512 * 1024;
export const MAX_FILE_CHART_TEXT_BYTES = 2 * 1024 * 1024;
const CACHE_LIMIT_MESSAGE = "图表缓存数据超出安全限制，无法读取；请减少图表数据后重新导出";

/**
 * Shared cumulative chart-cache cell and text-byte budget for all charts inside one file.
 * @param {number} [limit]
 * @param {number} [textBytesLimit]
 * @returns {ChartCellBudget}
 */
export function createChartCellBudget(limit = MAX_FILE_CHART_CELLS, textBytesLimit = MAX_FILE_CHART_TEXT_BYTES) {
  return { remaining: limit, remainingTextBytes: textBytesLimit };
}

/**
 * Map each `<c:valAx>` id to `"primary"` or `"secondary"` when a plot area
 * defines two or more value axes. Right/top axes take `"secondary"` when
 * paired with a left/bottom axis; otherwise declaration order breaks ties.
 * @param {Node} plotArea
 * @returns {Map<string, "primary" | "secondary">}
 */
function valueAxisRoles(plotArea) {
  const axes = childElements(plotArea)
    .filter((node) => localNameOf(node) === "valAx")
    .map((node) => {
      const axIdNode = firstOf(node, "axId");
      const axPosNode = firstOf(node, "axPos");
      return {
        id: axIdNode ? attrOf(axIdNode, "val") : null,
        pos: axPosNode ? attrOf(axPosNode, "val") : null,
      };
    })
    .filter((axis) => Boolean(axis.id));
  /** @type {Map<string, "primary" | "secondary">} */
  const roles = new Map();
  if (axes.length < 2) return roles;
  const usePosition =
    axes.some((axis) => axis.pos === "l" || axis.pos === "b") &&
    axes.some((axis) => axis.pos === "r" || axis.pos === "t");
  axes.forEach((axis, index) => {
    if (!axis.id) return;
    const role = usePosition
      ? axis.pos === "r" || axis.pos === "t"
        ? "secondary"
        : "primary"
      : index === 0
        ? "primary"
        : "secondary";
    roles.set(axis.id, role);
  });
  return roles;
}

/**
 * Read chart parts into a safe, serializable description. A Word/Excel chart
 * carries no slide: `slide` is then null and `box` is null too (CAP-33).
 * @param {Node} root
 * @param {{chartId:string,slide:number|null,box:[number,number,number,number]|null,
 *   external:boolean,theme:Theme,map:Record<string,string>,cellBudget?:ChartCellBudget}} context
 */
export function readChart(root, context) {
  const plotArea = descendantsOf(root, "plotArea")[0] ?? root;
  const valAxisRoles = valueAxisRoles(plotArea);
  const groups = childElements(plotArea)
    .map((node) => ({ node, name: localNameOf(node) }))
    .filter(({ name }) => Object.hasOwn(TYPE_BY_ELEMENT, name))
    .map(({ node, name }) => {
      const type = TYPE_BY_ELEMENT[name] ?? "unknown";
      const groupingNode = firstOf(node, "grouping");
      const grouping = groupingNode ? attrOf(groupingNode, "val") : null;
      const directionNode = type === "bar" ? firstOf(node, "barDir") : null;
      const rawDirection = directionNode ? attrOf(directionNode, "val") : null;
      const axis = childElements(node)
        .filter((child) => localNameOf(child) === "axId")
        .map((child) => attrOf(child, "val"))
        .map((id) => (id ? valAxisRoles.get(id) : undefined))
        .find(Boolean);
      return {
        node,
        type,
        grouping,
        ...(axis ? { axis } : {}),
        ...(rawDirection ? { direction: rawDirection === "col" ? "column" : rawDirection } : {}),
      };
    });
  const distinctTypes = new Set(groups.map((group) => group.type));
  const type = distinctTypes.size > 1 ? "combination" : (groups[0]?.type ?? "unknown");
  const combo =
    type === "combination"
      ? groups.map(({ type: groupType, grouping, direction }) => ({
          type: groupType,
          grouping,
          ...(direction ? { direction } : {}),
        }))
      : [];
  const singleDirection = type === "bar" ? groups[0]?.direction : undefined;
  const grouping = groups.find((group) => group.grouping !== null)?.grouping ?? null;
  const textTracker = { cacheRemaining: MAX_CHART_TEXT_BYTES, fileBudget: context.cellBudget };
  const title = titleOf(root, textTracker);
  const series = groups
    .flatMap((group) =>
      descendantsOf(group.node, "ser").map((ser) =>
        seriesOf(ser, group.node, context.theme, context.map, {
          chartType: type === "combination" ? group.type : undefined,
          axis: group.axis,
          cellBudget: context.cellBudget,
          textTracker,
        }),
      ),
    )
    .map((series, index) => ({ series, index }))
    // c:idx identifies a series; c:order controls its position across plot groups.
    .sort((a, b) => (a.series.order ?? a.index) - (b.series.order ?? b.index) || a.index - b.index)
    .map(({ series }) => series);

  return {
    chartId: context.chartId,
    slide: context.slide,
    box: context.box,
    type,
    grouping,
    combo,
    series,
    ...(singleDirection ? { direction: singleDirection } : {}),
    ...(title ? { title } : {}),
    external: context.external,
  };
}

/**
 * @param {Node} series @param {Node} group @param {Theme} theme @param {Record<string,string>} map
 * @param {{chartType?: string, axis?: "primary" | "secondary", cellBudget?: ChartCellBudget, textTracker: ChartTextTracker}} meta
 */
function seriesOf(series, group, theme, map, meta) {
  const tx = firstOf(series, "tx");
  const name = tx ? nameOf(tx, meta.textTracker) : null;
  const family = localNameOf(group);
  const scatter = family === "scatterChart";
  const cat = firstOf(series, scatter ? "xVal" : "cat");
  const val = firstOf(series, scatter ? "yVal" : "val");
  const categories = cat ? cachedValues(cat, meta.cellBudget, meta.textTracker) : { values: [] };
  const values = val ? cachedValues(val, meta.cellBudget, meta.textTracker) : { values: [] };
  const orderNode = firstOf(series, "order");
  const rawOrder = orderNode ? attrOf(orderNode, "val") : null;
  const order = rawOrder?.trim() ? Number(rawOrder) : Number.NaN;
  const { color, gradient } = seriesPaintOf(series, group, theme, map);
  return {
    name,
    categories: categories.values,
    values: values.values,
    numFmt: numberFormatOf(val, values.formatCode, meta.textTracker),
    ...(meta.chartType ? { chartType: meta.chartType } : {}),
    ...(meta.axis ? { axis: meta.axis } : {}),
    ...(scatter ? { xNumFmt: numberFormatOf(cat, categories.formatCode, meta.textTracker) } : {}),
    ...(Number.isSafeInteger(order) && order >= 0 ? { order } : {}),
    ...(color ? { color } : {}),
    ...(gradient ? { gradient } : {}),
  };
}

/**
 * Line-like series (line, scatter, unfilled radar) take their colour from the outline.
 * @param {Node} series @param {Node} group @param {Theme} theme @param {Record<string,string>} map
 */
function seriesPaintOf(series, group, theme, map) {
  const family = localNameOf(group);
  const radarStyle = firstOf(group, "radarStyle");
  const linePaint =
    family === "lineChart" ||
    family === "scatterChart" ||
    (family === "radarChart" && (!radarStyle || attrOf(radarStyle, "val") !== "filled"));
  const spPr = firstOf(series, "spPr") ?? series;
  const paint = linePaint ? (firstOf(spPr, "ln") ?? spPr) : spPr;
  const fill = paint && firstOf(paint, "solidFill");
  const colorNode =
    fill && childElements(fill).find((node) => ["srgbClr", "schemeClr", "sysClr"].includes(localNameOf(node)));
  const color = colorNode ? resolveColor(colorNode, theme, map)?.hex : undefined;
  const gradient = paint && firstOf(paint, "gradFill") ? gradientsOf(paint, theme, map)[0] : undefined;
  return { color, gradient };
}

/** @param {Node|null} container @param {string|null|undefined} formatCode @param {ChartTextTracker} tracker */
function numberFormatOf(container, formatCode, tracker) {
  const attrFmt =
    container &&
    descendantsOf(container, "numFmt")
      .map((node) => attrOf(node, "formatCode"))
      .find(Boolean);
  return attrFmt ? chargeString(tracker, attrFmt) : (formatCode ?? null);
}

/** @param {Node[]} points @returns {{point:Node,index:number}[]} */
function indexPoints(points) {
  let nextIndex = 0;
  return points.map((point) => {
    const rawIndex = attrOf(point, "idx");
    const index = rawIndex === null ? nextIndex : Number(rawIndex);
    nextIndex = Number.isSafeInteger(index) && index >= 0 ? index + 1 : nextIndex;
    return { point, index };
  });
}

/** Reject excess raw `<c:pt>` nodes before indexing or allocating arrays. @param {number} rawPointCount @param {ChartCellBudget | undefined} cellBudget */
function assertRawPointCount(rawPointCount, cellBudget) {
  if (rawPointCount > MAX_CACHE_POINTS || (cellBudget && rawPointCount > cellBudget.remaining)) {
    throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
  }
}

/** Charge UTF-8 string bytes against both the per-cache cap and optional per-file budget. @param {ChartTextTracker} tracker @param {number} bytes */
function chargeTextBytes(tracker, bytes) {
  if (bytes <= 0) return;
  if (bytes > tracker.cacheRemaining) {
    throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
  }
  if (tracker.fileBudget) {
    if (bytes > tracker.fileBudget.remainingTextBytes) {
      throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
    }
    tracker.fileBudget.remainingTextBytes -= bytes;
  }
  tracker.cacheRemaining -= bytes;
}

/** @param {ChartTextTracker} tracker @param {string} text */
function chargeString(tracker, text) {
  if (text) chargeTextBytes(tracker, Buffer.byteLength(text, "utf8"));
  return text;
}

/** @param {Node[]} nodes @param {ChartTextTracker} tracker */
function joinTracked(nodes, tracker) {
  let out = "";
  for (const node of nodes) {
    const chunk = node.textContent ?? "";
    if (!chunk) continue;
    chargeTextBytes(tracker, Buffer.byteLength(chunk, "utf8"));
    out += chunk;
  }
  return out;
}

/**
 * Enforce per-cache (`max(levels × length, rawPointCount)`) and cumulative per-file cell caps before allocating dense arrays.
 * @param {number} levelCount @param {number} length @param {ChartCellBudget | undefined} cellBudget @param {number} [rawPointCount]
 */
function reserveCacheCells(levelCount, length, cellBudget, rawPointCount = 0) {
  const cells = Math.max(length, 1) * levelCount;
  const charged = Math.max(cells, rawPointCount);
  if (
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > MAX_CACHE_POINTS ||
    !Number.isSafeInteger(cells) ||
    charged > MAX_CACHE_POINTS
  ) {
    throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
  }
  if (cellBudget) {
    if (charged > cellBudget.remaining) {
      throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
    }
    cellBudget.remaining -= charged;
  }
}

/** @param {Node} cache @param {{point:Node,index:number}[]} indexedPoints @param {number} [levelCount] @param {ChartCellBudget | undefined} [cellBudget] @param {number} [rawPointCount] */
function validatedCacheLength(
  cache,
  indexedPoints,
  levelCount = 1,
  cellBudget = undefined,
  rawPointCount = indexedPoints.length,
) {
  const maximumIndex = indexedPoints.reduce(
    (max, entry) => (Number.isSafeInteger(entry.index) && entry.index >= 0 ? Math.max(max, entry.index) : max),
    -1,
  );
  const countNode = firstOf(cache, "ptCount");
  const countValue = countNode ? attrOf(countNode, "val") : null;
  const declaredCount = countValue === null ? Number.NaN : Number(countValue);
  const validDeclared = Number.isSafeInteger(declaredCount) && declaredCount >= 0;
  if ((validDeclared && declaredCount > MAX_CACHE_POINTS) || maximumIndex >= MAX_CACHE_POINTS) {
    throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
  }
  const length = validDeclared ? Math.max(declaredCount, maximumIndex + 1) : maximumIndex + 1;
  reserveCacheCells(levelCount, length, cellBudget, rawPointCount);
  return length;
}

/** @param {{point:Node,index:number}[]} indexedPoints @param {number} length @param {boolean} numeric @param {ChartCellBudget | undefined} [cellBudget] @returns {(string|number|null)[]} */
function fillIndexedValues(indexedPoints, length, numeric, cellBudget = undefined) {
  /** @type {(string|number|null)[]} */
  const values = Array.from({ length }, () => null);
  /** @type {ChartTextTracker} */
  const textTracker = { cacheRemaining: MAX_CHART_TEXT_BYTES, fileBudget: cellBudget };
  for (const { point, index } of indexedPoints) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= length) continue;
    const raw = firstOf(point, "v")?.textContent ?? "";
    const value = numeric ? numericValue(raw) : raw;
    if (typeof value === "string") chargeTextBytes(textTracker, Buffer.byteLength(value, "utf8"));
    values[index] = value;
  }
  return values;
}

/**
 * Preserve omitted `<c:pt>` (`undefined`) vs explicit empty `<c:pt><c:v/></c:pt>` (`""`) for multi-level group resets.
 * @param {{point:Node,index:number}[]} indexedPoints @param {number} length @param {ChartCellBudget | undefined} cellBudget @param {{bytes: number}} rawState @returns {(string|undefined)[]}
 */
function fillExplicitStrings(indexedPoints, length, cellBudget, rawState) {
  /** @type {(string|undefined)[]} */
  const values = new Array(length);
  for (const { point, index } of indexedPoints) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= length) continue;
    const text = firstOf(point, "v")?.textContent ?? "";
    rawState.bytes += Buffer.byteLength(text, "utf8");
    if (rawState.bytes > MAX_CHART_TEXT_BYTES || (cellBudget && rawState.bytes > cellBudget.remainingTextBytes)) {
      throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
    }
    values[index] = text;
  }
  return values;
}

/**
 * Expand multi-level carried group prefixes while enforcing per-cache and per-file UTF-8 byte caps before each joined string is allocated.
 * @param {(string|undefined)[][]} rawRows @param {number} length @param {ChartCellBudget | undefined} cellBudget @param {number} rawBytes @returns {(string|null)[]}
 */
function expandMultiLevelValues(rawRows, length, cellBudget, rawBytes) {
  const levelCount = rawRows.length;
  /** @type {(string|null)[]} */
  const active = Array.from({ length: levelCount }, () => null);
  /** @type {(string|null)[]} */
  const values = Array.from({ length }, () => null);
  /** @type {ChartTextTracker} */
  const textTracker = { cacheRemaining: MAX_CHART_TEXT_BYTES, fileBudget: cellBudget };
  let outputBytes = 0;
  for (let idx = 0; idx < length; idx += 1) {
    for (let lvl = levelCount - 1; lvl >= 1; lvl -= 1) {
      const explicit = rawRows[lvl]?.[idx];
      if (explicit === undefined) continue;
      active[lvl] = explicit.trim() !== "" ? explicit : null;
      for (let inner = lvl - 1; inner >= 1; inner -= 1) active[inner] = null;
    }
    if (!rawRows.some((row) => row[idx] !== undefined)) continue;
    /** @type {string[]} */
    const parts = [];
    for (let lvl = levelCount - 1; lvl >= 1; lvl -= 1) {
      const carried = active[lvl];
      if (carried !== null && carried !== undefined) parts.push(carried);
    }
    const leaf = rawRows[0]?.[idx];
    if (leaf !== undefined && leaf.trim() !== "") parts.push(leaf);
    if (!parts.length) continue;
    const joinedBytes = parts.reduce((sum, part, i) => sum + Buffer.byteLength(part, "utf8") + (i > 0 ? 3 : 0), 0);
    chargeTextBytes(textTracker, joinedBytes);
    outputBytes += joinedBytes;
    values[idx] = parts.join(" / ");
  }
  if (rawBytes > outputBytes) chargeTextBytes(textTracker, rawBytes - outputBytes);
  return values;
}

/**
 * OOXML multi-level string caches (`<c:multiLvlStrCache>`) store levels innermost (0) to outermost (L-1).
 * @param {Node} cache @param {ChartCellBudget | undefined} [cellBudget] @returns {{values:(string|number|null)[],formatCode?:string|null}}
 */
function multiLevelCachedValues(cache, cellBudget) {
  const levels = childElements(cache).filter((node) => localNameOf(node) === "lvl");
  if (!levels.length) return { values: [] };
  if (levels.length > MAX_CACHE_POINTS) {
    throw new MaterialRejection("archive-limit", CACHE_LIMIT_MESSAGE);
  }
  /** @type {Node[][]} */
  const rawPointsPerLevel = [];
  let rawPointCount = 0;
  for (const lvl of levels) {
    const points = descendantsOf(lvl, "pt");
    rawPointCount += points.length;
    assertRawPointCount(rawPointCount, cellBudget);
    rawPointsPerLevel.push(points);
  }
  const indexedPerLevel = rawPointsPerLevel.map(indexPoints);
  const length = validatedCacheLength(cache, indexedPerLevel.flat(), levels.length, cellBudget, rawPointCount);
  if (levels.length === 1) {
    return { values: fillIndexedValues(indexedPerLevel[0] ?? [], length, false, cellBudget), formatCode: null };
  }
  const rawState = { bytes: 0 };
  const rawRows = indexedPerLevel.map((indexed) => fillExplicitStrings(indexed, length, cellBudget, rawState));
  return { values: expandMultiLevelValues(rawRows, length, cellBudget, rawState.bytes), formatCode: null };
}

/**
 * Cached point arrays are index-addressed in OOXML. Keep sparse values explicit as nulls.
 * @param {Node} container @param {ChartCellBudget | undefined} cellBudget @param {ChartTextTracker} textTracker @returns {{values:(string|number|null)[],formatCode?:string|null}}
 */
function cachedValues(container, cellBudget, textTracker) {
  const reference = childElements(container).find((node) =>
    ["strRef", "numRef", "strLit", "numLit", "multiLvlStrRef"].includes(localNameOf(node)),
  );
  if (!reference) return { values: [] };
  const referenceName = localNameOf(reference);
  if (referenceName === "multiLvlStrRef") {
    const multiCache = childElements(reference).find((node) => localNameOf(node) === "multiLvlStrCache");
    return multiCache ? multiLevelCachedValues(multiCache, cellBudget) : { values: [] };
  }
  const cache = ["strLit", "numLit"].includes(referenceName)
    ? reference
    : childElements(reference).find((node) => ["strCache", "numCache", "strLit", "numLit"].includes(localNameOf(node)));
  if (!cache) return { values: [] };
  const numeric = ["numCache", "numLit"].includes(localNameOf(cache));
  const rawPoints = descendantsOf(cache, "pt");
  assertRawPointCount(rawPoints.length, cellBudget);
  const indexedPoints = indexPoints(rawPoints);
  const length = validatedCacheLength(cache, indexedPoints, 1, cellBudget, rawPoints.length);
  const values = fillIndexedValues(indexedPoints, length, numeric, cellBudget);
  const rawFormatCode = firstOf(cache, "formatCode")?.textContent ?? null;
  const formatCode = rawFormatCode ? chargeString(textTracker, rawFormatCode) : rawFormatCode;
  return { values, formatCode };
}

/** @param {string} value @returns {number|string} */
function numericValue(value) {
  const parsed = Number(value);
  return value.trim() !== "" && Number.isFinite(parsed) ? parsed : value;
}

/** @param {Node} tx @param {ChartTextTracker} tracker */
function nameOf(tx, tracker) {
  const cache = descendantsOf(tx, "strCache")[0] ?? descendantsOf(tx, "strLit")[0];
  const cachedName = cache && firstCacheValue(cache);
  if (cachedName?.length) return chargeString(tracker, String(cachedName[0] ?? ""));
  const value = descendantsOf(tx, "v")[0];
  if (value) return chargeString(tracker, value.textContent ?? "");
  return joinTracked(descendantsOf(tx, "t"), tracker) || null;
}

/** @param {Node} cache */
function firstCacheValue(cache) {
  const point = descendantsOf(cache, "pt")[0];
  const value = point && firstOf(point, "v");
  return value ? [value.textContent ?? ""] : [];
}

/** @param {Node} root @param {ChartTextTracker} tracker */
function titleOf(root, tracker) {
  const title = descendantsOf(root, "title")[0];
  if (!title) return null;
  const rich = joinTracked(descendantsOf(title, "t"), tracker);
  if (rich) return rich;
  const cached = joinTracked(descendantsOf(title, "v"), tracker);
  if (cached) return cached;
  const fallback = textOf(title);
  return fallback ? chargeString(tracker, fallback) : null;
}
