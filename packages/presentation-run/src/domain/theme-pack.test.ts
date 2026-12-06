import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEmptyProject, loadProject, saveProject } from "@open-slidestudio/pptd-v2";
import { classifyBriefKind } from "./compose-ir.js";
import { executeGenerateTool, type AgentToolState } from "./agent-tools.js";
import { persistPageKey } from "./layout-qa.js";
import { loadPlaybook } from "./playbook.js";
import { stableSha256 } from "./run-ledger.js";
import {
  KIND_THEME_PACK_ERROR,
  MISSING_THEME_PACK_ERROR,
  PACK_COLOR_ERROR,
  chosenThemePacksFrom,
  extractColorPaletteHexes,
  kindThemePackIssue,
  packColorWriteContextFrom,
  parseThemePackId,
  sourceIdList,
} from "./theme-pack.js";
import {
  BEILU_H1,
  QINGLAN_INTRO,
  CHENGGUANG_MONTHLY,
  HARNESS_NOT_MONTHLY,
  LEARN_SHARE,
  LEARN_SHARE_CHAPTERS,
  COVER_ONLY,
} from "./compose-ir.test.js";
import type { SkillPageInput } from "./skill-pages.js";

function fillEl(color: string): SkillPageInput["elements"][number] {
  return {
    elementId: "cl-bg",
    elementType: "shape",
    shapeName: "rect",
    bounds: [0, 0, 960, 540],
    fill: { type: "solid", color },
  };
}

function textEl(
  id: string,
  text: string,
  bounds: [number, number, number, number],
  color = "#FFFFFF",
): SkillPageInput["elements"][number] {
  return {
    elementId: id,
    elementType: "text",
    bounds,
    content: { text, fontSize: 18, color },
  };
}

function coverPage(id: string, title: string, fillColor = "#06223F", textColor = "#FFFFFF"): SkillPageInput {
  return {
    id,
    pageType: "cover",
    elements: [fillEl(fillColor), textEl("t", title, [80, 160, 800, 80], textColor)],
  };
}

function closerPage(id: string, fillColor = "#06223F"): SkillPageInput {
  return {
    id,
    pageType: "final",
    elements: [
      fillEl(fillColor),
      textEl("title", "结束页 · 结构验收", [52, 80, 760, 60]),
      textEl("recap", "两页均有可读正文，layout-qa 通过。", [52, 176, 856, 60]),
      textEl("ask", "下次只补视觉审查员，不伪造 pass。", [52, 294, 856, 80]),
    ],
  };
}

function stateFor(brief: string, designSystemId?: string): AgentToolState {
  return {
    brief,
    playbook: loadPlaybook({
      designSystemId,
      hostDefaults: false,
    }),
    todos: [],
    researchNotes: [],
    writtenPages: [],
  };
}

describe("theme pack parse from catalog ids", () => {
  it("parses group/slug, preview, design.md, numbered work guide, and verdigris alias", () => {
    assert.equal(parseThemePackId("work/verdigris-ledger-monthly"), "work/verdigris-ledger-monthly");
    assert.equal(parseThemePackId("openkimi-preview:work/verdigris-ledger-monthly"), "work/verdigris-ledger-monthly");
    assert.equal(
      parseThemePackId("openkimi:reference/design_system/work/verdigris-ledger-monthly/design.md"),
      "work/verdigris-ledger-monthly",
    );
    assert.equal(
      parseThemePackId("reference/design_system/03_work/03/en/verdigris-ledger-monthly.md"),
      "work/verdigris-ledger-monthly",
    );
    assert.equal(parseThemePackId("work/verdigris"), "work/verdigris-ledger-monthly");
    assert.equal(
      parseThemePackId("openkimi:reference/design_system/02_business/04/en/verdigris.md"),
      "work/verdigris-ledger-monthly",
    );
    assert.equal(
      parseThemePackId("openkimi:reference/design_system/consulting/forest-transformation/design.md"),
      "consulting/forest-transformation",
    );
    assert.equal(parseThemePackId("agent-self-directed-plan"), undefined);
    assert.equal(parseThemePackId("openkimi:SKILL.md"), undefined);
    assert.equal(parseThemePackId("openkimi:reference/slides_categories/management-report.md"), undefined);
  });
});

describe("kind vs chosen theme pack disagreement", () => {
  it("requires scene-fit packs for the added office genres", () => {
    const performance = "个人年中述职报告：目标达成、代表项目、能力复盘和下半年计划。";
    const workReport = "项目阶段工作汇报：进度、交付、风险、资源和下周计划。";
    const teaching = "高中物理教学课件：概念、例题、课堂练习与小结。";
    const training = "新员工培训课件：流程、案例、练习和检查清单。";
    const proposal = "仓储自动化项目立项方案：现状、方案、投入、风险和决策事项。";

    for (const brief of [performance, workReport]) {
      assert.equal(kindThemePackIssue({ brief })?.code, MISSING_THEME_PACK_ERROR);
      assert.equal(kindThemePackIssue({ brief, adoptedSourceIds: ["work/verdigris-ledger-monthly"] }), undefined);
      assert.equal(kindThemePackIssue({ brief, adoptedSourceIds: ["consulting/atelier-mineral-daylight"] }), undefined);
      assert.equal(
        kindThemePackIssue({ brief, adoptedSourceIds: ["academic/oxford-meridian-defense"] })?.code,
        KIND_THEME_PACK_ERROR,
      );
    }

    for (const brief of [teaching, training]) {
      assert.equal(kindThemePackIssue({ brief })?.code, MISSING_THEME_PACK_ERROR);
      assert.equal(kindThemePackIssue({ brief, adoptedSourceIds: ["academic/mochi-bento-workshop"] }), undefined);
      assert.equal(kindThemePackIssue({ brief, adoptedSourceIds: ["consulting/atelier-mineral-daylight"] }), undefined);
      assert.equal(
        kindThemePackIssue({ brief, adoptedSourceIds: ["work/verdigris-ledger-monthly"] })?.code,
        KIND_THEME_PACK_ERROR,
      );
    }

    assert.equal(kindThemePackIssue({ brief: proposal })?.code, MISSING_THEME_PACK_ERROR);
    for (const pack of [
      "consulting/forest-transformation",
      "finance/burgundy-equity-research",
      "work/terracotta-warm-annual",
    ]) {
      assert.equal(kindThemePackIssue({ brief: proposal, adoptedSourceIds: [pack] }), undefined);
    }
    assert.equal(
      kindThemePackIssue({ brief: proposal, adoptedSourceIds: ["academic/oxford-meridian-defense"] })?.code,
      KIND_THEME_PACK_ERROR,
    );
  });

  it("refuses board H1 + 澄光 monthly chrome, allows consulting, refuses empty adopt", () => {
    assert.equal(classifyBriefKind(BEILU_H1), "board-h1");
    const jade = kindThemePackIssue({
      brief: BEILU_H1,
      adoptedSourceIds: ["work/verdigris-ledger-monthly"],
    });
    assert.equal(jade?.code, KIND_THEME_PACK_ERROR);
    assert.equal(jade?.packId, "work/verdigris-ledger-monthly");
    const numbered = kindThemePackIssue({
      brief: BEILU_H1,
      adoptedSourceIds: ["openkimi:reference/design_system/03_work/03/en/verdigris-ledger-monthly.md"],
    });
    assert.equal(numbered?.packId, "work/verdigris-ledger-monthly");
    const academic = kindThemePackIssue({
      brief: BEILU_H1,
      designSystemId: "academic/oxford-meridian-defense",
    });
    assert.equal(academic?.family, "academic");
    assert.equal(
      kindThemePackIssue({
        brief: BEILU_H1,
        adoptedSourceIds: ["consulting/forest-transformation"],
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: BEILU_H1,
        adoptedSourceIds: ["agent-self-directed-plan"],
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(kindThemePackIssue({ brief: BEILU_H1 })?.code, MISSING_THEME_PACK_ERROR);
  });

  it("refuses product-intro + work 经营月报 layouts, allows consulting", () => {
    assert.equal(classifyBriefKind(QINGLAN_INTRO), "product-intro");
    const work = kindThemePackIssue({
      brief: QINGLAN_INTRO,
      adoptedSourceIds: ["work/terracotta-warm-annual"],
    });
    assert.equal(work?.code, KIND_THEME_PACK_ERROR);
    assert.equal(work?.family, "work");
    assert.equal(
      kindThemePackIssue({
        brief: QINGLAN_INTRO,
        adoptedSourceIds: ["consulting/forest-transformation"],
      }),
      undefined,
    );
    assert.equal(kindThemePackIssue({ brief: QINGLAN_INTRO })?.code, MISSING_THEME_PACK_ERROR);
  });

  it("keeps 澄光 monthly on work/warm-jade and does not lock other/cover briefs", () => {
    assert.equal(
      kindThemePackIssue({
        brief: CHENGGUANG_MONTHLY,
        adoptedSourceIds: ["work/verdigris-ledger-monthly"],
      }),
      undefined,
    );
    assert.equal(kindThemePackIssue({ brief: CHENGGUANG_MONTHLY }), undefined);
    assert.equal(
      kindThemePackIssue({
        brief: HARNESS_NOT_MONTHLY,
        adoptedSourceIds: ["work/verdigris-ledger-monthly"],
      }),
      undefined,
    );
    assert.equal(kindThemePackIssue({ brief: HARNESS_NOT_MONTHLY }), undefined);
  });

  it("requires an academic pack for 开题答辩 and refuses empty or 澄光 adopt", () => {
    const defense = "开题报告：城市热岛。只有方法边界，没有实验数据。";
    assert.equal(classifyBriefKind(defense), "academic");
    assert.equal(kindThemePackIssue({ brief: defense })?.code, MISSING_THEME_PACK_ERROR);
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: ["work/verdigris-ledger-monthly"],
      })?.code,
      KIND_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: ["academic/oxford-meridian-defense"],
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: sourceIdList({ sourceId: "academic/oxford-meridian-defense" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: sourceIdList({
          item: { kind: "academic", name: "oxford-meridian-defense" },
        }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: sourceIdList({ kind: "academic", name: "meridian" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: sourceIdList({ kind: "promotion", name: "cobalt-product-launch" }),
      })?.code,
      KIND_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: sourceIdList({ sourceId: "agent-self-directed-plan" }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: defense,
        adoptedSourceIds: sourceIdList({ kind: "academic" }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    const personalDefense = "做一次硕士「个人答辩」。开题答辩，约 16 页。不是经营月报，不是学习分享。";
    assert.equal(classifyBriefKind(personalDefense), "academic");
    assert.equal(kindThemePackIssue({ brief: personalDefense })?.code, MISSING_THEME_PACK_ERROR);
    assert.equal(
      kindThemePackIssue({
        brief: personalDefense,
        adoptedSourceIds: sourceIdList({ sourceId: "academic/oxford-meridian-defense" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: personalDefense,
        adoptedSourceIds: sourceIdList({ packId: "academic/oxford-meridian-defense" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: personalDefense,
        adoptedSourceIds: sourceIdList({ id: "academic/oxford-meridian-defense" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: personalDefense,
        adoptedSourceIds: sourceIdList({ id: "1_cover" }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
  });

  it("requires consulting or promotion for 学习分享 and refuses empty / 澄光 / academic / finance adopt", () => {
    assert.equal(classifyBriefKind(LEARN_SHARE), "learn-share");
    assert.equal(kindThemePackIssue({ brief: LEARN_SHARE })?.code, MISSING_THEME_PACK_ERROR);
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["agent-self-directed-plan"],
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["work/verdigris-ledger-monthly"],
      })?.code,
      KIND_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["academic/oxford-meridian-defense"],
      })?.family,
      "academic",
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["finance/obsidian-gold-ledger"],
      })?.family,
      "finance",
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["consulting/forest-transformation"],
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["promotion/cobalt-product-launch"],
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["openkimi:reference/design_system/01_strategy/04/en/forest-transformation.md"],
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: ["openkimi:reference/design_system/04_promotion/02/en/cobalt-product-launch.md"],
      }),
      undefined,
    );
    assert.deepEqual(sourceIdList({ item: "consulting/forest-transformation" }), ["consulting/forest-transformation"]);
    assert.deepEqual(
      sourceIdList({
        item: "openkimi:reference/design_system/01_strategy/04/en/forest-transformation.md",
      }),
      ["openkimi:reference/design_system/01_strategy/04/en/forest-transformation.md"],
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({
          item: "openkimi:reference/design_system/01_strategy/04/en/forest-transformation.md",
        }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ item: "openkimi-preview:promotion/cobalt-product-launch" }),
      }),
      undefined,
    );
    assert.deepEqual(sourceIdList({ sourceId: "consulting/forest-transformation" }), [
      "consulting/forest-transformation",
    ]);
    assert.deepEqual(sourceIdList({ item: { sourceId: "promotion/cobalt-product-launch" } }), [
      "promotion/cobalt-product-launch",
    ]);
    assert.deepEqual(sourceIdList({ kind: "promotion", name: "cobalt-product-launch" }), [
      "promotion/cobalt-product-launch",
    ]);
    assert.deepEqual(sourceIdList({ item: { kind: "academic", name: "oxford-meridian-defense" } }), [
      "academic/oxford-meridian-defense",
    ]);
    assert.deepEqual(sourceIdList({ kind: "academic", name: "meridian" }), ["academic/meridian"]);
    assert.deepEqual(sourceIdList({ kind: "finance", name: "obsidian-gold-ledger" }), ["finance/obsidian-gold-ledger"]);
    assert.deepEqual(sourceIdList({ kind: "01_strategy", name: "forest-transformation" }), [
      "consulting/forest-transformation",
    ]);
    assert.deepEqual(sourceIdList({ sourceId: {} }), []);
    assert.deepEqual(sourceIdList({ kind: "academic" }), []);
    assert.deepEqual(sourceIdList({ name: "oxford-meridian-defense" }), []);
    assert.deepEqual(sourceIdList({ id: "consulting/forest-transformation" }), ["consulting/forest-transformation"]);
    assert.deepEqual(sourceIdList({ packId: "academic/oxford-meridian-defense" }), [
      "academic/oxford-meridian-defense",
    ]);
    assert.deepEqual(sourceIdList({ item: { packId: "promotion/cobalt-product-launch" } }), [
      "promotion/cobalt-product-launch",
    ]);
    assert.deepEqual(sourceIdList({ id: {} }), []);
    assert.deepEqual(sourceIdList({ packId: {} }), []);
    assert.deepEqual(sourceIdList({ id: "1_cover" }), ["1_cover"]);
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ sourceId: "consulting/forest-transformation" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({
          item: { sourceId: "openkimi-preview:promotion/cobalt-product-launch" },
        }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ kind: "promotion", name: "cobalt-product-launch" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ kind: "finance", name: "obsidian-gold-ledger" }),
      })?.family,
      "finance",
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ sourceId: {} }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ kind: "promotion" }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ id: "consulting/forest-transformation" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ packId: "promotion/cobalt-product-launch" }),
      }),
      undefined,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ id: {} }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ packId: {} }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE,
        adoptedSourceIds: sourceIdList({ id: "1_cover" }),
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
    assert.equal(classifyBriefKind(LEARN_SHARE_CHAPTERS), "learn-share");
    assert.equal(kindThemePackIssue({ brief: LEARN_SHARE_CHAPTERS })?.code, MISSING_THEME_PACK_ERROR);
    assert.equal(
      kindThemePackIssue({
        brief: LEARN_SHARE_CHAPTERS,
        adoptedSourceIds: ["agent-self-directed-plan"],
      })?.code,
      MISSING_THEME_PACK_ERROR,
    );
  });

  it("does not close retail-monthly or cover-only empty adopt", () => {
    assert.equal(kindThemePackIssue({ brief: CHENGGUANG_MONTHLY }), undefined);
    assert.equal(kindThemePackIssue({ brief: COVER_ONLY }), undefined);
    assert.equal(kindThemePackIssue({ brief: HARNESS_NOT_MONTHLY }), undefined);
  });

  it("does not refuse a user-explicit 澄光 pack, but still refuses an extra work adopt", () => {
    assert.equal(
      kindThemePackIssue({
        brief: BEILU_H1,
        designSystemId: "work/verdigris-ledger-monthly",
        userExplicitPack: true,
      }),
      undefined,
    );
    const extra = kindThemePackIssue({
      brief: BEILU_H1,
      designSystemId: "consulting/forest-transformation",
      userExplicitPack: true,
      adoptedSourceIds: ["work/verdigris-ledger-monthly"],
    });
    assert.equal(extra?.packId, "work/verdigris-ledger-monthly");
  });

  it("treats mixed adopt lists as a disagreement when any pack is wrong", () => {
    const packs = chosenThemePacksFrom({
      adoptedSourceIds: [
        "openkimi:SKILL.md",
        "consulting/forest-transformation",
        "openkimi-preview:work/verdigris-ledger-monthly",
      ],
    });
    assert.equal(
      packs.some((row) => row.id === "work/verdigris-ledger-monthly"),
      true,
    );
    const issue = kindThemePackIssue({
      brief: BEILU_H1,
      adoptedSourceIds: [
        "openkimi:SKILL.md",
        "consulting/forest-transformation",
        "openkimi-preview:work/verdigris-ledger-monthly",
      ],
    });
    assert.equal(issue?.packId, "work/verdigris-ledger-monthly");
  });
});

describe("write-time and compose-time kind/theme pack fail-closed", () => {
  it("write_page refuses board H1 with 澄光 pack and still writes consulting", () => {
    const bad = executeGenerateTool(
      "write_page",
      coverPage("cover", "北麓制造 2026 上半年经营汇报"),
      stateFor(BEILU_H1, "work/verdigris-ledger-monthly"),
    );
    assert.equal(bad.ok, false);
    assert.equal((bad.payload as { error?: string }).error, KIND_THEME_PACK_ERROR);
    assert.equal((bad.payload as { painted?: boolean }).painted, false);
    const ok = executeGenerateTool(
      "write_page",
      coverPage("cover", "北麓制造 2026 上半年经营汇报", "#0B241E", "#F4F6F1"),
      stateFor(BEILU_H1, "consulting/forest-transformation"),
    );
    assert.equal(ok.ok, true, ok.detail);
  });

  it("write_todo and compose_deck refuse product-intro with work pack", () => {
    const todo = executeGenerateTool(
      "write_todo",
      {
        items: [
          { pageId: "cover", title: "青岚费控产品介绍", layoutFamily: "cover" },
          { pageId: "final", title: "结束页", layoutFamily: "final" },
        ],
        adoptedSourceIds: ["work/verdigris-ledger-monthly"],
      },
      stateFor(QINGLAN_INTRO),
    );
    assert.equal(todo.ok, false);
    assert.equal((todo.payload as { error?: string }).error, KIND_THEME_PACK_ERROR);

    const composeState = stateFor(QINGLAN_INTRO, "work/terracotta-warm-annual");
    composeState.writtenPages = [coverPage("cover", "青岚费控 · 产品介绍"), closerPage("final")];
    const compose = executeGenerateTool("compose_deck", { title: "青岚费控" }, composeState);
    assert.equal(compose.ok, false);
    assert.equal((compose.payload as { error?: string }).error, KIND_THEME_PACK_ERROR);
    assert.equal((compose.payload as { painted?: boolean }).painted, false);
  });

  it("chengguang monthly can still write the 澄光 work pack", () => {
    const monthly = "澄光生活 2026年7月经营月报。营收 1,860 万，预算达成 93%。约 20 页。";
    const write = executeGenerateTool(
      "write_page",
      coverPage("cover", "澄光生活 2026年7月经营月报", "#0D5C54"),
      stateFor(monthly, "work/verdigris-ledger-monthly"),
    );
    assert.notEqual((write.payload as { error?: string }).error, KIND_THEME_PACK_ERROR);
    assert.notEqual((write.payload as { error?: string }).error, MISSING_THEME_PACK_ERROR);
    assert.equal(write.ok, true, write.detail);
  });

  it("write_page and compose_deck refuse board H1 / product-intro when commit_design adopted no pack", () => {
    const write = executeGenerateTool(
      "write_page",
      coverPage("cover", "北麓制造 2026 上半年经营汇报"),
      stateFor(BEILU_H1),
    );
    assert.equal(write.ok, false);
    assert.equal((write.payload as { error?: string }).error, MISSING_THEME_PACK_ERROR);
    assert.equal((write.payload as { painted?: boolean }).painted, false);

    const composeState = stateFor(QINGLAN_INTRO);
    composeState.writtenPages = [coverPage("cover", "青岚费控 · 产品介绍"), closerPage("final")];
    const compose = executeGenerateTool("compose_deck", { title: "青岚费控" }, composeState);
    assert.equal(compose.ok, false);
    assert.equal((compose.payload as { error?: string }).error, MISSING_THEME_PACK_ERROR);
    assert.equal((compose.payload as { painted?: boolean }).painted, false);
  });

  it("write_page and compose_deck refuse 学习分享 empty adopt and still write consulting/promotion", () => {
    const empty = executeGenerateTool("write_page", coverPage("cover", "把模糊问题变清晰"), stateFor(LEARN_SHARE));
    assert.equal(empty.ok, false);
    assert.equal((empty.payload as { error?: string }).error, MISSING_THEME_PACK_ERROR);
    assert.equal((empty.payload as { painted?: boolean }).painted, false);

    const consulting = executeGenerateTool(
      "write_page",
      coverPage("cover", "把模糊问题变清晰", "#0B241E", "#F4F6F1"),
      stateFor(LEARN_SHARE, "consulting/forest-transformation"),
    );
    assert.equal(consulting.ok, true, consulting.detail);

    const promotion = executeGenerateTool(
      "write_page",
      coverPage("cover", "把模糊问题变清晰", "#090E1A"),
      stateFor(LEARN_SHARE, "promotion/cobalt-product-launch"),
    );
    assert.equal(promotion.ok, true, promotion.detail);

    const composeState = stateFor(LEARN_SHARE);
    composeState.writtenPages = [coverPage("cover", "把模糊问题变清晰"), closerPage("final")];
    const compose = executeGenerateTool("compose_deck", { title: "学习分享" }, composeState);
    assert.equal(compose.ok, false);
    assert.equal((compose.payload as { error?: string }).error, MISSING_THEME_PACK_ERROR);
    assert.equal((compose.payload as { painted?: boolean }).painted, false);
  });
});
