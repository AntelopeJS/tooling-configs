import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { CI_CALLER, CI_PATH } from "./ci-workflow.ts";
import {
  bin,
  markTemplateSource,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";

const TEMPLATE = ["--profile", "template"];
const SCAFFOLD_EXCLUDED_PATHS = [".agents", ".claude/skills"];

const MODULE_TEMPLATE_MANIFEST = `${JSON.stringify({ name: "template-module", type: "module", packageManager: "npm@11.0.0", antelopeJs: { implements: ["antelopejs-module"] } }, null, 2)}\n`;

const MAINTENANCE_JOB = /^ {2}(?:renovate-sync|module-locks):/m;

/** What core does after it copies the source into a project: removes the agent layer, then runs the project's sync. */
function scaffold(root: string): void {
  for (const path of SCAFFOLD_EXCLUDED_PATHS)
    rmSync(join(root, path), { recursive: true, force: true });
  const sync = bin(root, "sync", TEMPLATE);
  assert.equal(sync.status, 0, sync.stderr);
}

function templateSource(t: TestContext, manifest?: string): string {
  const root = testRepo(t);
  markTemplateSource(root);
  put(root, CI_PATH, CI_CALLER);
  if (manifest !== undefined) put(root, "package.json", manifest);
  const sync = bin(root, "sync", TEMPLATE);
  assert.equal(sync.status, 0, sync.stderr);
  return root;
}

for (const [label, manifest] of [
  ["a plain template", undefined],
  [
    "a module template, whose package.json implements an interface",
    MODULE_TEMPLATE_MANIFEST,
  ],
] as const)
  test(`a project scaffolded from ${label}, which core ships without the agent layer, passes the template sync check`, (t) => {
    const root = templateSource(t, manifest);
    scaffold(root);
    const check = bin(root, "sync", [...TEMPLATE, "--check"]);
    assert.equal(check.status, 0, check.stdout);
    assert.equal(check.stdout, "Guardrails are in sync.\n");
    assert.doesNotMatch(read(root, CI_PATH), MAINTENANCE_JOB);
  });

test("a scaffold whose `.agents/skills/` holds other skills, as plugin hooks link there, is not taken for the template source and passes the check", (t) => {
  const root = templateSource(t);
  scaffold(root);
  rmSync(join(root, "renovate.json"));
  put(root, ".agents/skills/.gitignore", "*\n");
  put(root, ".agents/skills/dms--dms-pages/SKILL.md", "Linked by a hook.\n");
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(check.status, 0, check.stdout);
  assert.equal(check.stdout, "Guardrails are in sync.\n");
});

test("the template source, marked by a writing skill folder, still fails the check on one drifted agent skill", (t) => {
  const root = templateSource(t);
  assert.equal(bin(root, "sync", [...TEMPLATE, "--check"]).status, 0);
  put(root, ".agents/skills/unslop/SKILL.md", "Hand edited.\n");
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(check.status, 1);
  assert.equal(
    check.stdout,
    "Drift: .agents/skills/unslop/SKILL.md; run antelopejs-sync\n",
  );
});

test("the template source still fails the check when one of its writing skills alone is deleted", (t) => {
  const root = templateSource(t);
  rmSync(join(root, ".agents/skills/unslop/SKILL.md"));
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(check.status, 1);
  assert.equal(
    check.stdout,
    "Drift: .agents/skills/unslop/SKILL.md; run antelopejs-sync\n",
  );
});

test("the template source's synced ci.yml keeps the Renovate sync and module-locks jobs and the pull request concurrency, which only its scaffolds drop", (t) => {
  const root = templateSource(t);
  const text = read(root, CI_PATH);
  assert.match(text, /^ {2}renovate-sync:/m);
  assert.match(text, /^ {2}module-locks:/m);
  assert.match(text, /^concurrency:\n {2}group:.*\n {2}cancel-in-progress: /m);
  assert.match(text, /needs: \[ci, renovate-sync, module-locks\]/);
});
