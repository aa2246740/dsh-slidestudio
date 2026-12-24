import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import {
  createEmptyProject,
  listComposedPage,
  saveProject,
  titleOnlyCoverPage,
  type Fill,
  type PptdElement,
  type PptdProject,
} from "@open-slidestudio/pptd-v2";
import { exportProjectToPptx } from "./export-pptd.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const DATA_PNG = `data:image/png;base64,${TINY_PNG.toString("base64")}`;

function startProbeServer(): Promise<{ url: string; hits: () => number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    let count = 0;
    const server = http.createServer((_req, res) => {
      count += 1;
      res.writeHead(200, { "content-type": "image/png" });
      res.end(TINY_PNG);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("failed to bind probe server"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}/ssrf.png`,
        hits: () => count,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function makeProject(opts: { elements?: PptdElement[]; background?: Fill; createMediaDir?: boolean }): {
  project: PptdProject;
  outside: string;
  cleanup: () => void;
} {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "exp-media-confinement-"));
  const root = path.join(base, "project");
  const outside = path.join(base, "secret.png");
  fs.writeFileSync(outside, TINY_PNG);

  const project = createEmptyProject(root, { title: "Media Confinement Export" });
  const page = titleOnlyCoverPage("Media Confinement Export");
  if (opts.background) page.background = opts.background;
  if (opts.elements) page.elements = opts.elements;
  listComposedPage(project, "pages/cover.page", page);
  saveProject(project);

  if (opts.createMediaDir !== false) {
    fs.mkdirSync(path.join(root, "media"), { recursive: true });
    fs.writeFileSync(path.join(root, "media", "photo.png"), TINY_PNG);
    fs.symlinkSync(outside, path.join(root, "media", "escape.png"));
  } else {
    fs.rmdirSync(path.join(root, "media"));
  }

  return {
    project,
    outside,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe("exporter-native canonical media confinement and SSRF blocking", () => {
  it("embeds a percent-encoded inline SVG as image bytes, not as a file reference", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><circle r="1"/></svg>';
    const { project, cleanup } = makeProject({
      elements: [
        {
          elementId: "inline-svg",
          elementType: "image",
          bounds: [0, 0, 100, 100],
          src: `DATA:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        },
      ],
    });
    try {
      const result = await exportProjectToPptx(project);
      const zip = await JSZip.loadAsync(result.data);
      const parts = zip.file(/^ppt\/media\/.*\.svg$/);
      assert.equal(parts.length, 1);
      assert.equal(await parts[0]!.async("string"), svg);
    } finally {
      cleanup();
    }
  });

  it("blocks traversal, absolute paths, symlink escapes, and loopback URLs in locatedImage, drawBackground, and mediaSource without outbound HTTP requests", async () => {
    const probe = await startProbeServer();
    try {
      const { project, outside, cleanup } = makeProject({});
      try {
        const unsafeSrcs = ["../secret.png", outside, "media/escape.png", probe.url];

        for (const bad of unsafeSrcs) {
          // 1. Image element (locatedImage)
          project.pages[0]!.page.background = { type: "solid", color: "#FFFFFF" };
          project.pages[0]!.page.elements = [
            {
              elementId: "img-unsafe",
              elementType: "image",
              bounds: [40, 40, 200, 120],
              src: bad,
            },
          ];
          const imgRes = await exportProjectToPptx(project);
          assert.ok(
            imgRes.report.degradations.some((d) => d.kind === "unsafe-image-src" && d.elementId === "img-unsafe"),
            `expected unsafe-image-src degradation for image element src=${bad}`,
          );

          // 2. Page background (drawBackground)
          project.pages[0]!.page.background = { type: "image", src: bad };
          project.pages[0]!.page.elements = [];
          const bgRes = await exportProjectToPptx(project);
          assert.ok(
            bgRes.report.degradations.some((d) => d.kind === "unsafe-image-src"),
            `expected unsafe-image-src degradation for page background src=${bad}`,
          );

          // 3. Shape image fill (mediaSource)
          project.pages[0]!.page.background = { type: "solid", color: "#FFFFFF" };
          project.pages[0]!.page.elements = [
            {
              elementId: "shape-unsafe",
              elementType: "shape",
              shapeName: "rect",
              bounds: [40, 40, 200, 120],
              fill: { type: "image", src: bad },
            },
          ];
          const fillRes = await exportProjectToPptx(project);
          assert.ok(
            fillRes.report.degradations.some((d) => d.kind === "unsafe-image-src" && d.elementId === "shape-unsafe"),
            `expected unsafe-image-src degradation for shape image fill src=${bad}`,
          );
        }

        assert.equal(probe.hits(), 0, "exporter must never issue outbound HTTP requests for remote image srcs");
      } finally {
        cleanup();
      }
    } finally {
      await probe.close();
    }
  });

  it("handles missing media/ directory gracefully without throwing ENOENT and still exports valid media/ and data:image URIs", async () => {
    const noMedia = makeProject({
      createMediaDir: false,
      elements: [
        {
          elementId: "img-missing",
          elementType: "image",
          bounds: [40, 40, 200, 120],
          src: "media/missing.png",
        },
      ],
    });
    try {
      const res = await exportProjectToPptx(noMedia.project);
      assert.ok(res.report.degradations.some((d) => d.kind === "missing-image" && d.elementId === "img-missing"));
    } finally {
      noMedia.cleanup();
    }

    const valid = makeProject({
      background: { type: "image", src: "media/photo.png" },
      elements: [
        {
          elementId: "img-local",
          elementType: "image",
          bounds: [40, 40, 200, 120],
          src: "media/photo.png",
        },
        {
          elementId: "img-data",
          elementType: "image",
          bounds: [260, 40, 200, 120],
          src: DATA_PNG,
        },
      ],
    });
    try {
      const res = await exportProjectToPptx(valid.project);
      assert.equal(
        res.report.degradations.filter((d) => d.kind === "unsafe-image-src" || d.kind === "missing-image").length,
        0,
      );
      assert.ok(res.data.length > 0);
    } finally {
      valid.cleanup();
    }
  });
});
