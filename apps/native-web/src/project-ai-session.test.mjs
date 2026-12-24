import assert from "node:assert/strict";
import { test } from "node:test";
import { pageIdFromPath, pageQuestionContext } from "../public/project-ai-session.js";

test("pageIdFromPath extracts the slide page stem from relative paths", () => {
  assert.equal(pageIdFromPath("pages/summary.page"), "summary");
  assert.equal(pageIdFromPath("intro.page"), "intro");
  assert.equal(pageIdFromPath(null), "");
});

test("pageQuestionContext places the 1-based active slide and selection before the bounded inventory", () => {
  const context = pageQuestionContext(
    {
      pageIndex: 1,
      pagePaths: ["intro.page", "pages/later.page", ...Array(500).fill("next.page")],
    },
    ["a", "b"],
  );
  assert.equal(context.currentPage, 2);
  assert.equal(context.currentPageId, "later");
  assert.deepEqual(context.selectedIds, ["a", "b"]);
  assert.match(context.context, /^当前页：第2页（later）\n已选元素 ID：a、b\n第1页：intro/);
  assert.ok(context.context.length <= 3000);
});
