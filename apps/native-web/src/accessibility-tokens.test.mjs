import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { launchPinnedChromium } from "../../../scripts/lib/pinned-playwright.mjs";
import { server } from "./server.mjs";

const ROOT = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const THEMES = ["warm", "ink"];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "slides-a11y-tokens-"));
const project = path.join(scratch, "project");
let base = "";
/** @type {Awaited<ReturnType<typeof launchPinnedChromium>>} */
let browser;

before(async () => {
  fs.cpSync(path.join(ROOT, "fixtures/okp-yu7-ppt"), project, { recursive: true });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
  browser = await launchPinnedChromium({ headless: true });
});
after(async () => {
  await browser?.close();
  server.close();
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** @param {"hub" | "editor"} surface @param {string} theme @param {"active" | "none"} [forcedColors] */
async function openPage(surface, theme, forcedColors = "none") {
  const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 }, forcedColors });
  await page.addInitScript((/** @type {string} */ value) => localStorage.setItem("oss.theme", value), theme);
  await page.goto(
    surface === "hub" ? `${base}/hub.html` : `${base}/index.html?project=${encodeURIComponent(project)}&workspace=0`,
  );
  if (surface === "editor") {
    await page.locator("#slide .el").first().waitFor({ state: "visible" });
    // The workspace cover lifts only after layout settles; sweeping earlier races it.
    await page.locator("#workspace-cover").waitFor({ state: "hidden" });
  }
  await page.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}" });
  return page;
}

/** @param {string} color */
function channels(color) {
  return (color.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
}
/** @param {string} foreground @param {string} background */
function contrast(foreground, background) {
  const [a, b] = [foreground, background].map((color) => {
    const [red = 0, green = 0, blue = 0] = channels(color).map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  });
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Computed on the page, so a later stylesheet that redefines a token is caught.
 * @param {Awaited<ReturnType<typeof openPage>>} page @param {string[]} names */
function computedTokens(page, names) {
  return page.evaluate((/** @type {string[]} */ tokens) => {
    const probe = document.body.appendChild(document.createElement("i"));
    const entries = tokens.map((name) => {
      probe.style.color = `var(${name})`;
      return [name, getComputedStyle(probe).color];
    });
    probe.remove();
    return Object.fromEntries(entries);
  }, names);
}

const SURFACES = ["--surface", "--bg-app", "--bg-sunken"];
/** @type {Array<[string[], string[], number]>} */
const PAIRS = [
  [["--text", "--text-2", "--text-muted", "--text-faint", "--accent-text", "--w-600"], SURFACES, 4.5],
  [["--accent-text"], ["--accent-soft"], 4.5],
  [["--primary-text"], ["--primary-bg", "--accent-text"], 4.5],
  [["--line", "--line-strong", "--n-400", "--w-500", "--focus-outline"], SURFACES, 3],
];

for (const theme of THEMES) {
  for (const surface of /** @type {const} */ (["hub", "editor"])) {
    test(`${theme} ${surface}: computed text and control tokens meet WCAG 2.2 AA`, async () => {
      const page = await openPage(surface, theme);
      const tokens = await computedTokens(page, [...new Set(PAIRS.flatMap(([a, b]) => [...a, ...b]))]);
      for (const [foregrounds, backgrounds, minimum] of PAIRS) {
        for (const foreground of foregrounds) {
          for (const background of backgrounds) {
            const ratio = contrast(tokens[foreground], tokens[background]);
            assert.ok(ratio >= minimum, `${foreground} on ${background}: ${ratio.toFixed(2)} < ${minimum}`);
          }
        }
      }
      await page.close();
    });

    test(`${theme} ${surface}: every visible control shows the shared ring for keyboard focus`, async () => {
      const page = await openPage(surface, theme);
      if (surface === "editor") {
        await page.locator("#slide .el.text").first().click({ force: true });
        await page.locator("#slide .el.selected").waitFor();
      }
      const [outline, gap] = Object.values(await computedTokens(page, ["--focus-outline", "--surface"]));
      await page.keyboard.press("Tab");
      const rings = await page.evaluate(() => {
        const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, summary")];
        return controls.flatMap((element) => {
          const control = /** @type {HTMLElement} */ (element);
          const size = control.getBoundingClientRect();
          control.focus();
          if (!size.width || document.activeElement !== control) return [];
          const style = getComputedStyle(control);
          const focused = control.getBoundingClientRect();
          return [
            {
              name: control.id || control.className || control.tagName,
              ring: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
              shift: focused.width !== size.width || focused.height !== size.height,
            },
          ];
        });
      });
      assert.ok(rings.length >= (surface === "hub" ? 4 : 30), `only ${rings.length} controls were focusable`);
      assert.deepEqual(
        rings.filter(
          (/** @type {{ ring: string, shift: boolean }} */ entry) =>
            entry.ring !== `solid 2px ${outline}` || entry.shift,
        ),
        [],
      );
      assert.ok(contrast(outline, gap) >= 3, "outline and gap must contrast with each other on any backdrop");
      await page.close();
    });
  }
}

test("pointer clicks draw no ring, and the canvas ring stays outside the document", async () => {
  const page = await openPage("editor", "warm");
  await page.locator("#btn-comments").click();
  assert.equal(
    await page
      .locator("#btn-comments")
      .evaluate((/** @type {HTMLElement} */ node) => getComputedStyle(node).outlineStyle),
    "none",
  );
  await page.locator("#btn-comments").click();

  await page.keyboard.press("Tab");
  await page.locator("#slide").focus();
  const card = await page.locator(".slide-card").evaluate((/** @type {HTMLElement} */ node) => {
    const style = getComputedStyle(node);
    return [style.outlineStyle, style.outlineWidth, style.outlineOffset];
  });
  assert.deepEqual(card, ["solid", "2px", "2px"]);

  await page.locator("#slide .el.text").first().dblclick({ force: true });
  const editing = await page.locator("#slide .el.is-editing").evaluate((/** @type {HTMLElement} */ node) => {
    const style = getComputedStyle(node);
    return { focused: node.matches(":focus-visible"), offset: style.outlineOffset, shadow: style.boxShadow };
  });
  assert.deepEqual(editing, { focused: true, offset: "0px", shadow: "none" });
  await page.close();
});

for (const theme of THEMES) {
  test(`${theme}: forced colours keep the ring in the system Highlight colour`, async () => {
    for (const [surface, selector] of /** @type {const} */ ([
      ["hub", ".prompt-main textarea"],
      ["editor", "#btn-export"],
    ])) {
      const page = await openPage(surface, theme, "active");
      await page.keyboard.press("Tab");
      await page.locator(selector).focus();
      const ring = await page.locator(selector).evaluate((/** @type {HTMLElement} */ node) => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = "Highlight";
        const highlight = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(node);
        return { style: style.outlineStyle, width: style.outlineWidth, system: style.outlineColor === highlight };
      });
      assert.deepEqual(ring, { style: "solid", width: "2px", system: true }, `${surface} ${selector}`);
      await page.close();
    }
  });
}
