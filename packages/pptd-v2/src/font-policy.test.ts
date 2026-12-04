import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHART_FONT_FACE as CHART_LAYOUT_MARKER } from "./chart-layout.js";
import {
  CHART_FONT_FACE,
  DEFAULT_FONT_PAIR,
  fontCss,
  isSlideFont,
  normalizeFontFamily,
  normalizePageFonts,
  resolveFontPair,
} from "./font-policy.js";

describe("slide font policy", () => {
  it("keeps the chart marker identical in both modules", () => {
    assert.equal(CHART_FONT_FACE, CHART_LAYOUT_MARKER);
    assert.equal(CHART_FONT_FACE, `${DEFAULT_FONT_PAIR.latin}***${DEFAULT_FONT_PAIR.ea}`);
  });

  it("builds a CSS stack with latin before the East Asian fallbacks", () => {
    assert.equal(fontCss({ latin: "Georgia", ea: "楷体" }), 'Georgia, "楷体", KaiTi, "Kaiti SC", sans-serif');
    assert.equal(fontCss("宋体"), 'Arial, "宋体", SimSun, "Songti SC", sans-serif');
    assert.equal(fontCss(undefined), 'Arial, "微软雅黑", "Microsoft YaHei", "PingFang SC", sans-serif');
  });

  it("recognises common Office/WPS faces and bundled SlideStudio faces", () => {
    assert.equal(isSlideFont("微软雅黑"), true);
    assert.equal(isSlideFont("arial"), true);
    assert.equal(isSlideFont("MiSans"), false);
    assert.equal(isSlideFont("Noto Sans SC"), true);
    assert.equal(isSlideFont("Noto Sans SC Black"), true);
    assert.equal(isSlideFont("Noto Serif SC"), true);
    assert.equal(isSlideFont("LXGW WenKai Lite"), true);
    assert.equal(isSlideFont("Smiley Sans"), true);
    assert.equal(isSlideFont("IBM Plex Sans"), true);
    assert.equal(isSlideFont("Space Grotesk"), true);
    assert.equal(isSlideFont("Inter"), true);
    assert.equal(isSlideFont("Unna"), true);
    assert.equal(isSlideFont("Maple Mono"), true);
    assert.equal(isSlideFont("思源宋体"), false);
    assert.deepEqual(resolveFontPair("Noto Sans SC"), { latin: "Arial", ea: "Noto Sans SC" });
    assert.deepEqual(resolveFontPair("Noto Serif SC"), { latin: "Arial", ea: "Noto Serif SC" });
    assert.deepEqual(resolveFontPair({ latin: "IBM Plex Sans", ea: "Noto Sans SC" }), {
      latin: "IBM Plex Sans",
      ea: "Noto Sans SC",
    });
    assert.deepEqual(resolveFontPair({ latin: "Arial", ea: "思源宋体" }), {
      latin: "Arial",
      ea: "思源宋体",
    });
  });

  it("preserves bundled expressive faces and maps unbundled faces to the closest common face", () => {
    assert.deepEqual(normalizeFontFamily("微软雅黑"), { fontFamily: "微软雅黑" });
    assert.deepEqual(normalizeFontFamily("MiSans"), {
      fontFamily: "微软雅黑",
      note: "字体「MiSans」换成「微软雅黑」",
    });
    assert.deepEqual(normalizeFontFamily("Noto Sans SC"), { fontFamily: "Noto Sans SC" });
    assert.deepEqual(normalizeFontFamily("Noto Serif SC"), { fontFamily: "Noto Serif SC" });
    assert.deepEqual(normalizeFontFamily("LXGW WenKai Lite"), { fontFamily: "LXGW WenKai Lite" });
    assert.deepEqual(normalizeFontFamily("Smiley Sans"), { fontFamily: "Smiley Sans" });
    assert.deepEqual(normalizeFontFamily("Unna"), { fontFamily: "Unna" });
    assert.deepEqual(normalizeFontFamily({ latin: "Space Grotesk", ea: "Noto Sans SC Black" }), {
      fontFamily: { latin: "Space Grotesk", ea: "Noto Sans SC Black" },
    });
    assert.deepEqual(normalizeFontFamily({ latin: "Maple Mono", ea: "Noto Sans SC" }), {
      fontFamily: { latin: "Maple Mono", ea: "Noto Sans SC" },
    });
    assert.deepEqual(normalizeFontFamily("思源宋体"), {
      fontFamily: "宋体",
      note: "字体「思源宋体」换成「宋体」",
    });
    assert.deepEqual(normalizeFontFamily("得意黑"), {
      fontFamily: "楷体",
      note: "字体「得意黑」换成「楷体」",
    });
    assert.deepEqual(normalizeFontFamily("Oranienbaum"), {
      fontFamily: "宋体",
      note: "字体「Oranienbaum」换成「宋体」",
    });
    assert.deepEqual(normalizeFontFamily("QuattrocentoSans"), {
      fontFamily: "微软雅黑",
      note: "字体「QuattrocentoSans」换成「微软雅黑」",
    });
    assert.deepEqual(normalizeFontFamily("JetBrains Mono"), {
      fontFamily: "Courier New",
      note: "字体「JetBrains Mono」换成「Courier New」",
    });
    const pair = normalizeFontFamily({ latin: "Liter", ea: "Source Han Sans" });
    assert.deepEqual(pair.fontFamily, { latin: "Arial", ea: "微软雅黑" });
    assert.match(pair.note ?? "", /Liter.*Source Han Sans/);
  });

  it("rewrites unbundled fonts in a page and keeps bundled expressive faces intact", () => {
    const page = {
      id: "p1",
      elements: [
        { elementType: "text", content: { text: "标题", fontFamily: "Source Han Sans" } },
        {
          elementType: "text",
          fontFamily: "Oranienbaum",
          content: { text: "正文", fontFamily: { latin: "IBM Plex Sans", ea: "Noto Sans SC" } },
        },
      ],
      theme: { textStyles: { title: { fontFamily: "思源宋体" } } },
    };
    const notes = normalizePageFonts(page);
    const elements = page.elements as Array<{
      fontFamily?: string;
      content: { fontFamily: string | { latin: string; ea: string } };
    }>;
    assert.equal(elements[0]?.content.fontFamily, "微软雅黑");
    assert.deepEqual(elements[1]?.content.fontFamily, { latin: "IBM Plex Sans", ea: "Noto Sans SC" });
    assert.equal(elements[1]?.fontFamily, "宋体");
    assert.equal(page.theme.textStyles.title.fontFamily, "宋体");
    assert.equal(notes.length, 3);
    assert.deepEqual(notes[0], { from: "Source Han Sans", to: "微软雅黑" });
  });

  it("resolves table font from theme body, page body text, or default fallback", async () => {
    const { resolveTableFontPair } = await import("./font-policy.js");
    assert.deepEqual(resolveTableFontPair(undefined, []), { latin: "Arial", ea: "微软雅黑" });
    assert.deepEqual(
      resolveTableFontPair(
        { textStyles: { body: { fontFamily: { latin: "IBM Plex Sans", ea: "Noto Sans SC" } } } },
        [],
      ),
      { latin: "IBM Plex Sans", ea: "Noto Sans SC" },
    );
    assert.deepEqual(
      resolveTableFontPair(undefined, [
        { elementType: "text", content: { fontSize: 11, fontFamily: { latin: "Maple Mono", ea: "Noto Sans SC" } } },
        { elementType: "text", content: { fontSize: 14, fontFamily: { latin: "IBM Plex Sans", ea: "Noto Sans SC" } } },
        { elementType: "text", content: { fontSize: 13, fontFamily: { latin: "IBM Plex Sans", ea: "Noto Sans SC" } } },
      ]),
      { latin: "IBM Plex Sans", ea: "Noto Sans SC" },
    );
  });
});
