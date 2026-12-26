import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createEmptyProject, loadProject, saveProject } from "@open-slidestudio/pptd-v2";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import { clickCell, dblclickCell, clickEl, pickColor, shortcut, typeInto } from "../../../scripts/qa/gestures.mjs";
import { server } from "./server.mjs";

/** @param {import("node:test").TestContext} t */
async function openDeck(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slide-a11y-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const deck = createEmptyProject(dir, { title: "季度经营对比", size: [960, 540] });
  deck.presentation.pages = ["pages/01.page", "pages/02.page", "pages/03.page"];
  deck.pages = [
    {
      path: "pages/01.page",
      page: {
        elements: [
          {
            elementId: "comparison",
            elementType: "table",
            bounds: [65, 60, 830, 180],
            columnWidths: [1, 1, 1, 1, 1],
            rows: [
              [
                { text: "季度", rowSpan: 2 },
                { text: "2025", colSpan: 2 },
                { text: "" },
                { text: "2026", colSpan: 2 },
                { text: "" },
              ],
              [{ text: "" }, { text: "收入" }, { text: "利润" }, { text: "收入" }, { text: "利润" }],
              [{ text: "Q1" }, { text: "132" }, { text: "24" }, { text: "155" }, { text: "32" }],
            ],
          },
          { elementId: "badge", elementType: "icon", bounds: [90, 330, 85, 85], iconName: "fas:star" },
          {
            elementId: "locked",
            elementType: "icon",
            bounds: [210, 330, 85, 85],
            iconName: "fas:star",
            alt: "Locked",
            locked: true,
          },
          {
            elementId: "growth",
            elementType: "chart",
            bounds: [380, 270, 480, 220],
            title: "收入",
            data: {
              cols: ["季度", "收入"],
              rows: [
                ["2025", 132],
                ["2026", 155],
              ],
            },
            series: [{ type: "bar", name: "收入" }],
          },
        ],
      },
    },
    { path: "pages/02.page", page: { elements: [] } },
    {
      path: "pages/03.page",
      page: {
        elements: [
          {
            elementId: "dense",
            elementType: "table",
            bounds: [80, 40, 800, 180],
            columnWidths: [1, 1],
            rowHeights: [2, ...Array(10).fill(1)],
            rows: Array.from({ length: 11 }, (_, i) => [
              { text: i ? `Q${i}` : "Quarter" },
              { text: i ? String(i) : "Revenue" },
            ]),
          },
          {
            elementId: "one",
            elementType: "table",
            bounds: [80, 280, 800, 150],
            columnWidths: [1],
            rows: [[{ text: "Summary" }]],
          },
        ],
      },
    },
  ];
  saveProject(deck);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await launchPinnedChromium({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.goto(`http://127.0.0.1:${address.port}/index.html?project=${encodeURIComponent(dir)}&workspace=0`);
  await page.locator("#slide .el.table").waitFor();
  await page.locator("#workspace-cover").waitFor({ state: "hidden" });
  const elements = () => loadProject(dir).pages[0]?.page.elements;
  return { page, elements };
}

test("merged header stays editable on pointerdown and supports range, navigation, toggle and history", async (t) => {
  const { page, elements } = await openDeck(t);
  const table = page.locator("#slide .el-table");
  assert.equal(await table.locator("thead").count(), 0);
  assert.equal(await table.locator("tbody th[scope=col]").count(), 3);
  const first = table.locator("th").first();
  assert.equal(await first.getAttribute("rowspan"), "2");
  await dblclickCell(page, "comparison", 0, 0);
  await table.locator("th.is-editing-cell").waitFor();
  await typeInto(page, "Quarter");
  await clickCell(page, "comparison", 0, 0);
  await shortcut(page, "End");
  await typeInto(page, "s");
  assert.equal(await first.textContent(), "Quarters");
  await shortcut(page, "Tab");
  await table.locator('th.is-cell[data-col="1"]').waitFor();
  await shortcut(page, "Shift+ArrowRight");
  await table.locator('th.is-cell[data-col="3"]').waitFor();
  assert.equal(await table.locator("th.is-cell-range").count(), 1);
  await shortcut(page, "ArrowDown");
  await table.locator('td.is-cell[data-row="1"][data-col="3"]').waitFor();
  await shortcut(page, "ArrowUp");
  await table.locator('th.is-cell[data-col="3"]').waitFor();
  await page.locator("#pop-table > .ctx-icon").click();
  await pickColor(page, "#ctx-table-fill", "#e2f0d8");
  await page.waitForFunction(() =>
    document.querySelector("#slide th.is-cell")?.getAttribute("style")?.includes("226, 240, 216"),
  );
  await shortcut(page, "Escape");
  const header = page.locator("#ctx-a11y-table-header");
  assert.ok(await header.isChecked());
  await header.click();
  await table.locator('td[rowspan="2"]').waitFor();
  assert.equal(await table.locator(".is-header, th").count(), 0);
  await page.locator("#btn-undo").click();
  await first.waitFor();
  await page.locator("#btn-redo").click();
  await first.waitFor({ state: "detached" });
  assert.equal(await header.isChecked(), false);
  await header.click();
  await first.waitFor();
  await page.locator("#ctx-a11y-table-caption").fill("Quarterly performance");
  await page.locator('#rail .thumb[data-page-index="1"]').click();
  await page.locator("#slide .el.table").waitFor({ state: "detached" });
  const saved = /** @type {import("@open-slidestudio/pptd-v2").TableElement} */ (elements()?.[0]);
  assert.equal(saved.caption, "Quarterly performance");
  assert.equal(saved.rows[0]?.[0]?.text, "Quarters");
  assert.deepEqual(saved.rows[0]?.[3]?.fill, { type: "solid", color: "#e2f0d8" });
  await page.locator('#rail .thumb[data-page-index="0"]').click();
  await first.waitFor();
  await page.reload();
  await first.waitFor();
  await page.locator("#workspace-cover").waitFor({ state: "hidden" });
  assert.equal(await table.locator("caption").textContent(), "Quarterly performance");
  await clickCell(page, "comparison", 0, 0);
  await header.waitFor();
  await page.locator("#btn-versions").click();
  await page.locator('#versions-list [data-version-id="v1"]').click();
  await page.locator("#history-readonly").waitFor();
  assert.equal(await header.isVisible(), false);
});

test("semantic header rows retain single-group sizing and expose column headers to Chromium", async (t) => {
  const { page } = await openDeck(t);
  await page.locator('#rail .thumb[data-page-index="2"]').click();
  const table = page.locator('#slide [data-id="dense"] table');
  await table.waitFor();
  const header = table.getByRole("columnheader", { name: "Quarter" });
  assert.equal(await header.count(), 1);
  assert.match(await table.ariaSnapshot(), /columnheader "Quarter"/);
  assert.match(await table.ariaSnapshot(), /cell "Q1"/);
  const heights = await table
    .locator("tr")
    .evaluateAll((/** @type {Element[]} */ rows) => rows.map((row) => row.getBoundingClientRect().height));
  assert.ok(Math.abs(heights[0] - 2 * heights[1]) < 0.1, JSON.stringify(heights));
  assert.equal(await header.evaluate((/** @type {Element} */ el) => getComputedStyle(el).fontWeight), "600");
  const single = page.locator('#slide [data-id="one"] table');
  const row = await single.locator("th").boundingBox();
  const box = await single.boundingBox();
  assert.ok(row && box && Math.abs(row.height - box.height) < 2);
  await clickCell(page, "one", 0, 0);
  await page.locator("#ctx-a11y-table-header").click();
  await single.locator("td").waitFor();
  assert.equal(await single.locator("th, thead, .is-header").count(), 0);
});

test("icon inspector mirrors decorative overrides, even with saved alt text, and respects locks", async (t) => {
  const { page } = await openDeck(t);
  const alt = page.locator("#ctx-a11y-alt");
  const toggle = page.locator("#ctx-a11y-decorative");
  await clickEl(page, "locked");
  await alt.waitFor();
  assert.ok(await alt.isDisabled());
  assert.ok(await toggle.isDisabled());
  await clickEl(page, "badge");
  await page.locator("#ctx-a11y-decorative:enabled:checked").waitFor();
  await toggle.click();
  await page.locator("#ctx-a11y-alt:enabled").waitFor();
  await alt.fill("Featured");
  await shortcut(page, "Tab");
  const badge = page.locator('#slide [data-id="badge"]');
  await badge.locator('[aria-label="Featured"]').waitFor();
  await toggle.click();
  await badge.locator('.fa-icon[aria-hidden="true"]').waitFor();
  assert.ok(await toggle.isChecked());
  assert.ok(await alt.isDisabled());
  await toggle.click();
  await badge.locator('[aria-label="Featured"]').waitFor();
  await alt.fill("");
  await shortcut(page, "Tab");
  await badge.locator('[aria-label="star"]').waitFor();
  assert.equal(await toggle.isChecked(), false);
  await toggle.click();
  await page.locator("#ctx-a11y-alt:disabled").waitFor();
});

test("chart descriptions stay associated on each surface and generation locks the inspector", async (t) => {
  const { page } = await openDeck(t);
  await clickEl(page, "growth");
  const description = page.locator("#ctx-a11y-chart-desc");
  await description.fill("本年收入同比增长");
  await page.locator("#btn-play").click();
  await page.locator("#present-slide .chart svg[aria-describedby]").waitFor();
  for (const id of ["rail", "slide", "present-slide"]) {
    const svg = page.locator(`#${id} .chart svg[aria-describedby]`).first();
    assert.equal(await svg.locator("desc").textContent(), "本年收入同比增长");
    assert.ok(
      await svg.evaluate((/** @type {Element} */ node) =>
        ["aria-labelledby", "aria-describedby"].every((attr) => {
          const id = node.getAttribute(attr);
          return id && node.contains(document.getElementById(id));
        }),
      ),
    );
  }
  await shortcut(page, "Escape");
  await page.locator("#present-slide").waitFor({ state: "hidden" });
  /** @param {object} json */
  const reply = (json) => (/** @type {{fulfill:(data:{json:object})=>Promise<void>}} */ route) =>
    route.fulfill({ json });
  await page.route(
    "**/api/generation-activity**",
    reply({
      ok: true,
      sessionId: "live-test",
      phase: "generating",
      agentStatus: "busy",
      events: [],
      stages: [],
      conversation: { mode: "generate", messages: [] },
    }),
  );
  await page.route(
    "**/slides/state/live-test",
    reply({ binding: { dshSessionId: "live-test" }, phase: { kind: "generating" }, agentStatus: "busy" }),
  );
  await page.route("**/slides/providers", reply({ providers: [] }));
  await page.route("**/slides/sessions/live-test/events", (/** @type {{abort: () => Promise<void>}} */ route) =>
    route.abort(),
  );
  await page.goto(`${page.url().replace("workspace=0", "workspace=1")}&session=live-test&live=1`);
  await page.locator("#workspace-cover").waitFor({ state: "hidden" });
  await page.locator(".app.is-live-generation").waitFor();
  assert.equal(await page.locator("#property-panel").isVisible(), false);
  assert.equal(await description.isVisible(), false);
});
