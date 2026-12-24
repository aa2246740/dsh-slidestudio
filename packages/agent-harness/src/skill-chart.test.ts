import assert from "node:assert/strict";
import { it } from "node:test";
import type { ChartElement } from "@open-slidestudio/pptd-v2";
import { parseSkillPage } from "./skill-pages.js";

it("keeps chart levels, per-series styling and numeric bounds in compose_deck", () => {
  const categoryLevels = [
    ["North", "North"],
    ["Q1", "Q2"],
  ];
  const axis = { yMin: 0, yMax: 4, secondaryYMin: -1, secondaryYMax: 1 };
  const page = parseSkillPage({
    id: "chart",
    elements: [
      {
        elementType: "chart",
        bounds: [30, 30, 600, 360],
        data: {
          cols: ["Quarter", "Units", "Rate"],
          rows: [
            ["Q1", 2, 0.4],
            ["Q2", 3, 0.7],
          ],
          categoryLevels,
        },
        series: [
          { type: "bar", name: "Units", pointColors: ["#111111", "#222222"] },
          {
            type: "line",
            name: "Rate",
            axis: "secondary",
            formatCode: "0.0%",
            lineStyle: "dashed",
            labelColor: "#333333",
          },
        ],
        axis,
        title: { text: "Q1 & Q2", color: "#111111" },
        gapWidth: 0,
        legend: { position: "bottom" },
      },
    ],
  });
  const chart = page?.elements[0] as ChartElement;
  assert.deepEqual(chart.data.categoryLevels, categoryLevels);
  assert.deepEqual(chart.axis, axis);
  assert.deepEqual(chart.title, { text: "Q1 & Q2", color: "#111111" });
  assert.equal(chart.gapWidth, 0);
  assert.deepEqual(chart.legend, { position: "bottom" });
  assert.deepEqual(chart.series[0]?.pointColors, ["#111111", "#222222"]);
  assert.equal(chart.series[1]?.lineStyle, "dashed");
  assert.equal(chart.series[1]?.labelColor, "#333333");
  assert.equal(chart.series[1]?.formatCode, "0.0%");
});
