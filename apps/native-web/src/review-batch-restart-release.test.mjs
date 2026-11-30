import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { acquireProjectLease, releaseProjectLease } from "@open-slidestudio/slides-tools";
import { releaseRestartedReviewBatch } from "./review-batch-restart-release.mjs";
import { REPO_ROOT, pickFreePort, spawnEditorServer, stopEditorServer } from "./testlib/held-lock-harness.mjs";

const GUARD_REL = path.join("_agent", "ai-review-lock.v1.json");
const THREADS_REL = path.join("_agent", "review-threads.v1.json");
const COVER = "pages/1_cover.page";
/** A 1x1 transparent PNG. */
const PNG_DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** @param {{guard?: Record<string, any>, threads?: Record<string, any>[], submissions?: any[]}} [state] */
function fakeStore(state = {}) {
  const store = {
    guard: state.guard,
    threads: state.threads ?? [],
    submissions: state.submissions ?? [],
    /** @type {any[]} */
    upserts: [],
    /** @type {any[]} */
    finished: [],
    removed: 0,
  };
  const deps = {
    readReviewAiGuardFile: () => store.guard,
    removeReviewAiGuard: () => {
      store.removed += 1;
      store.guard = undefined;
    },
    findReviewThread: (/** @type {string} */ _root, /** @type {string} */ pagePath, /** @type {string} */ id) =>
      store.threads.find((thread) => thread.pagePath === pagePath && thread.id === id),
    upsertReviewThread: (
      /** @type {any} */ _native,
      /** @type {string} */ _root,
      /** @type {string} */ pagePath,
      /** @type {any} */ comment,
    ) => store.upserts.push({ pagePath, ...comment }),
    readCommentSubmissions: () => store.submissions,
    finishCommentSubmission: (
      /** @type {string} */ _root,
      /** @type {string} */ id,
      /** @type {string} */ status,
      /** @type {string | undefined} */ error,
    ) => store.finished.push({ id, status, error }),
  };
  return { store, deps };
}

const durableBatch = () => ({
  token: "tok-1",
  items: [
    { pagePath: COVER, commentId: "c1" },
    { pagePath: COVER, commentId: "c2" },
  ],
  expiresAt: Date.now() + 60_000,
});
const runningThreads = () => [
  { pagePath: COVER, id: "c1", revision: 2, aiStatus: "running", aiSubmissionId: "sub-1", scope: { kind: "page" } },
  { pagePath: COVER, id: "c2", revision: 3, aiStatus: "applied", scope: { kind: "page" } },
];

describe("releaseRestartedReviewBatch", () => {
  it("refuses acceptance, a live lease, a foreign token and a non-batch guard", () => {
    const cases = [
      { outcome: "applied", token: "tok-1" },
      { outcome: "cancelled", token: "tok-1", memoryLock: { token: "tok-1" } },
      { outcome: "cancelled", token: "other" },
      { outcome: "cancelled", token: "" },
    ];
    for (const request of cases) {
      const { store, deps } = fakeStore({ guard: durableBatch(), threads: runningThreads() });
      assert.equal(releaseRestartedReviewBatch({}, { root: "/r", ...request }, deps), undefined);
      assert.equal(store.removed, 0);
      assert.equal(store.upserts.length, 0);
    }
    const single = fakeStore({ guard: { token: "tok-1", pagePath: COVER } });
    assert.equal(
      releaseRestartedReviewBatch({}, { root: "/r", token: "tok-1", outcome: "failed" }, single.deps),
      undefined,
    );
    assert.equal(single.store.removed, 0);
  });

  it("hands running comments back, finishes preparing receipts and removes the durable guard", () => {
    const { store, deps } = fakeStore({
      guard: durableBatch(),
      threads: runningThreads(),
      submissions: [
        { id: "sub-0", status: "applied" },
        { id: "sub-1", status: "preparing" },
      ],
    });
    const reply = releaseRestartedReviewBatch(
      {},
      { root: "/r", token: "tok-1", outcome: "failed", failure: "service restarted" },
      deps,
    );
    assert.deepEqual(reply, {
      ok: true,
      outcome: "failed",
      applied: [{ pagePath: COVER, commentId: "c1" }],
      released: true,
      recoveredFromRestart: true,
    });
    assert.equal(store.upserts.length, 1, "only the still-running comment changes");
    assert.equal(store.upserts[0].aiStatus, "failed");
    assert.equal(store.upserts[0].aiError, "service restarted");
    assert.equal(store.upserts[0].revision, 2);
    assert.deepEqual(store.finished, [{ id: "sub-1", status: "failed", error: "service restarted" }]);
    assert.equal(store.removed, 1);
  });

  it("a cancel hands comments back as idle and records the receipt as cancelled", () => {
    const { store, deps } = fakeStore({
      guard: durableBatch(),
      threads: runningThreads(),
      submissions: [{ id: "sub-1", status: "preparing" }],
    });
    const reply = releaseRestartedReviewBatch({}, { root: "/r", token: "tok-1", outcome: "cancelled" }, deps);
    assert.equal(reply?.ok, true);
    assert.equal(store.upserts[0].aiStatus, "idle");
    assert.equal(store.upserts[0].aiError, undefined);
    assert.equal(store.finished[0].status, "cancelled");
  });
});

describe("batch cancel after a real editor restart", () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openslides-restart-release-"));
  const deckDir = path.join(workDir, "deck");
  /** @type {import("node:child_process").ChildProcess | undefined} */
  let proc;
  let port = 0;
  let base = "";

  before(async () => {
    fs.cpSync(path.join(REPO_ROOT, "fixtures", "okp-yu7-ppt"), deckDir, { recursive: true });
    port = await pickFreePort();
    base = `http://127.0.0.1:${port}`;
    proc = await spawnEditorServer(port, deckDir);
  });

  after(async () => {
    await stopEditorServer(proc);
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  /** @param {string} route @param {unknown} body @param {string} [method] */
  async function send(route, body, method = "POST") {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function lockStatus(token = "probe") {
    const query = `project=${encodeURIComponent(deckDir)}&token=${encodeURIComponent(token)}`;
    return (await fetch(`${base}/api/reviews/ai-lock/status?${query}`)).json();
  }

  /** @param {string} id */
  async function createComment(id) {
    const created = await send(
      "/api/reviews",
      {
        project: deckDir,
        pagePath: COVER,
        comment: { id, text: "标题改短", scope: { kind: "elements", elementIds: ["cover-title"] } },
      },
      "PATCH",
    );
    assert.equal(created.status, 200, JSON.stringify(created.body));
    return created.body.comment;
  }

  /** @param {any} comment */
  async function acquireBatch(comment) {
    const items = [{ pagePath: COVER, commentId: comment.id, commentRevision: comment.revision }];
    const lock = await send("/api/reviews/ai-lock/batch", { project: deckDir, items });
    assert.equal(lock.status, 200, JSON.stringify(lock.body));
    return lock.body;
  }

  it("releases the durable guard with its own token, never with a foreign token or as an acceptance", async () => {
    assert.equal((await send("/api/open", { path: deckDir, page: 0 })).status, 200);
    const lock = await acquireBatch(await createComment("restart-1"));
    const guardFile = path.join(deckDir, GUARD_REL);
    assert.equal(fs.existsSync(guardFile), true);

    // The editor process really stops and a new one takes the same port; the project files stay as they are.
    await stopEditorServer(proc);
    proc = await spawnEditorServer(port, deckDir);
    assert.equal((await lockStatus(lock.token)).active, true, "the durable guard still protects the project");

    const foreign = await send("/api/reviews/ai-lock/batch/cancel", { project: deckDir, token: "not-the-token" });
    assert.equal(foreign.status, 409);
    assert.equal(foreign.body.code, "REVIEW_BATCH_LOCK_UNKNOWN");
    const accepted = await send("/api/reviews/ai-lock/batch/apply", { project: deckDir, token: lock.token });
    assert.equal(accepted.status, 409, "an acceptance is never recovered without the live verification baseline");
    assert.equal(fs.existsSync(guardFile), true);

    const released = await send("/api/reviews/ai-lock/batch/cancel", {
      project: deckDir,
      token: lock.token,
      error: "AI 修改未能安全收尾，已在重新连接后释放保护",
    });
    assert.equal(released.status, 200, JSON.stringify(released.body));
    assert.equal(released.body.recoveredFromRestart, true);
    assert.equal(fs.existsSync(guardFile), false, "the durable guard is removed");
    assert.equal((await lockStatus(lock.token)).active, false);
    const threads = JSON.parse(fs.readFileSync(path.join(deckDir, THREADS_REL), "utf8"));
    const thread = threads.pages[COVER].find((/** @type {any} */ entry) => entry.id === "restart-1");
    assert.equal(thread.aiStatus, "failed", "the comment leaves running");
    const again = await send("/api/reviews/ai-lock/batch/cancel", { project: deckDir, token: lock.token });
    assert.equal(again.status, 409, "a released token cannot release anything twice");

    // A manual snapshot and a new batch are accepted again.
    const snapshot = await send("/api/versions", { project: deckDir, label: "手动快照" });
    assert.equal(snapshot.status, 200, JSON.stringify(snapshot.body));
    const next = await acquireBatch(await createComment("restart-2"));
    const guarded = await send("/api/versions", { project: deckDir, label: "AI 修改前", lockToken: next.token });
    assert.equal(guarded.status, 200, JSON.stringify(guarded.body));
    const done = await send("/api/reviews/ai-lock/batch/cancel", { project: deckDir, token: next.token });
    assert.equal(done.status, 200);
    assert.equal(done.body.recoveredFromRestart, undefined, "a live lease releases through the normal path");
  });

  /** The deck content on disk (pages and presentation), without coordination or version files. */
  function deckContent() {
    const pages = path.join(deckDir, "pages");
    const names = fs.readdirSync(pages).sort();
    const pptd = fs.readdirSync(deckDir).filter((name) => name.endsWith(".pptd"));
    return [...names.map((name) => path.join(pages, name)), ...pptd.map((name) => path.join(deckDir, name))]
      .map((file) => `${file}\n${fs.readFileSync(file, "utf8")}`)
      .join("\n");
  }

  it("every manual write gate honours the durable guard after a restart until its token cancels it", async () => {
    assert.equal((await send("/api/open", { path: deckDir, page: 0 })).status, 200);
    const manual = await send("/api/versions", { project: deckDir, label: "锁前快照" });
    assert.equal(manual.status, 200, JSON.stringify(manual.body));
    const lock = await acquireBatch(await createComment("restart-gates"));

    await stopEditorServer(proc);
    proc = await spawnEditorServer(port, deckDir);
    const before = deckContent();
    const restore = () => send("/api/versions/restore", { project: deckDir, id: manual.body.version.id });
    const snapshot = () => send("/api/versions", { project: deckDir, label: "手动快照" });
    const addPage = () => send("/api/command", { project: deckDir, cmd: "addPage" });
    for (const [name, write] of /** @type {const} */ ([
      ["restore", restore],
      ["snapshot", snapshot],
      ["addPage", addPage],
    ])) {
      const refused = await write();
      assert.equal(refused.status, 423, `${name} without the token is refused: ${JSON.stringify(refused.body)}`);
      assert.equal(refused.body.code, "AI_REVIEW_LOCKED");
    }
    assert.equal(deckContent(), before, "no refused write reached the disk");
    const select = await send("/api/command", { project: deckDir, cmd: "select", elementId: "cover-title" });
    assert.equal(select.status, 200, "a read-only select stays available under the guard");

    const released = await send("/api/reviews/ai-lock/batch/cancel", { project: deckDir, token: lock.token });
    assert.equal(released.status, 200, JSON.stringify(released.body));
    for (const [name, write] of /** @type {const} */ ([
      ["restore", restore],
      ["snapshot", snapshot],
      ["addPage", addPage],
    ])) {
      const accepted = await write();
      assert.equal(
        accepted.status,
        200,
        `${name} is accepted once the guard is gone: ${JSON.stringify(accepted.body)}`,
      );
    }
  });

  /** Files under the deck's media/ directory. */
  function mediaFiles() {
    const dir = path.join(deckDir, "media");
    return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  }

  it("an image upload honours the durable guard after a restart, then the Hub run's writer lease", async () => {
    assert.equal((await send("/api/open", { path: deckDir, page: 0 })).status, 200);
    const lock = await acquireBatch(await createComment("restart-media"));
    await stopEditorServer(proc);
    proc = await spawnEditorServer(port, deckDir);
    const hub = { kind: /** @type {const} */ ("hub-run"), ownerId: "hub-run:restart-media", label: "Hub run" };
    assert.equal(acquireProjectLease(deckDir, hub).ok, true, "a Hub run holds the writer lease");
    const before = mediaFiles();
    const upload = () => send("/api/media", { project: deckDir, name: "logo.png", data: PNG_DATA });

    const locked = await upload();
    assert.equal(locked.status, 423, `the guard refuses the upload: ${JSON.stringify(locked.body)}`);
    assert.equal(locked.body.code, "AI_REVIEW_LOCKED");
    assert.deepEqual(mediaFiles(), before, "no refused upload reached media/");

    const released = await send("/api/reviews/ai-lock/batch/cancel", { project: deckDir, token: lock.token });
    assert.equal(released.status, 200, JSON.stringify(released.body));
    const leased = await upload();
    assert.equal(leased.status, 409, `the Hub run's lease refuses the upload: ${JSON.stringify(leased.body)}`);
    assert.equal(leased.body.code, "WRITER_LEASE_CONFLICT");
    assert.deepEqual(mediaFiles(), before);

    assert.equal(releaseProjectLease(deckDir, hub.ownerId), true);
    const accepted = await upload();
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal(mediaFiles().length, before.length + 1, "the accepted upload is in media/");
  });
});
