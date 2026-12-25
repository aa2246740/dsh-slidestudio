import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");

/** @returns {Promise<number>} */
function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * @param {string} base
 * @returns {Promise<void>}
 */
async function waitForHealth(base) {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      if (i === 79) throw new Error("Test editor failed to start");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * @param {string} scratch
 * @returns {string}
 */
function createScratchProject(scratch) {
  const project = path.join(scratch, "project");
  fs.mkdirSync(path.join(project, "pages"), { recursive: true });
  fs.writeFileSync(
    path.join(project, "deck.pptd"),
    JSON.stringify({
      version: "v2",
      title: "Tooltips and targets",
      size: [960, 540],
      theme: { colors: { primary: "#2563EB", accent: "#F59E0B", text: "#111111", muted: "#64748B" } },
      pages: ["pages/01.page"],
    }),
  );
  fs.writeFileSync(
    path.join(project, "pages/01.page"),
    JSON.stringify({
      pageType: "content",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [
        {
          elementId: "shape-1",
          elementType: "shape",
          shapeName: "rect",
          bounds: [60, 80, 180, 110],
          fill: { type: "solid", color: "#2563EB" },
        },
        {
          elementId: "chart-1",
          elementType: "chart",
          bounds: [320, 80, 420, 260],
          data: {
            cols: ["Category", "Revenue", "Cost"],
            rows: [
              ["Q1", 12, 8],
              ["Q2", 18, 11],
              ["Q3", 24, 14],
            ],
          },
          series: [
            { type: "bar", name: "Revenue", encode: { x: "Category", y: "Revenue" } },
            { type: "bar", name: "Cost", encode: { x: "Category", y: "Cost" } },
          ],
        },
      ],
    }),
  );
  return project;
}

test("tooltips stay hoverable across the 10px gap and dismiss on Escape without closing open popovers", async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-tooltips-targets-"));
  const project = createScratchProject(scratch);
  const port = await findFreePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["apps/native-web/src/server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), OPEN_SLIDESTUDIO_PROJECT: project, SLIDESTUDIO_RETENTION_DAYS: "0" },
    stdio: "ignore",
  });
  let browser;
  try {
    await waitForHealth(base);
    browser = await launchPinnedChromium({ headless: true });
    const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/index.html?project=${encodeURIComponent(project)}&workspace=0`, {
      waitUntil: "domcontentloaded",
    });
    await page.locator('#slide .el[data-id="shape-1"]').waitFor();
    await page.locator("#workspace-cover").waitFor({ state: "hidden" });

    // 1. Hover a [data-tip] trigger, cross the 10px gap onto #ui-tooltip, and verify persistence.
    const trigger = page.locator("#btn-fs");
    const triggerBox = await trigger.boundingBox();
    assert.ok(triggerBox, "Expected #btn-fs bounding box");
    await page.mouse.move(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2);
    const tip = page.locator("#ui-tooltip");
    await tip.waitFor({ state: "visible", timeout: 2000 });

    const originalTip = await trigger.getAttribute("data-tip");
    assert.ok(originalTip);
    assert.equal(await tip.textContent(), originalTip);

    const tipBox = await tip.boundingBox();
    assert.ok(tipBox, "Expected #ui-tooltip bounding box");
    const gapMidY =
      (await tip.getAttribute("data-side")) === "bottom"
        ? triggerBox.y + triggerBox.height + (tipBox.y - (triggerBox.y + triggerBox.height)) / 2
        : tipBox.y + tipBox.height + (triggerBox.y - (tipBox.y + tipBox.height)) / 2;

    // Cross the 10px gap onto the tooltip box.
    await page.mouse.move(tipBox.x + tipBox.width / 2, gapMidY, { steps: 3 });
    await page.waitForTimeout(180);
    assert.equal(await tip.textContent(), originalTip);
    await page.mouse.move(tipBox.x + tipBox.width / 2, tipBox.y + tipBox.height / 2, { steps: 3 });
    await page.waitForTimeout(260);
    assert.equal(await tip.isVisible(), true, "Tooltip must remain visible while hovered");
    assert.equal(await tip.textContent(), originalTip, "A covered button must not replace the tip");
    assert.equal(await trigger.getAttribute("aria-describedby"), "ui-tooltip");

    // Return to the trigger and confirm it stays open.
    await page.mouse.move(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2, { steps: 3 });
    await page.waitForTimeout(200);
    assert.equal(await tip.isVisible(), true, "Tooltip must remain visible when returning to anchor");

    await page.mouse.move(1450, -10);
    assert.equal(await tip.isHidden(), true, "Leaving the viewport dismisses the tip without another move");
    assert.equal(await trigger.getAttribute("aria-describedby"), null);
    await trigger.hover();
    await tip.waitFor({ state: "visible" });
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    assert.equal(await tip.isHidden(), true);
    await page.mouse.move(8, 8);
    await trigger.hover();
    await tip.waitFor({ state: "visible" });
    await page.mouse.move(8, 8);
    await page.waitForTimeout(250);
    assert.equal(await tip.isVisible(), false, "Tooltip must hide after leaving both anchor and tooltip");

    await trigger.hover();
    await page.mouse.move(1450, -10);
    await page.waitForTimeout(380);
    assert.equal(await tip.isHidden(), true, "The pending show must be cancelled too");

    // 2. Escape dismisses open tooltip without moving focus or closing an open popover.
    await page.locator('button[data-insert="table"]').click();
    const tablePop = page.locator("#table-size");
    await tablePop.waitFor({ state: "visible" });
    const firstCell = page.locator("#table-size-grid .table-size-cell").first();
    const cellBox = await firstCell.boundingBox();
    assert.ok(cellBox, "Expected first table-size-cell bounding box");
    await firstCell.focus();
    await page.mouse.move(cellBox.x + cellBox.width / 2, cellBox.y + cellBox.height / 2);
    await tip.waitFor({ state: "visible", timeout: 2000 });

    await page.keyboard.press("Escape");
    assert.equal(await tip.isVisible(), false, "Escape must hide open tooltip immediately");
    assert.equal(await tablePop.isVisible(), true, "Escape dismissing tooltip must not close open popover");
    assert.equal(
      await firstCell.evaluate(/** @param {Element} node */ (node) => node === document.activeElement),
      true,
      "Escape dismissing tooltip must not move keyboard focus",
    );

    // Pressing Escape a second time (with tooltip already closed) closes the popover normally.
    await page.keyboard.press("Escape");
    await tablePop.waitFor({ state: "hidden" });

    // Keep focus on the trigger so only the expanded state, not blur, can dismiss the tip.
    await page.evaluate(() => {
      const probe = document.createElement("button");
      probe.id = "tip-probe";
      probe.title = "探针提示";
      probe.setAttribute("aria-describedby", "existing-help");
      probe.onclick = () => probe.setAttribute("aria-expanded", "true");
      probe.style.cssText = "position:fixed;left:0;bottom:0;width:64px;height:32px;z-index:4000";
      document.body.append(probe);
    });
    const probe = page.locator("#tip-probe");
    await probe.focus();
    await tip.waitFor({ state: "visible", timeout: 2000 });
    assert.equal(await tip.getAttribute("data-side"), "top");
    await page.keyboard.press("Tab");
    assert.equal(await tip.isHidden(), true);
    await probe.focus();
    await tip.waitFor({ state: "visible", timeout: 2000 });
    await page.keyboard.press("Enter");
    assert.equal(await probe.getAttribute("aria-expanded"), "true");
    assert.equal(await tip.isHidden(), true);
    assert.equal(await probe.getAttribute("aria-describedby"), "existing-help");
    await probe.evaluate((/** @type {HTMLElement} */ button) => {
      button.blur();
      button.removeAttribute("aria-expanded");
    });
    await probe.hover();
    await tip.waitFor({ state: "visible", timeout: 2000 });
    const above = await tip.boundingBox();
    assert.ok(above && above.x >= 8);
    await page.mouse.move(above.x + 10, above.y + 5, { steps: 8 });
    await page.waitForTimeout(200);
    assert.equal(await tip.textContent(), "探针提示");
    await page.evaluate(() => document.getElementById("tip-probe")?.remove());
    assert.equal(await tip.isHidden(), true);

    await page.locator("#btn-export").click();
    const exportDialog = page.locator("#export-dialog[open]");
    await exportDialog.waitFor();
    const format = page.locator("#export-pptx");
    await format.evaluate((/** @type {HTMLElement} */ node) => (node.title = "PPTX"));
    await format.hover();
    await tip.waitFor({ state: "visible", timeout: 2000 });
    assert.equal(
      await tip.evaluate((/** @type {HTMLElement} */ node) => {
        // Hit-test the paint order without the tooltip's usual click-through style.
        const r = node.getBoundingClientRect();
        node.style.pointerEvents = "auto";
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        node.style.pointerEvents = "";
        return hit === node;
      }),
      true,
      "A tooltip behind the modal would consume Escape invisibly",
    );
    await page.keyboard.press("Escape");
    assert.equal(await tip.isHidden(), true);
    assert.equal(await exportDialog.isVisible(), true);
    await page.keyboard.press("Escape");
    await exportDialog.waitFor({ state: "hidden" });

    // 3. Verify all six control groups measure >= 24x24 CSS px with no overlap or clipping.
    const targetMinToken = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--target-min").trim(),
    );
    assert.equal(targetMinToken, "24px");

    /**
     * @param {string} selector
     * @param {string} parentSelector
     * @returns {Promise<{count: number, minW: number, minH: number, overlaps: number, clips: number}>}
     */
    const measureGroup = (selector, parentSelector) =>
      page.evaluate(
        /** @param {{sel: string, parentSel: string}} args */ ({ sel, parentSel }) => {
          const nodes = [...document.querySelectorAll(sel)].filter((el) => {
            const box = el.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          });
          const rects = nodes.map((el) => el.getBoundingClientRect());
          let minW = Infinity;
          let minH = Infinity;
          let overlaps = 0;
          let clips = 0;
          for (let i = 0; i < rects.length; i += 1) {
            minW = Math.min(minW, rects[i].width);
            minH = Math.min(minH, rects[i].height);
            for (let j = i + 1; j < rects.length; j += 1) {
              const a = rects[i];
              const b = rects[j];
              const separated =
                a.right <= b.left + 0.5 ||
                b.right <= a.left + 0.5 ||
                a.bottom <= b.top + 0.5 ||
                b.bottom <= a.top + 0.5;
              if (!separated) overlaps += 1;
            }
            const parent = parentSel ? nodes[i].closest(parentSel) : nodes[i].parentElement;
            if (parent) {
              const p = parent.getBoundingClientRect();
              if (
                rects[i].left < p.left - 1 ||
                rects[i].top < p.top - 1 ||
                rects[i].right > p.right + 1 ||
                rects[i].bottom > p.bottom + 1
              ) {
                clips += 1;
              }
            }
          }
          return { count: nodes.length, minW, minH, overlaps, clips };
        },
        { sel: selector, parentSel: parentSelector },
      );

    // 3a. .table-size-cell
    await page.locator('button[data-insert="table"]').click();
    await tablePop.waitFor({ state: "visible" });
    const tableMetrics = await measureGroup("#table-size-grid .table-size-cell", "#table-size");
    assert.equal(tableMetrics.count, 36);
    assert.ok(
      tableMetrics.minW >= 24 && tableMetrics.minH >= 24,
      `table-size-cell too small: ${JSON.stringify(tableMetrics)}`,
    );
    assert.equal(tableMetrics.overlaps, 0, "table-size-cell targets must not overlap");
    assert.equal(tableMetrics.clips, 0, "table-size-cell targets must not clip");
    await page.keyboard.press("Escape");

    // 3b. .ctx-chip and .ctx-swatch (select shape -> open fill popover)
    await page.locator('#slide .el[data-id="shape-1"]').click();
    await page.locator("#pop-fill .ctx-chip").waitFor({ state: "visible" });
    const chipMetrics = await measureGroup("#pop-fill > button, #pop-fill .ctx-chip", "#pop-fill");
    assert.ok(
      chipMetrics.count >= 2 && chipMetrics.minW >= 24 && chipMetrics.minH >= 24,
      `ctx-chip: ${JSON.stringify(chipMetrics)}`,
    );
    assert.equal(chipMetrics.clips, 0, "ctx-chip must not clip");

    await page.locator("#pop-fill > button").click();
    await page.locator("#pop-fill .ctx-swatch").first().waitFor({ state: "visible" });
    const swatchMetrics = await measureGroup("#pop-fill .ctx-swatch", "#pop-fill .ctx-pop");
    assert.ok(
      swatchMetrics.count >= 2 && swatchMetrics.minW >= 24 && swatchMetrics.minH >= 24,
      `ctx-swatch: ${JSON.stringify(swatchMetrics)}`,
    );
    assert.equal(swatchMetrics.overlaps, 0, "ctx-swatch targets must not overlap");
    assert.equal(swatchMetrics.clips, 0, "ctx-swatch targets must not clip");
    await page.keyboard.press("Escape");

    // 3c. .chart-overlay .chart-del (select chart -> open chart data overlay -> hover header)
    await page.locator('#slide .el[data-id="chart-1"]').click();
    await page.locator('#ctx-bar [data-control="element.chart.data.set"]').click();
    await page.locator(".chart-overlay th.s1").first().waitFor({ state: "visible" });
    await page.locator(".chart-overlay th.s1").first().hover();
    await page.locator(".chart-overlay th.s1 .chart-del").first().waitFor({ state: "visible" });
    const chartDelMetrics = await measureGroup(".chart-overlay .chart-del", "th");
    assert.ok(
      chartDelMetrics.count >= 1 && chartDelMetrics.minW >= 24 && chartDelMetrics.minH >= 24,
      `chart-del: ${JSON.stringify(chartDelMetrics)}`,
    );
    assert.equal(chartDelMetrics.clips, 0, "chart-del must not clip inside its header cell");
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 });
      const overlay = await page.locator("#chart-overlay").boundingBox();
      assert.ok(overlay);
      assert.ok(overlay.x >= 0);
      assert.ok(overlay.x + overlay.width <= width);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator("#chart-overlay-close").click();

    // 3d. .pin (create a comment on shape-1, then re-enter comment mode to inspect the pin)
    await page.locator('#slide .el[data-id="shape-1"]').click();
    await page.waitForFunction(() => Boolean(document.querySelector("#slide .el.selected .handle")));
    await page.locator("#btn-comments").click();
    await page.locator("#comment-draft").fill("Pin size check");
    await page.locator("#comment-add").click();
    await page.waitForFunction(() => !document.querySelector(".app")?.classList.contains("is-comment"));
    await page.locator("#btn-comments").click();
    await page.locator("#comment-layer .pin").waitFor({ state: "visible" });
    const pinMetrics = await measureGroup("#comment-layer .pin", "#comment-layer");
    assert.ok(
      pinMetrics.count >= 1 && pinMetrics.minW >= 24 && pinMetrics.minH >= 24,
      `pin: ${JSON.stringify(pinMetrics)}`,
    );
    await page.keyboard.press("Escape");

    const plus = page.locator("#composer-plus");
    await plus.hover();
    await tip.waitFor({ state: "visible", timeout: 2000 });
    assert.equal(await tip.textContent(), await plus.getAttribute("data-tip"));
    assert.equal(
      await tip.evaluate((/** @type {HTMLElement} */ node) => {
        const bounds = node.getBoundingClientRect();
        return (
          node.scrollWidth <= node.clientWidth &&
          bounds.left >= 0 &&
          bounds.right <= innerWidth &&
          bounds.top >= 0 &&
          bounds.bottom <= innerHeight
        );
      }),
      true,
      "The attachment help must fit inside the tooltip and viewport",
    );
    await page.locator("#agent-attachment-file").setInputFiles({
      name: "quarterly-report-summary.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Quarterly report."),
    });
    const remove = page.locator("#agent-attachments .reference-chip.is-parsed .chip-remove");
    await remove.waitFor({ state: "visible", timeout: 5000 });
    const attachMetrics = await measureGroup("#agent-attachments .chip-remove", ".reference-chip");
    assert.ok(
      attachMetrics.count >= 1 && attachMetrics.minW >= 24 && attachMetrics.minH >= 24,
      `attachment removal: ${JSON.stringify(attachMetrics)}`,
    );
    assert.equal(attachMetrics.clips, 0);
    await remove.click();
    await page.locator("#agent-attachments .reference-chip").waitFor({ state: "detached" });

    // 3f. A tooltip covering a neighboring control must not swallow its click:
    // the pointer-transparent tip lets the covered cell receive it and insert the table.
    await page.locator('button[data-insert="table"]').click();
    await tablePop.waitFor({ state: "visible" });
    const gridCells = page.locator("#table-size-grid .table-size-cell");
    await gridCells.nth(20).hover();
    await tip.waitFor({ state: "visible", timeout: 2000 });
    const coveredCell = gridCells.nth(26);
    const box = await coveredCell.boundingBox();
    const overlay = await tip.boundingBox();
    assert.ok(box);
    assert.ok(overlay);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    assert.ok(x > overlay.x && x < overlay.x + overlay.width);
    assert.ok(y > overlay.y && y < overlay.y + overlay.height);
    await page.mouse.move(x, y);
    await page.waitForTimeout(200);
    assert.equal(await tip.textContent(), "4 × 3");
    await page.mouse.click(x, y);
    await page.locator("#slide th, #slide td").first().waitFor({ timeout: 5000 });
    assert.equal(await page.locator("#slide tr").count(), 5);
    assert.equal(await page.locator("#slide th, #slide td").count(), 15);
    await page.keyboard.press("Escape");

    // 4. Verify at 200% zoom (720x450 CSS viewport) that table picker remains >= 24px with zero overlap/clipping.
    if (await page.locator("#work-chat").isVisible()) {
      await page.locator("#btn-sparkles").click();
      await page.locator("#work-chat").waitFor({ state: "hidden" });
    }
    await page.setViewportSize({ width: 720, height: 450 });
    await page.locator('button[data-insert="table"]').click();
    await tablePop.waitFor({ state: "visible" });
    const tableMetrics200 = await measureGroup("#table-size-grid .table-size-cell", "#table-size");
    assert.ok(
      tableMetrics200.minW >= 24 && tableMetrics200.minH >= 24,
      `table-size-cell @200%: ${JSON.stringify(tableMetrics200)}`,
    );
    assert.equal(tableMetrics200.overlaps, 0, "table-size-cell must not overlap at 200% zoom");
    assert.equal(tableMetrics200.clips, 0, "table-size-cell must not clip at 200% zoom");
  } finally {
    await browser?.close();
    server.kill("SIGTERM");
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
