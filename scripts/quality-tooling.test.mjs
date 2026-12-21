import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import * as prettier from "prettier";
import { parseTypeDiagnostics } from "./quality/type-diagnostics.mjs";

test("type diagnostics preserve the same findings on Windows and Unix", () => {
  const unix = "apps/server/src/index.mjs(10,2): error TS7006: Parameter 'req' implicitly has an 'any' type.\n";
  const windows = unix.replaceAll("/", "\\").replaceAll("\n", "\r\n");
  assert.deepEqual(parseTypeDiagnostics(windows), parseTypeDiagnostics(unix));
  assert.deepEqual(parseTypeDiagnostics(windows), [
    "apps/server/src/index.mjs TS7006: Parameter 'req' implicitly has an 'any' type.",
  ]);
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: path.join(ROOT, "eslint.config.mjs") });
const appSources = [
  "apps/native-web/public/app.js",
  "apps/server/src/index.mjs",
  "apps/web/src/App.tsx",
  "dsh-slidestudio/src/client/index.tsx",
];

test("every app has blocking correctness rules, including TypeScript and JSX parsing", async () => {
  for (const filePath of appSources) {
    const config = await eslint.calculateConfigForFile(path.join(ROOT, filePath));
    assert.ok(config, filePath);
    assert.equal(config.rules["no-dupe-keys"][0], 2, filePath);
    const [result] = await eslint.lintText("export const data = { value: 1, value: 2 };\n", {
      filePath: path.join(ROOT, filePath),
    });
    assert.ok(
      result.messages.some((message) => message.ruleId === "no-dupe-keys" && message.severity === 2),
      filePath,
    );
  }
});

test("browser globals and classic-script helpers are explicit, unknown names still fail", async () => {
  const [result] = await eslint.lintText("window.console.log(isDarkCss('white'), missingHelper());\n", {
    filePath: path.join(ROOT, "apps/native-web/public/app.js"),
  });
  assert.deepEqual(
    result.messages.filter((message) => message.ruleId === "no-undef").map((message) => message.message),
    ["'missingHelper' is not defined."],
  );
});

test("unsafe finally returns and conditional React Hooks block validation", async () => {
  const [flow] = await eslint.lintText("export function run() { try { return 1; } finally { return 2; } }\n", {
    filePath: path.join(ROOT, "apps/server/src/index.mjs"),
  });
  assert.ok(flow.messages.some((message) => message.ruleId === "no-unsafe-finally" && message.severity === 2));
  const [react] = await eslint.lintText(
    'import { useState } from "react";\nexport function Widget({ show }: { show: boolean }) { if (show) useState(0); return null; }\n',
    { filePath: path.join(ROOT, "apps/web/src/Widget.tsx") },
  );
  assert.ok(
    react.messages.some((message) => message.ruleId === "react-hooks/rules-of-hooks" && message.severity === 2),
  );
});

test("cleanup debt stays visible rather than being disabled", async () => {
  const [result] = await eslint.lintText("const unusedValue = 1;\n", {
    filePath: path.join(ROOT, "apps/server/src/index.mjs"),
  });
  assert.ok(result.messages.some((message) => message.ruleId === "no-unused-vars" && message.severity === 1));
});

// Existing app.js is a listed legacy exception in .prettierignore, so use a formatted file for native-web.
const formattedSources = ["apps/native-web/src/logger.mjs", ...appSources.slice(1)];

test("Prettier covers every app and converges to the configured style", async () => {
  for (const file of formattedSources) {
    const filePath = path.join(ROOT, file);
    const info = await prettier.getFileInfo(filePath, { ignorePath: path.join(ROOT, ".prettierignore") });
    assert.equal(info.ignored, false, file);
    assert.ok(info.inferredParser, file);
    const options = { ...(await prettier.resolveConfig(filePath)), parser: info.inferredParser };
    const source = "const data={value:1}\n";
    assert.equal(await prettier.check(source, options), false, file);
    const formatted = await prettier.format(source, options);
    assert.equal(await prettier.check(formatted, options), true, file);
  }
});

test("formatting and linting exclude snapshots, generated output and release workflows", async () => {
  for (const file of [
    "vendor/dsh-llm-pi-ai/lib/index.js",
    "_reference/prototype/src/lib/auth/client.ts",
    "packages/pptd-v2/dist/index.js",
    "dsh-slidestudio/lib/client.js",
    "output/example.js",
  ]) {
    const filePath = path.join(ROOT, file);
    assert.equal(await eslint.isPathIgnored(filePath), true, file);
    assert.equal(
      (await prettier.getFileInfo(filePath, { ignorePath: path.join(ROOT, ".prettierignore") })).ignored,
      true,
      file,
    );
  }
  assert.equal(
    (
      await prettier.getFileInfo(path.join(ROOT, ".github/workflows/ci.yml"), {
        ignorePath: path.join(ROOT, ".prettierignore"),
      })
    ).ignored,
    true,
  );
});

test("documented root commands and bootstrap stages refer to real scripts", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  for (const name of ["AGENTS.md", "README.md"]) {
    const text = readFileSync(path.join(ROOT, name), "utf8");
    for (const [, command] of text.matchAll(/`?npm run ([\w:-]+)/g)) {
      assert.ok(scripts[command], `${name}: missing script ${command}`);
    }
  }
  assert.equal(scripts["setup:dev"], "npm ci && npm run build:native && npm run setup:browser && npm start");
});

test("readiness quality builds native packages and pins Playwright before coverage", () => {
  const yaml = readFileSync(path.join(ROOT, ".github/workflows/quality.yml"), "utf8");
  const fastIdx = yaml.indexOf("npm run quality:fast");
  const coverageIdx = yaml.indexOf("npm run test:coverage");
  const nativeIdx = yaml.indexOf("npm run build:native");
  const browserIdx = yaml.indexOf("npm run setup:browser");
  assert.notEqual(fastIdx, -1, "quality.yml must run quality:fast");
  assert.notEqual(coverageIdx, -1, "quality.yml must run test:coverage");
  assert.ok(
    nativeIdx >= 0 && nativeIdx < fastIdx,
    "quality.yml must build native packages before quality:fast checkJs",
  );
  assert.ok(nativeIdx >= 0 && nativeIdx < coverageIdx, "quality.yml must build native packages before coverage");
  assert.ok(browserIdx >= 0 && browserIdx < coverageIdx, "quality.yml must pin Playwright before coverage");
  assert.notEqual(yaml.indexOf("npm run test:tooling"), -1, "quality.yml must run test:tooling");
  const onSection = yaml.slice(yaml.indexOf("\non:"), yaml.indexOf("\npermissions:"));
  assert.equal(
    /^\s*paths(?:-ignore)?:/m.test(onSection),
    false,
    "quality.yml must not filter required checks with on.paths",
  );
  assert.equal(
    /^ {2}(?:quality|bundle-budget):\n(?: {4}.+\n)*? {4}(?:if|needs):/m.test(yaml),
    false,
    "quality.yml required jobs must not use job-level if or needs",
  );
});

test("ops-sentinel workflow and alert rules stay non-intrusive and wired to real checks", () => {
  const yaml = readFileSync(path.join(ROOT, ".github/workflows/ops-sentinel.yml"), "utf8");
  assert.equal(yaml.includes("workflow_run"), false, "ops-sentinel.yml must not re-fire on workflow_run");
  assert.equal(yaml.includes("issues: write"), false, "ops-sentinel.yml must not request issues: write");
  assert.equal(yaml.includes("schedule:"), true, "ops-sentinel.yml keeps scheduled monitoring");

  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const { rules } = JSON.parse(readFileSync(path.join(ROOT, "config/alert-rules.json"), "utf8"));
  const builtIns = new Set(["baseline-expiry"]);
  assert.ok(rules.length >= 2, "alert-rules.json defines scheduled rules");
  for (const rule of rules) {
    assert.equal(rule.notifier, "job-summary", `rule ${rule.id} must deliver via job-summary, not public issues`);
    assert.ok(
      builtIns.has(rule.check) || Boolean(scripts[rule.check]),
      `rule ${rule.id} check must exist: ${rule.check}`,
    );
  }
});

test("change-scope whitelist classifies docs-only changes safely and fails closed on sensitive markdown", async () => {
  const { classifyChangeScope } = await import("./quality/change-scope.mjs");
  assert.equal(
    classifyChangeScope(["README.md", "README.zh-CN.md", "INSTALL-DSH.md", "AGENTS.md", "LEGACY.md"]),
    "docs",
  );
  assert.equal(classifyChangeScope(["dsh-slidestudio/README.md", "docs/adr/0001.md", "docs/media/poster.jpg"]), "docs");

  assert.equal(classifyChangeScope([]), "full");
  assert.equal(classifyChangeScope(["docs/editor-oracle/inventory.md"]), "full");
  assert.equal(classifyChangeScope(["docs/api/openapi.json"]), "full");
  assert.equal(classifyChangeScope(["docs/api/routes.md"]), "full");
  assert.equal(classifyChangeScope(["CONTEXT.md"]), "full");
  assert.equal(classifyChangeScope(["fixtures/briefs/sample.md"]), "full");
  assert.equal(classifyChangeScope(["docs/media/script.mjs"]), "full");
  // Rename from code to markdown emits both paths under --no-renames and must stay full.
  assert.equal(classifyChangeScope(["apps/native-web/src/server.mjs", "README.md"]), "full");
});

test("pre-push only defers full checks for a clean, single Cursor feature tip", () => {
  const sha = "a".repeat(40);
  const zero = "0".repeat(40);
  const branch = "refs/heads/ci/example";
  const ref = `HEAD ${sha} ${branch} ${zero}\n`;
  // Exercise the actual hook without a network request or recursive npm test.
  const script = `
    git() {
      case "$1" in
        symbolic-ref) echo "$BRANCH" ;;
        rev-parse) echo "$SHA" ;;
        ls-remote) echo "ref: $DEFAULT HEAD" ;;
        status) echo "$DIRTY" ;;
        merge-base) test "$ANCESTOR" = yes ;;
        *) exit 2 ;;
      esac
    }
    npm() { echo "npm $*"; test "$*" != "$FAIL"; }
    . .husky/pre-push
  `;
  function push(input, overrides = {}, remote = "origin") {
    const result = spawnSync("sh", ["-ec", script, "pre-push", remote], {
      cwd: ROOT,
      input,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        SHA: sha,
        BRANCH: branch,
        DEFAULT: "refs/heads/main",
        SLIDESTUDIO_CURSOR_TEST: "1",
        ...overrides,
      },
    });
    assert.ifError(result.error);
    return { status: result.status, commands: result.stdout.split("\n").filter((line) => line.startsWith("npm ")) };
  }
  const scans = ["npm run verify:secrets", "npm run verify:no-intranet"];
  assert.deepEqual(push(ref), { status: 0, commands: scans });
  const update = ref.replace(zero, "b".repeat(40));
  assert.deepEqual(push(update, { ANCESTOR: "yes" }), { status: 0, commands: scans });
  for (const result of [
    push(update),
    push(""),
    push(ref + ref),
    push(ref, {}, "fork"),
    push(ref, { DEFAULT: branch }),
    push(ref, { DEFAULT: "" }),
    push(ref, { DIRTY: " M file" }),
    push(ref.replace(sha, zero)),
    push(ref.replace(branch, "refs/heads/main")),
    push(ref.replace(branch, "refs/tags/v1")),
    push(ref, { FAIL: "run verify:secrets" }),
    push(ref, { FAIL: "run verify:no-intranet" }),
  ]) {
    assert.equal(result.status, 1);
  }
  const local = { SLIDESTUDIO_CURSOR_TEST: "0" };
  assert.deepEqual(push(ref, local), {
    status: 0,
    commands: ["npm run build", "npm run typecheck", "npm run test:coverage", "npm test"],
  });
  assert.deepEqual(push(ref.replace(sha, zero), local), { status: 0, commands: [] });
  assert.equal(push(ref, { ...local, FAIL: "run typecheck" }).status, 1);
});

test("shipped release closure matches release.mjs SSOT and separates runtime from dev-only deps", async () => {
  const releaseScript = readFileSync(path.join(ROOT, "dsh-slidestudio/scripts/release.mjs"), "utf8");
  assert.equal(
    releaseScript.includes("scripts/lib/release-bundle.mjs"),
    true,
    "release.mjs must import runtime manifest from shared scripts/lib/release-bundle.mjs",
  );

  const { resolveShippedDependencyClosure } = await import("./lib/release-bundle.mjs");
  const closure = resolveShippedDependencyClosure(ROOT);
  const byName = new Map(closure.packages.map((pkg) => [pkg.name, pkg]));

  for (const required of ["@open-slidestudio/pptd-v2", "pptxgenjs", "image-size", "zod", "yaml"]) {
    assert.ok(byName.has(required), `shipped closure must contain ${required}`);
  }
  assert.equal(byName.get("image-size")?.version, "2.3.0", "shipped image-size must stay on patched 2.3.0");
  assert.equal(
    closure.packages.filter((pkg) => pkg.name === "zod").every((pkg) => pkg.version.startsWith("4.")),
    true,
    "shipped closure must only contain patched Zod v4",
  );
  for (const devOnly of [
    "eslint",
    "vitest",
    "@earendil-works/pi-coding-agent",
    "glob",
    "minimatch",
    "fast-xml-parser",
  ]) {
    assert.equal(byName.has(devOnly), false, `dev-only package ${devOnly} must not enter shipped closure`);
  }
});
