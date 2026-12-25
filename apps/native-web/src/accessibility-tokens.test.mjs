import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const PUBLIC = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../public");
const tokensCss = fs.readFileSync(path.join(PUBLIC, "tokens.css"), "utf8");
const stylesCss = fs.readFileSync(path.join(PUBLIC, "styles.css"), "utf8");
const hubCss = fs.readFileSync(path.join(PUBLIC, "hub.css"), "utf8");

/**
 * @param {string} css
 * @param {string} selector
 * @returns {Record<string, string>}
 */
function extractRuleBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `Missing CSS block for ${selector}`);
  /** @type {Record<string, string>} */
  const vars = {};
  for (const [, name, value] of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[name] = value.trim();
  }
  return vars;
}

/**
 * @param {string} name
 * @param {Record<string, string>} themeVars
 * @param {Record<string, string>} [baseVars]
 * @returns {string}
 */
function resolveColor(name, themeVars, baseVars = {}) {
  let current = themeVars[name] ?? baseVars[name];
  for (let depth = 0; depth < 8 && current; depth += 1) {
    const varMatch = current.match(/^var\((--[a-z0-9-]+)\)$/i);
    if (!varMatch) break;
    current = themeVars[varMatch[1]] ?? baseVars[varMatch[1]];
  }
  assert.ok(current && /^#[0-9a-f]{6}$/i.test(current), `Expected hex color for ${name}, got ${current}`);
  return current.toLowerCase();
}

/**
 * @param {string} hex
 * @returns {number}
 */
function relativeLuminance(hex) {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((part) => {
    const v = parseInt(part, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/**
 * @param {string} fgHex
 * @param {string} bgHex
 * @returns {number}
 */
function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("WCAG 2.2 AA contrast tokens and dual-ring focus indicators", () => {
  const warmVars = extractRuleBlock(tokensCss, ":root");
  const inkVars = extractRuleBlock(tokensCss, ':root[data-theme="ink"]');

  /** @type {Array<[string, Record<string, string>, Record<string, string>]>} */
  const themes = [
    ["Warm", warmVars, {}],
    ["Ink", inkVars, warmVars],
  ];

  for (const [themeName, vars, base] of themes) {
    it(`${themeName} theme text tokens meet >= 4.5:1 contrast (SC 1.4.3)`, () => {
      const surfaces = ["--surface", "--bg-app", "--bg-sunken"];
      for (const fgToken of ["--text-faint", "--w-500"]) {
        const fg = resolveColor(fgToken, vars, base);
        for (const bgToken of surfaces) {
          const bg = resolveColor(bgToken, vars, base);
          const ratio = contrastRatio(fg, bg);
          assert.ok(
            ratio >= 4.5,
            `${themeName} ${fgToken} (${fg}) on ${bgToken} (${bg}) ratio ${ratio.toFixed(2)} < 4.5`,
          );
        }
      }
      const accentText = resolveColor("--accent-text", vars, base);
      const accentSoft = resolveColor("--accent-soft", vars, base);
      const accentRatio = contrastRatio(accentText, accentSoft);
      assert.ok(
        accentRatio >= 4.5,
        `${themeName} --accent-text (${accentText}) on --accent-soft (${accentSoft}) ratio ${accentRatio.toFixed(2)} < 4.5`,
      );
    });

    it(`${themeName} theme non-text UI tokens meet >= 3.0:1 contrast (SC 1.4.11)`, () => {
      const surfaces = ["--surface", "--bg-app", "--bg-sunken"];
      for (const uiToken of ["--n-400", "--line", "--line-strong", "--focus-outline"]) {
        const fg = resolveColor(uiToken, vars, base);
        for (const bgToken of surfaces) {
          const bg = resolveColor(bgToken, vars, base);
          const ratio = contrastRatio(fg, bg);
          assert.ok(
            ratio >= 3.0,
            `${themeName} ${uiToken} (${fg}) on ${bgToken} (${bg}) ratio ${ratio.toFixed(2)} < 3.0`,
          );
        }
      }
    });
  }

  it("defines shared dual-color focus indicator tokens and forced-colors fallback", () => {
    assert.ok(warmVars["--focus-outline"], "defines --focus-outline");
    assert.ok(warmVars["--focus-gap-color"], "defines --focus-gap-color");
    assert.ok(warmVars["--focus-outline-width"], "defines --focus-outline-width");
    assert.ok(warmVars["--focus-outline-offset"], "defines --focus-outline-offset");
    assert.ok(warmVars["--focus-ring"], "defines --focus-ring");
    assert.match(
      tokensCss,
      /:focus-visible\s*\{[^}]*outline:\s*var\(--focus-outline-width\)\s+solid\s+var\(--focus-outline\)/,
    );
    assert.match(tokensCss, /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*Highlight/);
  });

  it("does not suppress focus outlines on the eight audited interactive control groups", () => {
    /** @type {Array<[string, RegExp]>} */
    const forbiddenOutlineNone = [
      [stylesCss, /\.work-empty\s+button:focus-visible\s*\{[^}]*outline:\s*(none|0)/],
      [stylesCss, /\.agent-attachment-chip\s*>\s*button:focus-visible\s*\{[^}]*outline:\s*(none|0)/],
      [stylesCss, /\.insert-toolbar\s+\.insert-btn:focus-visible\s*\{[^}]*outline:\s*(none|0)/],
      [stylesCss, /\.side-panel-head\s+\.icon-btn:focus-visible\s*\{[^}]*outline:\s*(none|0)/],
      [stylesCss, /#property-panel\s+\.ctx-icon:focus-visible\s*\{[^}]*outline:\s*(none|0)/],
      [stylesCss, /\.assistant-question-(title|custom):focus(?:-visible)?\s*\{[^}]*outline:\s*(none|0)/],
      [hubCss, /\.pause-steer:focus(?:-visible)?\s*\{[^}]*outline:\s*(none|0)/],
      [hubCss, /\.prompt-main\s+textarea:focus-visible\s*\{[^}]*outline:\s*(none|0)/],
    ];
    for (const [css, pattern] of forbiddenOutlineNone) {
      assert.doesNotMatch(css, pattern, `Unexpected outline suppression matching ${pattern}`);
    }
  });
});
