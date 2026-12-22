import assert from "node:assert/strict";
import { chmodSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { isExecutable } from "./exec-bit.ts";
import { CI_GATES_SCRIPT, parseManifest, toolingVersions } from "./package.ts";
import { syncRepository } from "./sync.ts";
import { SETUP_SCRIPT } from "./templates.ts";
import {
  bin,
  commit,
  linkOxlint,
  markTemplateSource,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";

const TEMPLATE = ["--profile", "template"];

const TEMPLATE_SCRIPTS = {
  checks: "antelopejs-checks",
  "ci:gates": CI_GATES_SCRIPT,
  sync: "antelopejs-sync --profile template",
  "sync:check": "antelopejs-sync --profile template --check",
};

const VERSIONS = toolingVersions();

function templateRepo(
  t: Parameters<typeof testRepo>[0],
  scripts: Record<string, string>,
  devDependencies: Record<string, string> = {},
): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "template-test", type: "module", packageManager: "npm@11.0.0", scripts, devDependencies, engines: { node: ">=24" } }, null, 2)}\n`,
  );
  commit(root);
  return root;
}

function scriptsOf(root: string) {
  return parseManifest(read(root, "package.json")).scripts ?? {};
}

test("template sync writes the suppressions scripts that checks requires (#88)", (t) => {
  const root = templateRepo(t, TEMPLATE_SCRIPTS);
  syncRepository(root, { profile: "template" });
  assert.equal(scriptsOf(root).suppressions, "antelopejs-suppressions");
  assert.equal(
    scriptsOf(root)["suppressions:update"],
    "antelopejs-suppressions --update",
  );
});

test("template sync adopts the suppression budget that antelopejs-suppressions requires (#92)", (t) => {
  const root = templateRepo(t, TEMPLATE_SCRIPTS);
  put(
    root,
    "src/index.ts",
    "// @ts-expect-error untyped fixture\nexport const value: number = '1';\n",
  );
  commit(root);
  assert.equal(bin(root, "sync", ["--profile", "template"]).status, 0);
  const suppressions = bin(root, "suppressions");
  assert.equal(suppressions.status, 0, suppressions.stderr);
  assert.equal(
    bin(root, "sync", ["--check", "--profile", "template"]).status,
    0,
  );
});

test("template sync writes .agents/setup executable in the template source and --check flags its absence but not the repository's own .agents/setup.local, while a scaffold, which ships without .agents/, gets none; a sync that keeps the script to the full profile, or writes it into every template, fails one of them", (t) => {
  const source = templateRepo(t, TEMPLATE_SCRIPTS);
  markTemplateSource(source);
  assert.equal(bin(source, "sync", TEMPLATE).status, 0);
  assert.equal(read(source, ".agents/setup"), SETUP_SCRIPT);
  assert.equal(isExecutable(source, ".agents/setup"), true);
  const local = "#!/usr/bin/env bash\necho docker\n";
  put(source, ".agents/setup.local", local);
  chmodSync(join(source, ".agents/setup.local"), 0o755);
  commit(source);
  assert.equal(bin(source, "sync", ["--check", ...TEMPLATE]).status, 0);
  assert.equal(bin(source, "sync", TEMPLATE).status, 0);
  assert.equal(read(source, ".agents/setup.local"), local);
  rmSync(join(source, ".agents/setup"));
  const drift = bin(source, "sync", ["--check", ...TEMPLATE]);
  assert.equal(drift.status, 1);
  assert.equal(drift.stdout, "Drift: .agents/setup; run antelopejs-sync\n");

  const scaffold = templateRepo(t, TEMPLATE_SCRIPTS);
  assert.equal(bin(scaffold, "sync", TEMPLATE).status, 0);
  assert.equal(existsSync(join(scaffold, ".agents/setup")), false);
  assert.equal(bin(scaffold, "sync", ["--check", ...TEMPLATE]).status, 0);
});

test("template sync --check reports a missing script and writes nothing (#88)", (t) => {
  const root = templateRepo(t, TEMPLATE_SCRIPTS);
  const before = read(root, "package.json");
  const result = syncRepository(root, { check: true, profile: "template" });
  assert.ok(result.paths.includes("package.json"));
  assert.equal(read(root, "package.json"), before);
  assert.equal(
    bin(root, "sync", ["--check", "--profile", "template"]).status,
    1,
  );
});

test("template sync keeps the template profile's own scripts and leaves a complete package.json byte for byte", (t) => {
  const root = templateRepo(
    t,
    {
      ...TEMPLATE_SCRIPTS,
      suppressions: "antelopejs-suppressions",
      "suppressions:update": "antelopejs-suppressions --update",
      size: "antelopejs-check-size",
      typecheck: "tsc --noEmit -p tsconfig.build.json",
      lint: "oxlint && pnpm --dir frontend lint",
      format: "oxfmt .",
      "format:check": "oxfmt --check .",
      knip: "knip --workspace .",
    },
    { knip: VERSIONS.knip, "oxlint-tsgolint": VERSIONS.tsgolint },
  );
  const before = read(root, "package.json");
  syncRepository(root, { profile: "template" });
  assert.equal(read(root, "package.json"), before);
});

test("template sync keeps the template profile sync scripts while it adds the missing ones", (t) => {
  const root = templateRepo(t, TEMPLATE_SCRIPTS);
  syncRepository(root, { profile: "template" });
  const scripts = scriptsOf(root);
  assert.equal(scripts.sync, TEMPLATE_SCRIPTS.sync);
  assert.equal(scripts["sync:check"], TEMPLATE_SCRIPTS["sync:check"]);
  assert.equal(scripts.checks, TEMPLATE_SCRIPTS.checks);
});

test("a fresh template synced with the template profile has every script and file its checks steps run (#41)", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  const sync = bin(root, "sync", ["--profile", "template"]);
  assert.equal(sync.status, 0, sync.stderr);
  assert.match(
    sync.stdout + sync.stderr,
    /Added devDependencies\. Run install/,
  );
  const scripts = scriptsOf(root);
  assert.equal(scripts["ci:gates"], CI_GATES_SCRIPT);
  for (const step of [
    "checks",
    "typecheck",
    "lint",
    "format:check",
    "knip",
    "size",
    "suppressions",
    "sync:check",
  ])
    assert.ok(scripts[step], `missing script ${step}`);
  assert.equal(
    scripts["sync:check"],
    "antelopejs-sync --profile template --check",
  );
  assert.ok(
    parseManifest(read(root, "package.json")).devDependencies?.knip,
    "knip devDependency",
  );
  const suppressions = bin(root, "suppressions");
  assert.equal(suppressions.status, 0, suppressions.stderr);
  const check = bin(root, "sync", ["--check", "--profile", "template"]);
  assert.equal(check.status, 0, check.stdout);
});

test("template sync overwrites a different ci:gates script with the shared gates", (t) => {
  const root = templateRepo(t, {
    ...TEMPLATE_SCRIPTS,
    "ci:gates": "echo stale",
  });
  syncRepository(root, { profile: "template" });
  assert.equal(scriptsOf(root)["ci:gates"], CI_GATES_SCRIPT);
});
