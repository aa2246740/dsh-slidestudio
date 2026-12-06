/**
 * Browser-evaluated script-aware font readiness check for rendered slides.
 * Bilingual CSS stacks pair Latin faces with bundled East Asian fallbacks;
 * Chromium skips fetching an unused CJK fallback on pure-ASCII nodes, so only
 * bundled faces required by a node's actual script characters are verified.
 */
export async function checkSlideFontsReady(): Promise<boolean> {
  const fonts = document.fonts;
  if (!fonts) return true;
  await fonts.ready;
  if (fonts.status !== "loaded") return false;
  const slide = document.querySelector("#slide");
  if (!slide) return false;
  const normalize = (name: string): string =>
    name
      .replace(/^["']|["']$/g, "")
      .trim()
      .toLowerCase();
  const declared = new Set<string>();
  fonts.forEach((face) => {
    if (face.family) declared.add(normalize(face.family));
  });
  const nodes = Array.from(slide.querySelectorAll(".el.text, .el.chart text, .el.table td, .el.table th"));
  return nodes.every((node) => {
    const text = (node.textContent ?? "").trim();
    if (!text) return true;
    const cs = getComputedStyle(node);
    const prefix = `${cs.fontStyle} ${cs.fontWeight} 12px`;
    if (fonts.check(`${prefix} ${cs.fontFamily}`, text)) return true;
    const families = cs.fontFamily
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (!families.length) return true;
    const first = families[0]!;
    const latinBundled = declared.has(normalize(first)) ? first : undefined;
    const eaBundled = families.slice(latinBundled ? 1 : 0).find((fam) => declared.has(normalize(fam)));
    const latinText = text.replace(/[^\u0021-\u024F]+/g, "");
    const nonLatinText = text.replace(/[\u0000-\u024F]+/g, "");
    if (latinText && latinBundled && !fonts.check(`${prefix} ${latinBundled}`, latinText)) return false;
    if (nonLatinText) {
      const targetEa = eaBundled ?? latinBundled;
      if (targetEa && !fonts.check(`${prefix} ${targetEa}`, nonLatinText)) return false;
    }
    return true;
  });
}
