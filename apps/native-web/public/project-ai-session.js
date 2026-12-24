import { record } from "./generation-data.js";
import { t } from "./i18n.js";

const NO_AI_SESSION_MESSAGE = t("这份文稿没有 AI 对话记录，暂时无法连接助手。仍可手动编辑，请稍后重试。");

/** @param {string} projectPath @param {unknown} modelSelection */
export async function attachProjectSession(projectPath, modelSelection) {
  if (!projectPath) throw new Error(NO_AI_SESSION_MESSAGE);
  const response = await fetch("/slides/sessions/attach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectPath, modelSelection }),
  });
  const result = record(await response.json().catch(() => null));
  if (
    !response.ok ||
    result.ok !== true ||
    result.attached !== true ||
    typeof result.sessionId !== "string" ||
    !result.sessionId.trim()
  ) {
    const detail = response.status !== 404 && typeof result.error === "string" ? result.error : "";
    throw new Error(detail || NO_AI_SESSION_MESSAGE);
  }
  return result.sessionId;
}

/** @param {string} sessionId @param {unknown} body */
export function postEditorTurn(sessionId, body) {
  return fetch(`/slides/sessions/${encodeURIComponent(sessionId)}/turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** @param {string | null | undefined} pagePath */
export function pageIdFromPath(pagePath) {
  return (
    String(pagePath || "")
      .split("/")
      .pop()
      ?.replace(/\.page$/i, "") || ""
  );
}

/** @param {{pageIndex?:number, pagePaths?:readonly string[]} | null} model @param {string[]} selectedIds */
export function pageQuestionContext(model, selectedIds) {
  const index = model?.pageIndex || 0;
  const paths = model?.pagePaths || [];
  const currentPageId = pageIdFromPath(paths[index]);
  const inventory = paths.map((file, i) => `第${i + 1}页：${pageIdFromPath(file)}`).join("；");
  const context = [
    `当前页：第${index + 1}页（${currentPageId}）`,
    selectedIds.length ? `已选元素 ID：${selectedIds.join("、")}` : "",
    inventory,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 3000);
  return { currentPage: index + 1, currentPageId, selectedIds, context };
}
