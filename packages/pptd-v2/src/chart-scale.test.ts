import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chartFrame } from "./chart-frame.js";
import { categoricalChartModel } from "./chart-semantics.js";
import {
  CHART_TEXT_PX,
  boundScale,
  chartLayout,
  chartNumberFormatCode,
  chartZeroHiddenFormatCode,
  formatChartValueWithCode,
  isPercentFormatCode,
  niceScale,
  resolveAxisFormatCode,
  widestTickText,
} from "./chart-layout.js";

describe("chart number formats and bounded axes", () => {
  it("formats axis labels from the fitted ticks rather than the initial integer domain", () => {
    const model = categoricalChartModel({
      series: [{ type: "line", name: "v" }],
      data: {
        cols: ["Q", "v"],
        rows: [
          ["A", 1],
          ["B", 5],
        ],
      },
    });
    const frame = chartFrame(model, { bounds: [0, 0, 400, 220], labels: true });
    assert.equal(model.scale.tickDecimals, 0);
    assert.equal(frame.scale?.tickDecimals, 1);
    assert.equal(frame.primaryAxisFormatCode, "#,##0.0");
  });
  it("keeps finite ordered ticks for constant extremes, adjacent floats and subnormal spans", () => {
    for (const values of [
      [Number.MAX_VALUE],
      [-Number.MAX_VALUE],
      [0, 5 * Number.MIN_VALUE],
      [1e308, 1.0000000000000002e308],
    ]) {
      const scale = niceScale(values);
      assert.ok(scale.step > 0 && Number.isFinite(scale.step));
      assert.ok(scale.min <= Math.min(...values) && scale.max >= Math.max(...values));
      assert.ok(scale.ticks.length >= 2 && scale.ticks.length < 10);
      assert.ok(scale.ticks.every((tick, i, ticks) => Number.isFinite(tick) && (!i || tick > ticks[i - 1]!)));
    }
    const locked = boundScale(niceScale([0, 10]), { min: -1e308, max: 1e308 }, 4);
    assert.deepEqual(locked.ticks, [-1e308, -5e307, 0, 5e307, 1e308]);
    assert.equal(formatChartValueWithCode(5e-301, chartNumberFormatCode(301)), "5.0E-301");
  });

  it("formats values according to explicit Excel formatCode and resolves axis format", () => {
    assert.equal(formatChartValueWithCode(0.9714, "0.00%"), "97.14%");
    assert.equal(formatChartValueWithCode(-0.064, "0%"), "−6%");
    assert.equal(formatChartValueWithCode(2.18, "0%"), "218%");
    assert.equal(formatChartValueWithCode(1466, "#,##0"), "1,466");
    assert.equal(formatChartValueWithCode(1466, "0"), "1466");
    assert.equal(formatChartValueWithCode(12.5, '0.0"万"'), "12.5万");
    assert.equal(formatChartValueWithCode(0, "#,##0;-#,##0;;"), "");
    assert.equal(formatChartValueWithCode(-1.2, "0.00_);[Red]\\(0.00\\)"), "(1.20)");
    assert.equal(formatChartValueWithCode(3.5, "General", 1), "3.5");
    assert.equal(isPercentFormatCode("0.00%"), true);
    assert.equal(isPercentFormatCode('0.0"%"'), false);
    assert.equal(chartZeroHiddenFormatCode("#,##0;-#,##0;;"), "#,##0;-#,##0;;");

    const pctScale = niceScale([-0.06, 2.18], { includeZero: true });
    assert.equal(resolveAxisFormatCode(["0.00%"], pctScale), "0%");
    assert.equal(resolveAxisFormatCode([undefined], pctScale), chartNumberFormatCode(pctScale.tickDecimals));
    assert.equal(widestTickText(pctScale, "0%"), "−50%");
    assert.equal(widestTickText(niceScale([0, 2.18], { includeZero: true }), "0%"), "100%");
  });

  it("distinguishes blanks from zero, preserves optional decimals and renders fractional days", () => {
    for (const missing of [null, undefined, NaN, Infinity, -Infinity]) {
      assert.equal(formatChartValueWithCode(missing, "0.00"), "");
      assert.equal(formatChartValueWithCode(missing), "");
    }
    assert.equal(formatChartValueWithCode(0, "0.00_"), "0.00");
    assert.equal(formatChartValueWithCode(105, "0.###"), "105");
    assert.equal(formatChartValueWithCode(16434, "#,##0.###"), "16,434");
    assert.equal(formatChartValueWithCode(105.25, "0.###"), "105.25");
    assert.equal(formatChartValueWithCode(0.7736, "hh:mm"), "18:33");
    assert.equal(formatChartValueWithCode(0.125, "h:mm"), "3:00");
    assert.equal(formatChartValueWithCode(0.7736, "hh:mm:ss"), "18:33:59");
    assert.equal(formatChartValueWithCode(0.999999, "hh:mm:ss"), "00:00:00");
  });

  it("reserves explicit newline rows in category labels even when each line fits the slot", () => {
    const base = {
      legend: { show: false, position: "right" as const },
      legendItems: [],
      widestTickLabel: "100",
    };
    const single = chartLayout(
      { w: 162, h: 131 },
      {
        ...base,
        compact: true,
        hideValueAxisLabels: true,
        title: "指标规模",
        widestCategoryLabel: "核心入账金额",
        categoryLabels: ["核心入账金额"],
        categoryCount: 1,
      },
    );
    const twoLine = chartLayout(
      { w: 162, h: 131 },
      {
        ...base,
        compact: true,
        hideValueAxisLabels: true,
        title: "指标规模",
        widestCategoryLabel: "核心入账金额\n（单位：亿元）",
        categoryLabels: ["核心入账金额\n（单位：亿元）"],
        categoryCount: 1,
      },
    );
    assert.ok(twoLine.categoryBand!.h >= single.categoryBand!.h + CHART_TEXT_PX.category);
    assert.ok(twoLine.plot.y + twoLine.plot.h <= twoLine.categoryBand!.y);
    assert.ok(twoLine.plot.h < single.plot.h);
  });

  it("keeps small explicit intervals distinct without changing the opposite bound", () => {
    const base = niceScale([0, 5]);
    const scale = boundScale(base, { max: 0.0001 }, 5);
    assert.equal(scale.min, 0);
    assert.equal(scale.max, 0.0001);
    assert.equal(scale.step, 0.00002);
    assert.equal(new Set(scale.ticks).size, 6);
    assert.equal(boundScale(base, { min: 5, max: 3 }), base);
  });

  it("caps excessive fraction placeholders in user-supplied number formats", () => {
    assert.doesNotThrow(() => formatChartValueWithCode(1, "0." + "0".repeat(120)));
  });
});
