import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pinnedPlaywrightRuntimePath, rasterRuntimeReady, readRenderedLayout, type RasterPage } from "./page-raster.js";

type SyntheticPage = RasterPage & { setContent: (html: string) => Promise<void> };
type SyntheticBrowser = { newPage: () => Promise<SyntheticPage>; close: () => Promise<void> };

describe("rendered bilingual font readiness", () => {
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

  it("checks only the bundled faces actually needed by a node's script content", async () => {
    assert.ok(browser, "pinned Chromium was not launched");
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html>
        <style>
          @font-face {
            font-family: "UnloadedEA";
            src: url("data:font/woff2;base64,") format("woff2");
            font-weight: 700;
          }
          html, body { margin: 0; padding: 0; }
          #slide { position: relative; width: 960px; height: 540px; background: #fff; }
          .el { position: absolute; box-sizing: border-box; }
        </style>
        <div id="slide">
          <div class="el text" data-id="ascii-kpi"
            style="left:40px;top:40px;width:200px;height:48px;font:700 32px Arial, 'UnloadedEA', sans-serif;color:#111">8.4%</div>
        </div>`);
      const asciiReport = await readRenderedLayout(page);
      assert.equal(asciiReport.fontsReady, true, JSON.stringify(asciiReport.hardIssues));

      await page.setContent(`<!doctype html>
        <style>
          @font-face {
            font-family: "UnloadedEA";
            src: url("data:font/woff2;base64,") format("woff2");
            font-weight: 700;
          }
          html, body { margin: 0; padding: 0; }
          #slide { position: relative; width: 960px; height: 540px; background: #fff; }
          .el { position: absolute; box-sizing: border-box; }
        </style>
        <div id="slide">
          <div class="el text" data-id="cjk-title"
            style="left:40px;top:40px;width:300px;height:48px;font:700 32px Arial, 'UnloadedEA', sans-serif;color:#111">听见空间</div>
        </div>`);
      const cjkReport = await readRenderedLayout(page);
      assert.equal(cjkReport.fontsReady, false, "unloaded bundled CJK face on CJK text must still fail fontsReady");
    } finally {
      await page.close();
    }
  });
});
