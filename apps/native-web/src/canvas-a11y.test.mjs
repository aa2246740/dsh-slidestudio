import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import * as chartRuntime from "@open-slidestudio/pptd-v2";
import * as canvas from "@open-slidestudio/canvas-session";
import { a11yCommandAction } from "./a11y-commands.mjs";
import { buildChartFallbackDescription, chartA11y, iconA11y, imageA11y, tableA11y } from "../public/canvas-a11y.js";
import { buildCanvasTable, findTableCell, syncTableSelection } from "../public/table-paint.js";
import { paintCanvasImage } from "../public/canvas-image-paint.js";
import { paintFaIcon, paintIconSvg } from "../public/canvas-element-paint.js";
import { configureChartRuntime, paintChartSvg } from "../public/chart-paint.js";

configureChartRuntime(chartRuntime);

/** @param {string} markup */
function parseSvg(markup) {
  const doc = new JSDOM(`<!doctype html><body>${markup}</body>`).window.document;
  const svg = doc.querySelector("svg");
  assert.ok(svg, "expected <svg> root");
  return svg;
}

test("canvas-a11y helpers compute informative and decorative metadata consistently", () => {
  assert.deepEqual(imageA11y({ alt: "  Team workshop  " }), { decorative: false, label: "Team workshop" });
  assert.deepEqual(imageA11y({ decorative: true, alt: "Ignored" }), { decorative: true, label: "" });
  assert.deepEqual(imageA11y({}), { decorative: false, label: "Slide image" });

  assert.deepEqual(iconA11y({ iconName: "fas:star" }), { decorative: true, label: "" });
  assert.deepEqual(iconA11y({ iconName: "fas:star", alt: "Favorite" }), { decorative: false, label: "Favorite" });
  assert.deepEqual(iconA11y({ iconName: "fas:magnifying-glass", decorative: false }), {
    decorative: false,
    label: "magnifying glass",
  });
  assert.deepEqual(iconA11y({ iconName: "fas:star", decorative: true, alt: "Hidden" }), {
    decorative: true,
    label: "",
  });

  assert.deepEqual(tableA11y({}), { hasHeaderRow: true, caption: "" });
  assert.deepEqual(tableA11y({ caption: "  Q3 KPIs  ", headerRow: false }), {
    hasHeaderRow: false,
    caption: "Q3 KPIs",
  });

  const summary = buildChartFallbackDescription({
    chartType: "bar",
    chartTitle: "Monthly ARR",
    chartSeries: [{ type: "bar", name: "ARR ($M)" }],
    chartData: {
      cols: ["Month", "ARR"],
      rows: [
        ["Jul", 10],
        ["Aug", 12],
      ],
    },
    chartAxis: { x: "Month", y: "USD Millions" },
  });
  assert.match(summary, /Bar chart titled Monthly ARR/);
  assert.match(summary, /1 series: ARR \(\$M\)/);
  assert.match(summary, /2 categories \(Jul, Aug\)/);
  assert.match(summary, /X-axis: Month, Y-axis: USD Millions/);

  const a = chartA11y({ id: "c/1", chartType: "line" });
  const aRepeat = chartA11y({ id: "c/1", chartType: "line" });
  const b = chartA11y({ id: "c/2", chartType: "line" });
  const anon1 = chartA11y({ chartType: "line" });
  const anon2 = chartA11y({ chartType: "line" });
  assert.notEqual(a.titleId, aRepeat.titleId);
  assert.notEqual(a.descId, aRepeat.descId);
  assert.notEqual(a.titleId, b.titleId);
  assert.notEqual(a.descId, b.descId);
  assert.notEqual(anon1.titleId, anon2.titleId);
  assert.notEqual(anon1.descId, anon2.descId);
});

test("each copy of one chart references only its own SVG title and description", () => {
  /** @type {import("../types/app/chart-paint.js").ChartRenderElement} */
  const chart = {
    id: "shared",
    type: "chart",
    bounds: [0, 0, 360, 200],
    rotation: 0,
    opacity: 1,
    chartType: "bar",
    chartTitle: "<Q1> & Q2",
    chartData: { cols: ["Time", "A"], rows: [["Q1", 2]] },
    chartSeries: [{ type: "bar", name: "A" }],
  };
  const copies = ["rail", "slide", "present-slide"].map((description) =>
    paintChartSvg({ ...chart, description }, { elements: [], backgroundCss: "#fff", focusRow: -1 }),
  );
  const { document } = new JSDOM(copies.join("")).window;
  assert.equal(document.querySelectorAll("svg").length, 3);
  for (const svg of document.querySelectorAll("svg")) {
    for (const [attr, tag] of [
      ["aria-labelledby", "title"],
      ["aria-describedby", "desc"],
    ]) {
      const id = svg.getAttribute(attr);
      assert.ok(id);
      assert.equal(document.getElementById(id), svg.querySelector(tag));
    }
    assert.equal(svg.querySelector("title")?.textContent, chart.chartTitle);
  }
});

test("accessibility commands refuse malformed values and wrong targets without changing history", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slide-a11y-command-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = chartRuntime.createEmptyProject(dir);
  project.presentation.pages = ["pages/01.page"];
  project.pages = [
    {
      path: "pages/01.page",
      page: {
        elements: [
          { elementId: "t", elementType: "table", bounds: [0, 0, 100, 50], rows: [[{ text: "A" }]], columnWidths: [1] },
        ],
      },
    },
  ];
  chartRuntime.saveProject(project);
  const session = canvas.openSession(dir, {
    allowedControlIds: ["element.table.a11y.set", "element.image.a11y.set", "element.chart.a11y.set"],
  });
  canvas.selectElement(session, "t");
  for (const [cmd, body] of /** @type {Array<[string, Record<string, unknown>]>} */ ([
    ["setTableHeaderRow", { headerRow: "false" }],
    ["setTableHeaderRow", {}],
    ["setTableCaption", { caption: ["not a string"] }],
    ["setTableCaption", {}],
    ["setElementAlt", { alt: "invalid selection" }],
    ["setElementDecorative", { decorative: true }],
    ["setChartDescription", { description: "invalid selection" }],
  ])) {
    assert.throws(() => a11yCommandAction({ canvas }, body, session, cmd)?.(), /must be|does not support|not chart/);
  }
  assert.equal(session.undoStack.length, 0);
});

test("table renderer emits sr-only caption, thead/th scope=col, headerRow=false, and th/td selection", () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const prev = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const baseEl = /** @type {any} */ ({
      id: "tbl-a11y",
      type: "table",
      bounds: [0, 0, 320, 120],
      columnWidths: [1, 1],
      caption: "Quarterly retention metrics",
      tableRows: [
        [{ text: "Metric" }, { text: "Q3" }],
        [{ text: "Retention" }, { text: "94.8%" }],
      ],
    });
    const opts = {
      interactive: true,
      selected: true,
      anchor: { row: 0, col: 0 },
      active: { row: 0, col: 1 },
      onSelectCell() {},
      onEditCell() {},
    };

    const table = buildCanvasTable(baseEl, opts);
    const caption = table.querySelector("caption.sr-only");
    assert.equal(caption?.textContent, "Quarterly retention metrics");
    const ths = [...table.querySelectorAll("thead > tr > th")];
    assert.equal(ths.length, 2);
    assert.equal(ths[0]?.getAttribute("scope"), "col");
    assert.equal(ths[1]?.getAttribute("scope"), "col");
    assert.equal(findTableCell(table, 0, 1)?.tagName, "TH");
    assert.ok(findTableCell(table, 0, 1)?.classList.contains("is-cell"));
    assert.ok(findTableCell(table, 0, 0)?.classList.contains("is-cell-range"));

    syncTableSelection(table, { row: 0, col: 0 }, { row: 1, col: 0 });
    assert.ok(findTableCell(table, 1, 0)?.classList.contains("is-cell"));
    assert.ok(findTableCell(table, 0, 0)?.classList.contains("is-cell-range"));
    assert.ok(!findTableCell(table, 0, 1)?.classList.contains("is-cell"));

    const noHeader = buildCanvasTable({ ...baseEl, headerRow: false, caption: "" }, opts);
    assert.equal(noHeader.querySelector("caption"), null);
    assert.equal(noHeader.querySelector("thead"), null);
    assert.equal(noHeader.querySelectorAll("th").length, 0);
    assert.equal(noHeader.querySelectorAll("tbody > tr > td").length, 4);
    const single = buildCanvasTable({ ...baseEl, tableRows: [baseEl.tableRows[0]], headerRow: false }, opts);
    assert.equal(single.querySelector("thead, th, .is-header"), null);
    assert.equal(single.rows[0].cells.length, 2);
  } finally {
    globalThis.document = prev;
    dom.window.close();
  }
});

test("paintCanvasImage sets role=img/aria-label for informative images and aria-hidden for decorative", () => {
  const dom = new JSDOM("<!doctype html><body></body>");
  const prev = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    const node = dom.window.document.createElement("div");
    const ctx = {
      cropping: false,
      /** @param {string | undefined} src */
      mediaUrl: (src) => String(src || ""),
      startCropDrag() {},
    };
    paintCanvasImage(
      node,
      /** @type {any} */ ({ id: "img-1", type: "image", bounds: [0, 0, 200, 120], src: "a.png", alt: "Product team" }),
      ctx,
    );
    const surface = node.querySelector(".el-picture");
    assert.equal(surface?.getAttribute("role"), "img");
    assert.equal(surface?.getAttribute("aria-label"), "Product team");
    assert.equal(surface?.getAttribute("aria-hidden"), null);

    paintCanvasImage(
      node,
      /** @type {any} */ ({
        id: "img-1",
        type: "image",
        bounds: [0, 0, 200, 120],
        src: "a.png",
        alt: "Product team",
        decorative: true,
      }),
      ctx,
    );
    assert.equal(surface?.getAttribute("aria-hidden"), "true");
    assert.equal(surface?.getAttribute("role"), null);
    assert.equal(surface?.getAttribute("aria-label"), null);
  } finally {
    globalThis.document = prev;
    dom.window.close();
  }
});

test("paintIconSvg and paintFaIcon hide decorative/default icons and expose accessible names when informative", () => {
  const fa = { star: "f005" };
  const defaultSvg = paintIconSvg(/** @type {any} */ ({ id: "i1", type: "icon", iconName: "star" }));
  assert.match(defaultSvg, /aria-hidden="true"/);
  assert.doesNotMatch(defaultSvg, /role="img"/);

  const infoSvg = paintIconSvg(/** @type {any} */ ({ id: "i2", type: "icon", iconName: "star", alt: "Top pick" }));
  assert.match(infoSvg, /role="img"/);
  assert.match(infoSvg, /aria-label="Top pick"/);

  const defaultFa = paintFaIcon(/** @type {any} */ ({ id: "i3", type: "icon", iconName: "fas:star" }), fa);
  assert.match(defaultFa, /class="fa-icon" aria-hidden="true"/);

  const infoFa = paintFaIcon(
    /** @type {any} */ ({ id: "i4", type: "icon", iconName: "fas:star", alt: "Award winner" }),
    fa,
  );
  assert.match(infoFa, /role="img" aria-label="Award winner"/);
  assert.match(infoFa, /<span aria-hidden="true">&#xf005;<\/span>/);
});

test("all 11 chart render paths emit role=img with unique title and desc wired via aria-labelledby/describedby", () => {
  const baseData = {
    cols: ["Cat", "A", "B"],
    rows: [
      ["Q1", 10, 20],
      ["Q2", 15, 25],
    ],
  };
  const singleData = {
    cols: ["Cat", "A"],
    rows: [
      ["Q1", 10],
      ["Q2", 20],
    ],
  };
  const emptyPieData = {
    cols: ["Cat", "A"],
    rows: [
      ["Q1", 0],
      ["Q2", 0],
    ],
  };
  const scatterData = {
    cols: ["Label", "X", "Y"],
    rows: [
      ["Alpha", 1, 2],
      ["Beta", 3, 4],
    ],
  };
  const waterfallData = {
    cols: ["Step", "Delta"],
    rows: [
      ["Start", 100],
      ["Growth", 25],
      ["Total", 125],
    ],
  };

  /** @type {Array<[string, Record<string, any>]>} */
  const cases = [
    ["pie-empty", { chartType: "pie", chartData: emptyPieData, chartSeries: [{ type: "pie", name: "Share" }] }],
    ["pie", { chartType: "pie", chartData: singleData, chartSeries: [{ type: "pie", name: "Share" }] }],
    ["line", { chartType: "line", chartData: singleData, chartSeries: [{ type: "line", name: "Trend" }] }],
    [
      "horizontal-bar",
      {
        chartType: "bar",
        chartData: singleData,
        chartSeries: [{ type: "bar", name: "H", encode: { x: "A", y: "Cat" } }],
      },
    ],
    ["column-bar", { chartType: "bar", chartData: singleData, chartSeries: [{ type: "bar", name: "Col" }] }],
    [
      "waterfall",
      { chartType: "waterfall", chartData: waterfallData, chartSeries: [{ type: "waterfall", name: "Bridge" }] },
    ],
    ["scatter", { chartType: "scatter", chartData: scatterData, chartSeries: [{ type: "scatter", name: "Points" }] }],
    [
      "combo",
      {
        chartType: "bar",
        chartData: baseData,
        chartSeries: [
          { type: "bar", name: "A" },
          { type: "line", name: "B", axis: "secondary" },
        ],
      },
    ],
    [
      "radar",
      {
        chartType: "radar",
        chartData: baseData,
        chartSeries: [
          { type: "radar", name: "A" },
          { type: "radar", name: "B" },
        ],
      },
    ],
    ["doughnut", { chartType: "doughnut", chartData: singleData, chartSeries: [{ type: "doughnut", name: "Share" }] }],
    [
      "stacked",
      {
        chartType: "bar",
        chartGrouping: "stacked",
        chartData: baseData,
        chartSeries: [
          { type: "bar", name: "A" },
          { type: "bar", name: "B" },
        ],
      },
    ],
  ];

  const seenIds = new Set();
  for (const [name, overrides] of cases) {
    const markup = paintChartSvg(
      /** @type {any} */ ({
        id: `chart-${name}`,
        type: "chart",
        bounds: [0, 0, 360, 200],
        rotation: 0,
        opacity: 1,
        chartTitle: `Title ${name}`,
        chartLabels: true,
        chartLegend: false,
        ...overrides,
      }),
      { elements: [], backgroundCss: "#ffffff", focusRow: -1 },
    );
    const svg = parseSvg(markup);
    assert.equal(svg.getAttribute("role"), "img", `${name}: role=img`);
    const titleId = svg.getAttribute("aria-labelledby");
    const descId = svg.getAttribute("aria-describedby");
    assert.ok(titleId && descId, `${name}: aria-labelledby and aria-describedby`);
    assert.ok(!seenIds.has(titleId), `${name}: unique titleId`);
    assert.ok(!seenIds.has(descId), `${name}: unique descId`);
    seenIds.add(titleId);
    seenIds.add(descId);
    const titleEl = svg.querySelector("title");
    const descEl = svg.querySelector("desc");
    assert.equal(titleEl?.id, titleId, `${name}: title id matches`);
    assert.equal(descEl?.id, descId, `${name}: desc id matches`);
    assert.equal(titleEl?.textContent, `Title ${name}`, `${name}: title text`);
    assert.ok((descEl?.textContent || "").length > 10, `${name}: fallback desc generated`);
  }

  const customMarkup = paintChartSvg(
    /** @type {any} */ ({
      id: "chart-custom-desc",
      type: "chart",
      bounds: [0, 0, 360, 200],
      rotation: 0,
      opacity: 1,
      chartType: "bar",
      chartTitle: "ARR",
      description: "ARR grew 24% YoY.",
      chartData: singleData,
      chartSeries: [{ type: "bar", name: "ARR" }],
      chartLabels: true,
      chartLegend: false,
    }),
    { elements: [], backgroundCss: "#ffffff", focusRow: -1 },
  );
  const customSvg = parseSvg(customMarkup);
  assert.equal(customSvg.querySelector("desc")?.textContent, "ARR grew 24% YoY.");
});
