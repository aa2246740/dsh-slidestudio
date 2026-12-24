import fs from "node:fs";
import path from "node:path";

type PageData = {
  title?: string;
  summary?: string;
  materialIds?: string[];
  metrics?: string[];
  notes?: string;
};

export type PageDataIndex = { version: 1; period?: string; pages: Record<string, PageData> };

const MAX_BYTES = 256 * 1024;
const textFields = ["title", "summary", "notes"];
const listFields = ["materialIds", "metrics"];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pageData(value: unknown): value is PageData {
  return (
    record(value) &&
    Object.entries(value).every(([key, field]) => {
      if (textFields.includes(key)) return typeof field === "string";
      return (
        listFields.includes(key) &&
        Array.isArray(field) &&
        field.every((item) => typeof item === "string" && item.trim().length > 0)
      );
    })
  );
}

function validIndex(value: unknown): value is PageDataIndex {
  return (
    record(value) &&
    value.version === 1 &&
    Object.keys(value).every((key) => ["version", "period", "pages"].includes(key)) &&
    (value.period === undefined || typeof value.period === "string") &&
    record(value.pages) &&
    Object.entries(value.pages).every(([id, data]) => Boolean(id.trim()) && pageData(data))
  );
}

/** Optional, untrusted lookup hints. A broken index must never prevent a turn. */
export function readPageDataIndex(projectRoot: string): PageDataIndex | null {
  try {
    const agent = path.join(projectRoot, "_agent");
    const file = path.join(agent, "page-data-index.v1.json");
    if (!fs.lstatSync(projectRoot).isDirectory() || !fs.lstatSync(agent).isDirectory()) return null;
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const current = fs.fstatSync(fd);
      if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size) return null;
      const bytes = Buffer.alloc(stat.size + 1);
      if (fs.readSync(fd, bytes) !== stat.size) return null;
      const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, stat.size)));
      return validIndex(data) ? data : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function formatPageDataContext(index: PageDataIndex | null, pageId: string): string {
  if (!index || !Object.hasOwn(index.pages, pageId)) return "";
  const page = index.pages[pageId];
  if (!page) return "";
  const fields = [
    ["期间", index.period],
    ["标题", page.title],
    ["materialIds", page.materialIds?.join("、")],
    ["指标", page.metrics?.join("、")],
    ["摘要", page.summary],
    ["备注", page.notes],
  ] as const;
  return fields
    .flatMap(([name, value]) => (value ? [`${name}：${JSON.stringify(value.slice(0, 600))}`] : []))
    .join("\n")
    .slice(0, 4000);
}
