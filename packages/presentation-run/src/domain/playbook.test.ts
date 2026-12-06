import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { contrastRatio } from "@open-slidestudio/pptd-v2";
import { extractPalette, listDesignSystems, loadPlaybook, resolveDesignSystemFile } from "./playbook.js";

describe("presentation playbook palette", () => {
  it("keeps oxford meridian defense titles readable", () => {
    const root = loadPlaybook().skillRoot;
    const palette = extractPalette(
      fs.readFileSync(resolveDesignSystemFile(root, "academic/oxford-meridian-defense"), "utf8"),
    );

    assert.equal(palette.background, "#FAF8F4");
    assert.equal(palette.primary, "#13294B");
    assert.ok(contrastRatio(palette.primary, palette.background) >= 4.5);
  });
});

describe("design system resolution", () => {
  it("resolves clean-room themes and optional numbered English guides under extra", (t) => {
    const root = loadPlaybook().skillRoot;
    const systems = listDesignSystems(root);
    assert.ok(
      systems.some((system) => system.id === "extra/swiss-monochrome-manifesto"),
      "extra/swiss-monochrome-manifesto must be listed",
    );
    assert.ok(
      systems.some((system) => system.id === "academic/oxford-meridian-defense"),
      "named design.md must still be listed",
    );
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "playbook-extra-"));
    t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
    const guide = path.join(fixture, "reference/design_system/02_business/03/en/sample-annual.md");
    fs.mkdirSync(path.dirname(guide), { recursive: true });
    fs.writeFileSync(guide, "# Sample\n");
    assert.equal(resolveDesignSystemFile(fixture, "extra/sample-annual"), guide);
  });

  it("does not let a short-slug alias hijack an exact extra id", (t) => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "playbook-alias-"));
    t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
    const guide = path.join(fixture, "reference/design_system/02_business/06/en/atelier.md");
    fs.mkdirSync(path.dirname(guide), { recursive: true });
    fs.writeFileSync(guide, "# Extra Atelier\n");
    assert.equal(resolveDesignSystemFile(fixture, "extra/atelier"), guide);
  });
});
