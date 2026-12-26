import assert from "node:assert/strict";
import test from "node:test";
import { canonicalWritePageIssues, canonicalEditElementsIssues } from "./write-page-schema.js";

const base = (elementType: string, extra: Record<string, unknown>) => ({
  elementId: `${elementType}-1`,
  elementType,
  bounds: [10, 20, 300, 120],
  ...extra,
});

test("write_page and edit_elements enforce accessibility types on each element kind", () => {
  const elements = [
    base("image", { src: "media/p.png", alt: "Team", decorative: false }),
    base("icon", { iconName: "fas:star", alt: "Star", decorative: true }),
    base("table", { columnWidths: [1], rows: [[{ text: "Q1" }]], caption: "2026", headerRow: false }),
    base("chart", {
      data: { cols: ["Year", "A"], rows: [["Q1", 1]] },
      series: [{ type: "bar", name: "A" }],
      description: "Q1",
    }),
  ];
  for (const element of elements) {
    const validate = (value: unknown) => [
      canonicalWritePageIssues({ id: "p1", elements: [value] }),
      canonicalEditElementsIssues({ pageId: "p1", expectedPageSha256: "a".repeat(64), elements: [value] }),
    ];
    assert.deepEqual(validate(element), [[], []]);
    for (const key of ["alt", "decorative", "caption", "headerRow", "description"]) {
      const invalid = key === "headerRow" || key === "decorative" ? "false" : 42;
      for (const issues of validate({ ...element, [key]: invalid })) {
        assert.ok(
          issues.some((issue) => issue.includes(key)),
          issues.join("; "),
        );
      }
    }
  }
});
