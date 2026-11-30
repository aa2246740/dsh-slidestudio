import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pinnedPlaywrightRuntimePath, rasterRuntimeReady, readRenderedLayout, type RasterPage } from "./page-raster.js";

// SVG label paint the contrast sampler must read like a browser does: a label's own paint-order halo, and gradient
// marks painted over a label.
type SyntheticPage = RasterPage & { setContent: (html: string) => Promise<void> };
type SyntheticBrowser = { newPage: () => Promise<SyntheticPage>; close: () => Promise<void> };

describe("rendered contrast of SVG label halos and gradient occluders", () => {
  let browser: SyntheticBrowser | undefined;

  before(async () => {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const runtimePath = pinnedPlaywrightRuntimePath({ OPEN_SLIDESTUDIO_ROOT: repo }, { repoRoot: repo });
    assert.equal(rasterRuntimeReady({}, runtimePath), true);
    const runtime = (await import(pathToFileURL(runtimePath).href)) as {
      launchPinnedChromium: () => Promise<SyntheticBrowser>;
    };
    browser = await runtime.launchPinnedChromium();
  });

  after(async () => {
    await browser?.close();
  });

  async function sample(body: string) {
    assert.ok(browser, "pinned Chromium was not launched");
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html>
        <style>
          #slide { position:relative; width:960px; height:540px; background:#FFFFFF; font-family:sans-serif; }
          .el { position:absolute; box-sizing:border-box; }
        </style>
        <div id="slide">${body}</div>`);
      return await readRenderedLayout(page);
    } finally {
      await page.close();
    }
  }

  /** A chart whose label sits on a dark bar. */
  const barLabel = (id: string, top: number, labelStyle: string) => `
      <div class="el chart" data-id="${id}" style="left:80px;top:${top}px;width:400px;height:80px">
        <svg width="400" height="80"><rect x="10" y="10" width="260" height="40" fill="#1E3A5F"></rect>
          <text x="30" y="35" fill="#1F2937" font-size="14" style="${labelStyle}">42.5%</text></svg>
      </div>`;

  const contrastIssue = (report: Awaited<ReturnType<typeof sample>>, id: string) =>
    report.hardIssues.find((item) => item.kind === "text-contrast" && item.elementId === id);

  it("checks a paint-order stroke halo label against its halo, not the dark bar under it", async () => {
    const halo = "paint-order:stroke;stroke:#FFFFFF;stroke-width:3.5px;stroke-linejoin:round;";
    const report = await sample(
      [
        barLabel("halo-light", 40, halo),
        barLabel("halo-dark", 140, "paint-order:stroke;stroke:#111827;stroke-width:3.5px;"),
        barLabel("halo-thin", 240, "paint-order:stroke;stroke:#FFFFFF;stroke-width:1px;"),
        barLabel("halo-after-fill", 340, "paint-order:fill stroke;stroke:#FFFFFF;stroke-width:3.5px;"),
      ].join(""),
    );
    const all = JSON.stringify(report.hardIssues);
    assert.equal(contrastIssue(report, "halo-light"), undefined, all);
    assert.match(JSON.stringify(contrastIssue(report, "halo-dark")), /paint-order-stroke/, all);
    assert.ok(contrastIssue(report, "halo-thin"), `a 1px outline is no halo: ${all}`);
    assert.ok(contrastIssue(report, "halo-after-fill"), `a stroke painted over the fill is no halo: ${all}`);
  });

  it("still fails a halo label covered by a later opaque mark", async () => {
    const report = await sample(`
      <div class="el chart" data-id="halo-covered" style="left:80px;top:80px;width:400px;height:80px">
        <svg width="400" height="80">
          <text x="30" y="35" fill="#1F2937" font-size="14"
            style="paint-order:stroke;stroke:#FFFFFF;stroke-width:3.5px">Covered halo</text>
          <rect x="10" y="10" width="260" height="40" fill="#1E3A5F"></rect></svg>
      </div>`);
    assert.match(
      JSON.stringify(contrastIssue(report, "halo-covered")),
      /occludes-text/,
      JSON.stringify(report.hardIssues),
    );
  });

  it("fails a label covered by a later opaque SVG gradient, but not by a faint one", async () => {
    const report = await sample(`
      <div class="el chart" data-id="gradient-covered" style="left:80px;top:80px;width:400px;height:80px">
        <svg width="400" height="80">
          <defs>
            <linearGradient id="solid-grad"><stop offset="0" stop-color="#0E2A47"></stop>
              <stop offset="1" stop-color="#1E3A5F"></stop></linearGradient>
            <radialGradient id="faint-grad"><stop offset="0" stop-color="#0E2A47" stop-opacity="0.1"></stop>
              <stop offset="1" stop-color="#0E2A47" stop-opacity="0.2"></stop></radialGradient>
            <linearGradient id="linked-grad" href="#solid-grad" x2="0"></linearGradient>
          </defs>
          <text x="30" y="35" fill="#1F2937" font-size="14">Covered by a gradient bar</text>
          <rect x="10" y="10" width="260" height="40" fill="url(#solid-grad)"></rect></svg>
      </div>
      <div class="el chart" data-id="linked-covered" style="left:80px;top:200px;width:400px;height:80px">
        <svg width="400" height="80"><text x="30" y="35" fill="#1F2937" font-size="14">Covered by a linked gradient</text>
          <rect x="10" y="10" width="260" height="40" fill="url(#linked-grad)"></rect></svg>
      </div>
      <div class="el chart" data-id="faint-covered" style="left:80px;top:320px;width:400px;height:80px">
        <svg width="400" height="80"><text x="30" y="35" fill="#1F2937" font-size="14">Under a faint tint</text>
          <rect x="10" y="10" width="260" height="40" fill="url(#faint-grad)"></rect></svg>
      </div>`);
    const all = JSON.stringify(report.hardIssues);
    assert.match(JSON.stringify(contrastIssue(report, "gradient-covered")), /rect:fill-image:occludes-text/, all);
    assert.equal(contrastIssue(report, "gradient-covered")?.detail.startsWith("contrast 1.00 "), true, all);
    assert.match(JSON.stringify(contrastIssue(report, "linked-covered")), /occludes-text/, all);
    assert.equal(contrastIssue(report, "faint-covered"), undefined, all);
  });
  /** A label under a half-and-half gradient bar: the glyph's own halo sits between it and the bar. */
  const gradientLabel = (id: string, top: number, fill: string, x: number) => `
      <div class="el chart" data-id="${id}" style="left:80px;top:${top}px;width:400px;height:80px">
        <svg width="400" height="80"><text x="${x}" y="35" fill="#1F2937" font-size="14"
            style="paint-order:stroke;stroke:#FFFFFF;stroke-width:3.5px">Label</text>
          <rect x="0" y="10" width="400" height="40" fill="url(#${fill})"></rect></svg>
      </div>`;

  it("judges a partly opaque gradient where the glyph is: opaque end occludes, transparent end does not", async () => {
    const report = await sample(`
      <svg width="0" height="0" style="position:absolute"><defs>
        <linearGradient id="fade-linear"><stop offset="0" stop-color="#0E2A47" stop-opacity="0"></stop>
          <stop offset="1" stop-color="#0E2A47" stop-opacity="1"></stop></linearGradient>
        <radialGradient id="fade-radial" cx="0" cy="0.5" r="1"><stop offset="0" stop-color="#0E2A47"></stop>
          <stop offset="1" stop-color="#0E2A47" stop-opacity="0"></stop></radialGradient>
        <linearGradient id="fade-user" gradientUnits="userSpaceOnUse" x1="0" x2="400" href="#fade-linear"></linearGradient>
        <linearGradient id="fade-flipped" href="#fade-linear" gradientTransform="translate(1 0) scale(-1 1)">
        </linearGradient>
      </defs></svg>
      ${gradientLabel("linear-opaque-end", 20, "fade-linear", 340)}
      ${gradientLabel("linear-clear-end", 110, "fade-linear", 20)}
      ${gradientLabel("radial-opaque-center", 200, "fade-radial", 20)}
      ${gradientLabel("radial-clear-rim", 290, "fade-radial", 340)}
      ${gradientLabel("user-space-opaque-end", 380, "fade-user", 340)}
      ${gradientLabel("flipped-clear-end", 460, "fade-flipped", 340)}`);
    const all = JSON.stringify(report.hardIssues);
    for (const id of ["linear-opaque-end", "radial-opaque-center", "user-space-opaque-end"]) {
      const issue = contrastIssue(report, id);
      assert.match(JSON.stringify(issue), /fill-image:occludes-text/, `${id}: ${all}`);
      assert.equal(issue?.detail.startsWith("contrast 1.00 "), true, `${id}: ${all}`);
    }
    for (const id of ["linear-clear-end", "radial-clear-rim", "flipped-clear-end"]) {
      assert.equal(contrastIssue(report, id), undefined, `${id}: ${all}`);
    }
  });
});
