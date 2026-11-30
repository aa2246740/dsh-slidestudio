import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  generationResumeCandidate,
  generationStateCanResume,
  generationTerminalCardModel,
} from "../public/generation-process.js";

describe("settled post-delivery turns and offline terminal card", () => {
  const sid = "s-settled-1";
  const staleReviewExec = {
    status: { kind: "reviewing" },
    recovery: { kind: "continue", reason: "A passing current structural review is required" },
  };

  it("never classifies completed comment edits, discussions, or fault-free complete decks as resumable", () => {
    assert.equal(
      generationResumeCandidate({
        sessionId: sid,
        phase: "edited",
        conversation: { mode: "edit" },
        execution: staleReviewExec,
      }),
      false,
    );
    assert.equal(
      generationStateCanResume(
        {
          binding: { dshSessionId: sid },
          agentStatus: "idle",
          phase: { kind: "edited" },
          conversation: { mode: "edit" },
          execution: staleReviewExec,
        },
        sid,
      ),
      false,
    );
    assert.equal(generationResumeCandidate({ sessionId: sid, phase: "complete", execution: staleReviewExec }), false);
    assert.equal(
      generationResumeCandidate({
        sessionId: sid,
        phase: "failed",
        conversation: { mode: "discuss" },
        execution: staleReviewExec,
      }),
      false,
    );
    assert.equal(
      generationResumeCandidate({
        sessionId: sid,
        phase: "paused",
        conversation: { mode: "generate" },
        execution: staleReviewExec,
      }),
      true,
    );
  });

  it("builds a static warning reconnect card once automatic retries are exhausted", () => {
    const activeOffline = generationTerminalCardModel({ phase: "generating", connectionState: "offline" });
    assert.ok(activeOffline);
    assert.equal(activeOffline.variant, "card");
    assert.equal(activeOffline.tone, "warning");
    assert.equal(activeOffline.badge, "连接已断开");
    assert.equal(activeOffline.title, "无法连接到本地服务");
    assert.equal(activeOffline.recoveryKind, "reconnect");
    assert.equal(activeOffline.statusText, "连接已断开");
    assert.match(activeOffline.summary, /已落盘的页面与进度仍受保护/);

    const settledOffline = generationTerminalCardModel({ phase: "edited", connectionState: "offline" });
    assert.ok(settledOffline);
    assert.equal(settledOffline.recoveryKind, "reconnect");
    assert.match(settledOffline.summary, /当前文稿内容已保存在本地/);
  });
});
