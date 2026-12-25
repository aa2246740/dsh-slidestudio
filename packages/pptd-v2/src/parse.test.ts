import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEmptyProject,
  listComposedPage,
  loadProject,
  loadProjectCover,
  saveProject,
  titleOnlyCoverPage,
  PptdError,
} from "./parse.js";
import { resolveThemeColor } from "./theme.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pptd-v2-"));
}

// Model consecutive writes within a single filesystem timestamp tick.
function fixedStamp(file: string) {
  fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
  const { size, mtimeMs } = fs.statSync(file);
  return { size, mtimeMs };
}

describe("pptd-v2 load/save", () => {
  it("creates an empty project with zero composed pages and no host seed", () => {
    const dir = tmpDir();
    const created = createEmptyProject(dir, { title: "测试稿" });
    assert.equal(created.presentation.version, "v2");
    assert.ok(fs.existsSync(path.join(dir, "deck.pptd")));
    assert.equal(created.pages.length, 0);
    assert.deepEqual(created.presentation.pages, []);
    assert.equal(fs.existsSync(path.join(dir, "pages", "1_cover.page")), false);

    const loaded = loadProject(dir);
    assert.equal(loaded.presentation.title, "测试稿");
    assert.equal(loaded.pages.length, 0);
    assert.equal(
      loaded.presentation.pages.some((rel) => rel.replace(/\\/g, "/").split("/").pop() === "1_cover.page"),
      false,
    );
    const manifest = fs.readFileSync(path.join(dir, "deck.pptd"), "utf8");
    assert.doesNotMatch(manifest, /1_cover\.page/);
  });

  it("lists a page only after it is composed, then round-trips", () => {
    const dir = tmpDir();
    const created = createEmptyProject(dir, { title: "测试稿" });
    listComposedPage(created, "pages/cover.page", titleOnlyCoverPage("测试稿"));
    saveProject(created);

    const loaded = loadProject(dir);
    assert.equal(loaded.pages.length, 1);
    assert.equal(loaded.pages[0]!.path, "pages/cover.page");
    assert.equal(loaded.pages[0]!.page.elements[0]!.elementType, "text");
    assert.equal(
      loaded.presentation.pages.some((rel) => rel.replace(/\\/g, "/").split("/").pop() === "1_cover.page"),
      false,
    );

    const el = loaded.pages[0]!.page.elements[0] as {
      elementType: string;
      content: { text: string };
    };
    el.content.text = "改过的标题";
    saveProject(loaded);

    const again = loadProject(path.join(dir, "deck.pptd"));
    const t = again.pages[0]!.page.elements[0] as {
      content: { text: string };
    };
    assert.equal(t.content.text, "改过的标题");
  });

  it("re-reads a page after an external rewrite and never shares mutated objects", () => {
    const dir = tmpDir();
    const created = createEmptyProject(dir, { title: "缓存回归" });
    listComposedPage(created, "pages/cover.page", titleOnlyCoverPage("原标题"));
    saveProject(created);

    const first = loadProject(dir);
    (first.pages[0]!.page.elements[0] as { content: { text: string } }).content.text = "内存里改掉";
    // The cached parse must hand out fresh objects: mutating a returned
    // project must not leak into the next read of the unchanged file.
    const second = loadProject(dir);
    assert.equal((second.pages[0]!.page.elements[0] as { content: { text: string } }).content.text, "原标题");

    // External rewrite (editor/hand edit) with a different length.
    const pageFile = path.join(dir, "pages", "cover.page");
    fs.writeFileSync(pageFile, fs.readFileSync(pageFile, "utf8").replace("原标题", "外部改过的"));
    const third = loadProject(dir);
    assert.equal((third.pages[0]!.page.elements[0] as { content: { text: string } }).content.text, "外部改过的");
  });

  it("reloads a reordered manifest with the same size and timestamp after atomic save", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir);
    listComposedPage(project, "pages/first.page", titleOnlyCoverPage("First"));
    listComposedPage(project, "pages/second.page", titleOnlyCoverPage("Second"));
    saveProject(project);
    const before = fixedStamp(project.manifestPath);
    const loaded = loadProject(dir);
    assert.deepEqual(loaded.presentation.pages, ["pages/first.page", "pages/second.page"]);

    loaded.pages.reverse();
    saveProject(loaded);
    assert.deepEqual(fixedStamp(project.manifestPath), before);
    assert.deepEqual(loadProject(dir).presentation.pages, ["pages/second.page", "pages/first.page"]);
  });

  it("reloads an in-place page edit and restore with the same size and timestamp", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir);
    listComposedPage(project, "pages/cover.page", titleOnlyCoverPage("Alpha"));
    saveProject(project);
    const file = path.join(dir, "pages/cover.page");
    const original = fs.readFileSync(file, "utf8");
    const before = fixedStamp(file);
    const cover = () => loadProject(dir).pages[0]!.page;
    assert.deepEqual(cover(), titleOnlyCoverPage("Alpha"));

    fs.writeFileSync(file, original.replace("Alpha", "Bravo"));
    assert.deepEqual(fixedStamp(file), before);
    assert.deepEqual(cover(), titleOnlyCoverPage("Bravo"));
    fs.writeFileSync(file, original);
    assert.deepEqual(fixedStamp(file), before);
    assert.deepEqual(cover(), titleOnlyCoverPage("Alpha"));
  });

  it("loads syn-smoke fixture", () => {
    const project = loadProject(path.join(repoRoot, "fixtures/syn-smoke"));
    assert.equal(project.pages.length, 2);
    assert.ok(project.pages[1]!.page.elements.some((e) => e.elementType === "chart"));
    assert.ok(project.pages[1]!.page.elements.some((e) => e.elementType === "table"));
  });

  it("loads syn-shapes compare sheet", () => {
    const project = loadProject(path.join(repoRoot, "fixtures/syn-shapes"));
    assert.equal(project.pages.length, 1);
    const names = project.pages[0]!.page.elements.filter((e) => e.elementType === "shape").map(
      (e) => (e as { shapeName?: string }).shapeName,
    );
    for (const n of ["rect", "roundRect", "ellipse", "triangle", "rightArrow", "accentBorderCallout1"]) {
      assert.ok(names.includes(n), n);
    }
  });

  it("loads recovered open-kimi okp-yu7 fixture", () => {
    const project = loadProject(path.join(repoRoot, "fixtures/okp-yu7-ppt"));
    assert.ok(project.pages.length >= 6);
    assert.match(project.presentation.title ?? "", /YU7|小米/);
    assert.ok(project.presentation.theme?.colors?.primary);
  });

  it("rejects non-v2", () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "deck.pptd"), "version: v1\nsize: [960, 540]\npages: [pages/a.page]\n");
    assert.throws(() => loadProject(dir), PptdError);
  });

  it("rejects path escape", () => {
    const dir = tmpDir();
    createEmptyProject(dir);
    fs.writeFileSync(path.join(dir, "deck.pptd"), "version: v2\nsize: [960, 540]\npages:\n  - ../outside.page\n");
    assert.throws(() => loadProject(dir), /escapes/);
  });

  it("writes only the modified .page file and preserves ino/mtimeMs on unchanged files", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir, { title: "Dirty-only deck" });
    listComposedPage(project, "pages/01_cover.page", titleOnlyCoverPage("Slide 1"));
    listComposedPage(project, "pages/02_body.page", titleOnlyCoverPage("Slide 2"));
    listComposedPage(project, "pages/03_end.page", titleOnlyCoverPage("Slide 3"));
    saveProject(project);

    const manifestPath = path.join(dir, "deck.pptd");
    const p1 = path.join(dir, "pages", "01_cover.page");
    const p2 = path.join(dir, "pages", "02_body.page");
    const p3 = path.join(dir, "pages", "03_end.page");

    const beforeManifest = fs.lstatSync(manifestPath);
    const before1 = fs.lstatSync(p1);
    const before2 = fs.lstatSync(p2);
    const before3 = fs.lstatSync(p3);

    const loaded = loadProject(dir);
    (loaded.pages[1]!.page.elements[0] as { content: { text: string } }).content.text = "Slide 2 Edited";
    const summary = saveProject(loaded);

    assert.deepEqual(
      summary.written.map((entry) => entry.rel),
      [path.join("pages", "02_body.page")],
    );

    const afterManifest = fs.lstatSync(manifestPath);
    const after1 = fs.lstatSync(p1);
    const after2 = fs.lstatSync(p2);
    const after3 = fs.lstatSync(p3);

    assert.equal(afterManifest.ino, beforeManifest.ino);
    assert.equal(afterManifest.mtimeMs, beforeManifest.mtimeMs);
    assert.equal(after1.ino, before1.ino);
    assert.equal(after1.mtimeMs, before1.mtimeMs);
    assert.equal(after3.ino, before3.ino);
    assert.equal(after3.mtimeMs, before3.mtimeMs);
    assert.notEqual(after2.ino, before2.ino);
    assert.equal(after2.ino, summary.written[0]!.stamp.ino);
    assert.equal(
      (loadProject(dir).pages[1]!.page.elements[0] as { content: { text: string } }).content.text,
      "Slide 2 Edited",
    );
  });

  it("never trusts a stamp taken in the same timestamp tick as the last write", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir);
    listComposedPage(project, "pages/01.page", titleOnlyCoverPage("Mine!"));
    saveProject(project);

    const page = path.join(dir, "pages", "01.page");
    const lstat = fs.lstatSync;
    const first = lstat(page);
    // A filesystem with coarse ticks reports the same times for both writes.
    t.mock.method(fs, "lstatSync", (target: string) => {
      const st = lstat(target);
      if (target === page && st.ino === first.ino) {
        st.mtimeMs = first.mtimeMs;
        st.ctimeMs = first.ctimeMs;
      }
      return st;
    });
    const saved = fs.readFileSync(page, "utf8");
    fs.writeFileSync(page, saved.replace("Mine!", "Other"));

    const { written } = saveProject(project);
    assert.deepEqual(
      written.map((entry) => entry.rel),
      [path.join("pages", "01.page")],
    );
    assert.equal(fs.readFileSync(page, "utf8"), saved);
  });

  it("writes over a page that another process replaced while the deck was loading", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir);
    listComposedPage(project, "pages/01.page", titleOnlyCoverPage("Loaded"));
    saveProject(project);

    const page = path.join(dir, "pages", "01.page");
    const saved = fs.readFileSync(page, "utf8");
    const read = fs.readFileSync;
    let replaced = false;
    const mock = t.mock.method(fs, "readFileSync", (...args: Parameters<typeof read>) => {
      const value = read(...args);
      if (!replaced && args[0] === page) {
        replaced = true;
        fs.writeFileSync(`${page}.next`, saved.replace("Loaded", "Foreign"));
        fs.renameSync(`${page}.next`, page);
      }
      return value;
    });
    const loaded = loadProject(dir);
    mock.mock.restore();
    assert.equal(replaced, true);

    saveProject(loaded);
    assert.equal(fs.readFileSync(page, "utf8"), saved);
  });

  it("rewrites everything a failed save left behind on the next save", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir);
    for (const n of [1, 2, 3]) listComposedPage(project, `pages/0${n}.page`, titleOnlyCoverPage(`Old ${n}`));
    saveProject(project);
    for (const n of [1, 2, 3]) listComposedPage(project, `pages/0${n}.page`, titleOnlyCoverPage(`New ${n}`));

    const rename = fs.renameSync;
    const mock = t.mock.method(fs, "renameSync", (from: string, to: string) => {
      if (to.endsWith("02.page")) throw new Error("disk full");
      rename(from, to);
    });
    assert.throws(() => saveProject(project), /disk full/);
    mock.mock.restore();
    assert.deepEqual(
      fs.readdirSync(path.join(dir, "pages")).sort(),
      ["01.page", "02.page", "03.page"],
      "no temp files remain",
    );

    const { written } = saveProject(project);
    assert.deepEqual(
      written.map((entry) => entry.rel),
      [path.join("pages", "02.page"), path.join("pages", "03.page")],
    );
    assert.deepEqual(
      loadProject(dir).pages.map((entry) => entry.page),
      project.pages.map((entry) => entry.page),
    );
  });

  it("restores a page file that was deleted or swapped for a symlink behind the cache", (t) => {
    const dir = tmpDir();
    const outside = tmpDir();
    t.after(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    });
    const project = createEmptyProject(dir);
    listComposedPage(project, "pages/01.page", titleOnlyCoverPage("Kept"));
    saveProject(project);
    const page = path.join(dir, "pages", "01.page");
    const saved = fs.readFileSync(page, "utf8");

    fs.rmSync(page);
    saveProject(project);
    assert.equal(fs.readFileSync(page, "utf8"), saved);

    const target = path.join(outside, "same.page");
    fs.renameSync(page, target);
    fs.symlinkSync(target, page);
    saveProject(project);
    assert.equal(fs.lstatSync(page).isFile(), true);
    assert.equal(fs.readFileSync(page, "utf8"), saved);
  });

  it("propagates layout edits to all layout-backed pages while leaving unrelated pages untouched", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir, { title: "Layout propagation" });
    project.presentation.masters = [
      {
        id: "m1",
        name: "Default Master",
        background: { type: "solid", color: "#FFFFFF" },
        elements: [],
      },
    ];
    project.presentation.layouts = [
      {
        id: "l1",
        masterId: "m1",
        name: "Content Layout",
        background: { type: "solid", color: "#F8FAFC" },
        elements: [
          {
            elementId: "badge",
            elementType: "text",
            bounds: [20, 20, 200, 30],
            content: { text: "Header v1", fontSize: 14 },
          },
        ],
      },
    ];
    listComposedPage(project, "pages/01_a.page", {
      pageType: "content",
      layoutId: "l1",
      elements: [
        {
          elementId: "own-1",
          elementType: "text",
          bounds: [80, 100, 400, 50],
          content: { text: "Page 1", fontSize: 24 },
        },
      ],
    });
    listComposedPage(project, "pages/02_b.page", {
      pageType: "content",
      layoutId: "l1",
      elements: [
        {
          elementId: "own-2",
          elementType: "text",
          bounds: [80, 100, 400, 50],
          content: { text: "Page 2", fontSize: 24 },
        },
      ],
    });
    listComposedPage(project, "pages/03_plain.page", titleOnlyCoverPage("Unrelated"));
    saveProject(project);

    const p3 = path.join(dir, "pages", "03_plain.page");
    const before3 = fs.lstatSync(p3);

    const loaded = loadProject(dir);
    (loaded.presentation.layouts![0]!.elements[0] as { content: { text: string } }).content.text = "Header v2";
    const summary = saveProject(loaded);

    assert.deepEqual(
      summary.written.map((entry) => entry.rel),
      [path.join("pages", "01_a.page"), path.join("pages", "02_b.page"), "deck.pptd"],
    );
    const after3 = fs.lstatSync(p3);
    assert.equal(after3.ino, before3.ino);
    assert.equal(after3.mtimeMs, before3.mtimeMs);

    const reloaded = loadProject(dir);
    const p1Header = reloaded.pages[0]!.page.elements.find((el) => el.elementId === "lyt-l1-badge") as
      { content: { text: string } } | undefined;
    const p2Header = reloaded.pages[1]!.page.elements.find((el) => el.elementId === "lyt-l1-badge") as
      { content: { text: string } } | undefined;
    assert.equal(p1Header?.content.text, "Header v2");
    assert.equal(p2Header?.content.text, "Header v2");
  });

  it("loads only page 0 with maxPages: 1 / loadProjectCover while still validating the manifest", (t) => {
    const dir = tmpDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = createEmptyProject(dir, { title: "Cover-only deck" });
    listComposedPage(project, "pages/01_cover.page", titleOnlyCoverPage("Cover Slide"));
    listComposedPage(project, "pages/02_body.page", titleOnlyCoverPage("Slide 2"));
    listComposedPage(project, "pages/03_body.page", titleOnlyCoverPage("Slide 3"));
    saveProject(project);

    // Corrupt page 2 on disk to prove loadProjectCover never parses pages beyond index 0.
    fs.writeFileSync(path.join(dir, "pages", "02_body.page"), ":::not valid yaml:::\n\t[");

    const cover = loadProjectCover(dir);
    assert.equal(cover.presentation.pages.length, 3);
    assert.equal(cover.pages.length, 1);
    assert.equal(cover.pages[0]!.path, "pages/01_cover.page");
    const manifest = fs.readFileSync(path.join(dir, "deck.pptd"), "utf8");
    assert.throws(() => saveProject(cover), /partially loaded/);
    assert.equal(fs.readFileSync(path.join(dir, "deck.pptd"), "utf8"), manifest);
    assert.equal((cover.pages[0]!.page.elements[0] as { content: { text: string } }).content.text, "Cover Slide");

    const zero = loadProject(dir, { maxPages: 0 });
    assert.equal(zero.pages.length, 0);

    // Empty deck with 0 pages still returns pages: [].
    const emptyDir = tmpDir();
    t.after(() => fs.rmSync(emptyDir, { recursive: true, force: true }));
    createEmptyProject(emptyDir, { title: "Empty" });
    assert.equal(loadProjectCover(emptyDir).pages.length, 0);
  });
});

describe("resolveThemeColor", () => {
  it("resolves $token", () => {
    assert.equal(resolveThemeColor("$primary", { colors: { primary: "#2563EB" } }), "#2563EB");
  });
});
