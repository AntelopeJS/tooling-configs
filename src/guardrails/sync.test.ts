import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  agentsBlock,
  AGENTS_BLOCK_END,
  AGENTS_BLOCK_START,
} from "./agents-block.ts";
import { ANTELOPE_STYLE } from "../oxc/fmt.ts";
import { linkTsgolint } from "../oxc/helpers/tsgolint.ts";
import {
  CI_GATES_SCRIPT,
  parseManifest,
  PREPARE_INSTALL,
  toolingVersions,
} from "./package.ts";
import { isExecutable } from "./exec-bit.ts";
import { MANAGED_ARTIFACTS, syncRepository } from "./sync.ts";
import {
  bin,
  commit,
  linkOxlint,
  PACKAGE_ROOT,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";

test("full sync preserves handwritten text even behind a CLAUDE symlink, and does not rewrite on a second run", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "oxlint.config.ts",
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default { categories: { correctness: "off" }, rules: { "typescript/no-explicit-any": "error" } };\n',
  );
  put(
    root,
    "AGENTS.md",
    `Handwritten introduction.\n\n${AGENTS_BLOCK_START}\nstale content\n${AGENTS_BLOCK_END}\n\nHandwritten footer.\n`,
  );
  symlinkSync("AGENTS.md", join(root, "CLAUDE.md"));
  put(root, "docs/GLOSSARY.md", "Glossary.\n");
  put(
    root,
    "package.json",
    JSON.stringify(
      {
        name: "fixture",
        type: "module",
        packageManager: "npm@11.0.0",
        scripts: {
          prepare: "node prepare.mjs",
          typecheck: "custom-typecheck",
          test: "custom-test",
        },
        devDependencies: { knip: "^6.0.0" },
      },
      null,
      4,
    ) + "\n",
  );
  const first = bin(root, "sync");
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /Run install/);
  assert.equal(
    read(root, "AGENTS.md"),
    `Handwritten introduction.\n\n${agentsBlock({ profile: "full", glossary: "docs/GLOSSARY.md", verifySkills: [".agents/skills/verify-changes"], budgets: false }).trimEnd()}\n\nHandwritten footer.\n`,
  );
  assert.equal(read(root, "CLAUDE.md"), "@AGENTS.md\n");
  const packageText = read(root, "package.json");
  assert.match(packageText, /\n {4}"name"/);
  assert.ok(packageText.indexOf('"name"') < packageText.indexOf('"type"'));
  const manifest = parseManifest(packageText);
  assert.equal(manifest.scripts?.typecheck, "custom-typecheck");
  assert.equal(manifest.scripts?.test, "custom-test");
  assert.equal(
    manifest.scripts?.prepare,
    `node prepare.mjs && ${PREPARE_INSTALL}`,
  );
  assert.equal(manifest.scripts?.checks, "antelopejs-checks");
  assert.equal(manifest.scripts?.["ci:gates"], CI_GATES_SCRIPT);
  assert.equal(manifest.devDependencies?.knip, "^6.0.0");
  assert.equal(manifest.devDependencies?.lefthook, toolingVersions().lefthook);
  assert.match(
    read(root, "lefthook.yml"),
    /npm exec -- oxfmt --no-error-on-unmatched-pattern \{staged_files\}/,
  );
  assert.match(
    read(root, "lefthook.yml"),
    /run: npm exec -- antelopejs-lint-staged \{staged_files\}\n/,
  );
  assert.doesNotMatch(
    read(root, "lefthook.yml"),
    /pre-push|antelopejs-size|antelopejs-ratchet/,
  );
  const mtimes = MANAGED_ARTIFACTS.map(
    ({ path }) => statSync(join(root, path)).mtimeMs,
  );
  const second = bin(root, "sync");
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stdout, "Guardrails are in sync.\n");
  assert.deepEqual(
    MANAGED_ARTIFACTS.map(({ path }) => statSync(join(root, path)).mtimeMs),
    mtimes,
  );
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("sync rejects antelopejs@416e25b:.dependency-cruiser.cjs outsider exemptions in both modes and accepts the repaired boundary", (t) => {
  const root = testRepo(t);
  const config = read(
    PACKAGE_ROOT,
    "src/guardrails/fixtures/antelopejs-416e25b.txt",
  );
  put(root, ".dependency-cruiser.cjs", config);
  put(root, "src/core/cli/public.ts", "export {};\n");
  commit(root);
  for (const check of [false, true]) {
    const result = syncRepository(root, { check, profile: "template" });
    assert.match(
      result.errors.join("\n"),
      /output-entry-only exempts src\/core\/cli\/public.ts outside its module/,
    );
    assert.deepEqual(result.paths, []);
  }
  put(
    root,
    ".dependency-cruiser.cjs",
    config.replace("|src/core/cli/public\\\\.ts$", ""),
  );
  const repaired = syncRepository(root, { profile: "template" });
  assert.deepEqual(repaired.errors, []);
  assert.deepEqual(
    syncRepository(root, { check: true, profile: "template" }).errors,
    [],
  );
});

test("sync skips entry-only rules with unsupported selectors with a printed note instead of failing", (t) => {
  const root = testRepo(t);
  put(
    root,
    ".dependency-cruiser.cjs",
    `module.exports = { forbidden: [
  { name: "api-entry-only", severity: "error", from: { path: "^src/", pathNot: "^src/api/" }, to: { path: "^src/api/" } },
  { name: "db-entry-only", severity: "warn", from: { pathNot: "^src/db/" }, to: { path: "^src/db/" } },
  { name: "ui-entry-only", severity: "error", from: { pathNot: "^src/other/" }, to: {} },
  { name: "core-entry-only", severity: "error", from: { pathNot: "^src/(?:core|util)/" }, to: { path: "^src/core/" } },
] };\n`,
  );
  put(root, "src/util/helper.ts", "export {};\n");
  commit(root);
  const result = bin(root, "sync", ["--check", "--profile", "template"]);
  assert.match(
    result.stdout,
    /Note: entry-only rule api-entry-only skipped, because its selectors are not supported \(from\.path\)/,
  );
  assert.match(
    result.stdout,
    /Note: entry-only rule db-entry-only skipped, because its selectors are not supported \(severity warn\)/,
  );
  assert.match(
    result.stdout,
    /Warning: entry-only rule ui-entry-only has no to\.path/,
  );
  assert.match(
    result.stderr,
    /core-entry-only exempts src\/util\/helper\.ts outside its module/,
  );
  assert.doesNotMatch(
    result.stderr,
    /api-entry-only|db-entry-only|ui-entry-only/,
  );
});

/** Whether git keeps the exec bit in its index, not the filesystem, as Git for Windows does with `core.fileMode` false. */
function indexHoldsMode(root: string): boolean {
  return (
    spawnSync("git", ["config", "--bool", "core.fileMode"], {
      cwd: root,
      encoding: "utf8",
    }).stdout.trim() === "false"
  );
}

/** Clears `file`'s exec bit where git reads it: the filesystem mode, or the index entry where git ignores that mode. */
function clearExecutable(root: string, file: string): void {
  chmodSync(join(root, file), 0o644);
  if (indexHoldsMode(root))
    execFileSync("git", ["update-index", "--chmod=-x", "--", file], {
      cwd: root,
    });
}

test("sync check reports every drift without writing, including setup permissions", (t) => {
  const root = testRepo(t);
  const before = read(root, "package.json");
  const initial = bin(root, "sync", ["--check"]);
  assert.equal(initial.status, 1);
  for (const path of MANAGED_ARTIFACTS.filter(
    ({ path }) => path !== ".github/workflows/ci.yml",
  ).map(({ path }) => path))
    assert.ok(
      initial.stdout.includes(`Drift: ${path}; run antelopejs-sync`),
      path,
    );
  assert.equal(read(root, "package.json"), before);
  assert.equal(existsSync(join(root, ".agents/setup")), false);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
  clearExecutable(root, ".agents/setup");
  const permission = bin(root, "sync", ["--check"]);
  assert.equal(permission.status, 1);
  assert.equal(
    permission.stdout,
    "Drift: .agents/setup; run antelopejs-sync\n",
  );
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(isExecutable(root, ".agents/setup"), true);
  if (!indexHoldsMode(root))
    assert.equal(statSync(join(root, ".agents/setup")).mode & 0o777, 0o755);
  chmodSync(join(root, ".agents/setup"), 0o700);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("sync keeps AGENTS prose once when AGENTS.md links to CLAUDE.md", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "oxlint.config.ts",
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default { categories: { correctness: "off" } };\n',
  );
  put(root, "sample.ts", "export const value = 1;\n");
  put(root, "CLAUDE.md", "## Versioning\n\nBump both bounds together.\n");
  symlinkSync("CLAUDE.md", join(root, "AGENTS.md"));
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  const agents = read(root, "AGENTS.md");
  assert.equal(agents.split("## Versioning").length, 2);
  assert.equal(read(root, "CLAUDE.md"), "@AGENTS.md\n");
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("template profile manages presets, .gitattributes, AGENTS, the suppression budget and the checks scripts, and appends without replacing handwritten content", (t) => {
  const root = testRepo(t);
  const originalPackage = read(root, "package.json");
  put(root, "AGENTS.md", "Handwritten without a final newline.");
  put(
    root,
    "oxfmt.config.ts",
    'import { antelopeFmtPreset } from "@antelopejs/tooling-configs/oxc/fmt";\nexport default antelopeFmtPreset({ printWidth: 99 });\n',
  );
  const customFormatter = read(root, "oxfmt.config.ts");
  const result = syncRepository(root, { profile: "template" });
  assert.deepEqual(result.paths.sort(), [
    ".gitattributes",
    "AGENTS.md",
    "guardrails.suppressions.json",
    "knip.config.ts",
    "oxlint.config.ts",
    "package.json",
  ]);
  const versions = toolingVersions();
  assert.deepEqual(parseManifest(read(root, "package.json")), {
    ...parseManifest(originalPackage),
    scripts: {
      typecheck: "tsc --noEmit",
      lint: "oxlint",
      format: "oxfmt .",
      "format:check": "oxfmt --check .",
      knip: "knip",
      sync: "antelopejs-sync --profile template",
      "sync:check": "antelopejs-sync --profile template --check",
      checks: "antelopejs-checks",
      "ci:gates": CI_GATES_SCRIPT,
      size: "antelopejs-check-size",
      suppressions: "antelopejs-suppressions",
      "suppressions:update": "antelopejs-suppressions --update",
    },
    devDependencies: {
      knip: versions.knip,
      "oxlint-tsgolint": versions.tsgolint,
    },
    engines: { node: ">=24" },
  });
  assert.equal(read(root, "oxfmt.config.ts"), customFormatter);
  assert.match(
    read(root, "AGENTS.md"),
    /^Handwritten without a final newline\.\n\n/,
  );
  assert.match(
    read(root, "oxlint.config.ts"),
    /options: \{ typeAware: true \}/,
  );
  for (const path of ["CLAUDE.md", "lefthook.yml", ".nvmrc", ".agents/setup"])
    assert.equal(existsSync(join(root, path)), false, path);
  assert.equal(
    bin(root, "sync", ["--check", "--profile", "template"]).status,
    0,
  );
  assert.equal(bin(root, "sync", ["--profile", "invalid"]).status, 1);
});

test("sync keeps an oxfmt-formatted repository formatted, so formatting never reports sync drift", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "package.json",
    `${JSON.stringify(
      {
        name: "fixture",
        type: "module",
        scripts: { test: "node --test" },
        devDependencies: { "@types/node": "^24.0.0", zod: "^4.0.0" },
        packageManager: "npm@11.0.0",
      },
      null,
      2,
    )}\n`,
  );
  put(root, "AGENTS.md", "# Fixture\n\nHandwritten guidance.\n");
  const sync = bin(root, "sync");
  assert.equal(sync.status, 0, sync.stderr);
  put(root, "house-style.json", JSON.stringify(ANTELOPE_STYLE));
  const oxfmt = spawnSync(
    process.execPath,
    [
      join(PACKAGE_ROOT, "node_modules/oxfmt/bin/oxfmt"),
      "--config",
      "house-style.json",
      "--check",
      "package.json",
      "AGENTS.md",
      "lefthook.yml",
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(oxfmt.status, 0, oxfmt.stdout + oxfmt.stderr);
});

test("first adoption writes no ratchet script or hook, and keeps a suppression budget at today's counts", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "oxlint.config.ts",
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default { categories: { correctness: "off" } };\n',
  );
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    parseManifest(read(root, "package.json")).scripts?.ratchet,
    undefined,
  );
  assert.doesNotMatch(read(root, "lefthook.yml"), /antelopejs-ratchet/);
  assert.deepEqual(JSON.parse(read(root, "guardrails.suppressions.json")), {
    rules: {},
    tsExpectError: 0,
    tsIgnore: 0,
    safety: 0,
    config: { "category:correctness for *": 1 },
    agentFiles: true,
  });
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("sync removes the ratchet scripts and pre-commit hook a repository still carries, and keeps its other hooks", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "fixture",
      type: "module",
      packageManager: "npm@11.0.0",
      scripts: {
        test: "node --test",
        ratchet: "antelopejs-ratchet",
        "ratchet:update": "antelopejs-ratchet --update",
      },
    }),
  );
  put(
    root,
    "lefthook.yml",
    "pre-commit:\n  commands:\n    custom:\n      run: echo custom\n    antelopejs-ratchet:\n      run: antelopejs-ratchet --staged\n",
  );
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  const { scripts } = parseManifest(read(root, "package.json"));
  assert.equal(scripts?.ratchet, undefined);
  assert.equal(scripts?.["ratchet:update"], undefined);
  assert.doesNotMatch(read(root, "lefthook.yml"), /antelopejs-ratchet/);
  assert.match(read(root, "lefthook.yml"), /run: echo custom/);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("sync replaces the previous oxlint.config.ts template, whose preset ignores oxlint never read, with one that sets them at the root (interface-auth#30)", (t) => {
  const root = testRepo(t);
  put(
    root,
    "oxlint.config.ts",
    'import { defineConfig } from "oxlint";\nimport { antelopePreset } from "@antelopejs/tooling-configs/oxc/lint";\n\nexport default defineConfig({\n  extends: [antelopePreset()],\n  options: { typeAware: true },\n});\n',
  );
  const result = syncRepository(root, { profile: "template" });
  assert.deepEqual(result.errors, []);
  assert.equal(
    read(root, "oxlint.config.ts"),
    'import { defineConfig } from "oxlint";\nimport {\n  ANTELOPE_IGNORE_PATTERNS,\n  antelopePreset,\n} from "@antelopejs/tooling-configs/oxc/lint";\n\nexport default defineConfig({\n  extends: [antelopePreset()],\n  ignorePatterns: ANTELOPE_IGNORE_PATTERNS,\n  options: { typeAware: true },\n});\n',
  );
});

test("sync names each step of the replaced checks script that antelopejs-checks does not run (cloud-sdk)", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      packageManager: "pnpm@10.33.0",
      scripts: {
        checks:
          "pnpm run lint && pnpm run format:check && pnpm run typecheck && pnpm run check:generated && pnpm run test && node scripts/audit.mjs",
        "check:generated": "node scripts/generate.mjs --check",
        lint: "oxlint",
        test: "node --test",
      },
    }),
  );
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Note: package\.json: the checks script now runs antelopejs-checks, which does not run "check:generated", "node scripts\/audit\.mjs" from the replaced script\./,
  );
  assert.equal(
    parseManifest(read(root, "package.json")).scripts?.checks,
    "antelopejs-checks",
  );
});

test("sync adds no note when antelopejs-checks runs every step of the replaced checks script", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      packageManager: "npm@11.0.0",
      scripts: {
        checks:
          "tsc --noEmit && npm run lint; oxfmt --check . && npm test && npm exec -- antelopejs-checks",
        lint: "oxlint",
        test: "node --test",
      },
    }),
  );
  const result = syncRepository(root, { profile: "template" });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.notes, []);
  assert.equal(
    parseManifest(read(root, "package.json")).scripts?.checks,
    "antelopejs-checks",
  );
});

test("the commit hook skips type-aware lint for staged files whose tsconfig cannot load, saying CI covers them, and lints the rest", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  linkTsgolint(root);
  put(
    root,
    "oxlint.config.ts",
    'export default { options: { typeAware: true }, rules: { "eslint/no-debugger": "error", "typescript/no-floating-promises": "error" } };\n',
  );
  put(
    root,
    "frontend/tsconfig.json",
    '{ "extends": "./.dms-types/tsconfig.json" }\n',
  );
  put(root, "frontend/page.ts", "export const page = 1;\n");
  put(
    root,
    "backend/tsconfig.json",
    '{ "compilerOptions": { "strict": true } }\n',
  );
  put(root, "backend/routes.ts", "async function load() {}\nload();\n");
  const skipped =
    /frontend\/tsconfig\.json cannot load \(Cannot read file '.+\.dms-types\/tsconfig\.json'\.\), so the staged files it covers were linted without type information; CI lints them with it\.\n/;
  const files = ["frontend/page.ts", "backend/routes.ts"];

  const floating = bin(root, "lint-staged", files);
  assert.equal(floating.status, 1, floating.stderr);
  assert.match(floating.stdout, skipped);
  assert.match(
    floating.stderr,
    /^backend\/routes\.ts:2:1: typescript\(no-floating-promises\): Promises must be awaited/,
  );
  assert.doesNotMatch(floating.stderr, /tsconfig/);

  put(root, "frontend/page.ts", "export const page = 1;\ndebugger;\n");
  put(root, "backend/routes.ts", "async function load() {}\nvoid load();\n");
  const syntactic = bin(root, "lint-staged", files);
  assert.equal(syntactic.status, 1, syntactic.stderr);
  assert.match(
    syntactic.stderr,
    /^frontend\/page\.ts:2:1: eslint\(no-debugger\)/,
  );

  put(root, "frontend/page.ts", "export const page = 1;\n");
  const clean = bin(root, "lint-staged", files);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, skipped);
  assert.equal(clean.stderr, "");
});
