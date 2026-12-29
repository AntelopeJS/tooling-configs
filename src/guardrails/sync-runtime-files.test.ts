import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { tempDir } from "../helpers/temp-dir.ts";

import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";

const TEMPLATE = ["--profile", "template"];
const LOCK_MESSAGE =
  "antelope-lock/ is written by the AntelopeJS runtime on first run and is neither committed nor ignored: commit it (core says commit antelope-lock/ with antelope.config.ts) or add it to .gitignore";

/** A DMS project template not synced yet: a repository whose root holds `antelope.config.ts`. */
function unsyncedTemplate(t: TestContext): string {
  const root = testRepo(t);
  put(root, "antelope.config.ts", "export default {};\n");
  commit(root);
  return root;
}

/** {@link unsyncedTemplate} after one template sync, committed. */
function projectTemplate(t: TestContext): string {
  const root = unsyncedTemplate(t);
  bin(root, "sync", TEMPLATE);
  commit(root);
  return root;
}

test("sync --profile template writes .mcp.json and .codex/config.toml into .gitignore of a project template that neither tracks nor ignores them, and --check names both before the write, where a sync that leaves them out lets a first dev boot leave the work tree dirty", (t) => {
  const root = unsyncedTemplate(t);
  const before = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(before.status, 1);
  for (const path of [".mcp.json", ".codex/config.toml"])
    assert.ok(
      before.stdout.includes(
        `${path} is written by the AntelopeJS runtime on first run and is neither committed nor ignored`,
      ),
      before.stdout,
    );
  assert.equal(bin(root, "sync", TEMPLATE).status, 0);
  assert.equal(
    read(root, ".gitignore"),
    "node_modules\n.mcp.json\n.codex/config.toml\n",
  );
});

test("a project template that tracks .mcp.json and ignores .codex/config.toml gets no .gitignore write, where a sync that ignores a file the repository commits hides the file its README says to commit", (t) => {
  const root = testRepo(t);
  put(root, "antelope.config.ts", "export default {};\n");
  put(root, ".mcp.json", "{}\n");
  put(root, ".gitignore", "node_modules\n.codex/\n");
  commit(root);
  assert.equal(bin(root, "sync", TEMPLATE).status, 0);
  assert.equal(read(root, ".gitignore"), "node_modules\n.codex/\n");
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.doesNotMatch(check.stdout, /\.gitignore/);
});

test("--check and plain sync say nothing of antelope-lock/ in a committed project no run has written it in, not even once a removed module left the folder empty, where a check that asks only whether the folder is tracked fails every scaffold at its first commit", (t) => {
  const root = projectTemplate(t);
  for (const state of ["absent", "empty"]) {
    if (state === "empty") mkdirSync(join(root, "antelope-lock"));
    const check = bin(root, "sync", [...TEMPLATE, "--check"]);
    assert.equal(check.status, 0, `${state}: ${check.stdout}${check.stderr}`);
    const plain = bin(root, "sync", TEMPLATE);
    assert.doesNotMatch(plain.stdout, /antelope-lock/, state);
  }
});

test("--check fails a project template whose antelope-lock/ is neither tracked nor ignored, and passes once it is committed, where a check that reads only the two agent files lets a first boot leave antelope-lock/ untracked", (t) => {
  const root = projectTemplate(t);
  put(root, "antelope-lock/lock.json", "{}\n");
  const failing = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(failing.status, 1);
  assert.equal(failing.stderr, `${LOCK_MESSAGE}\n`);
  commit(root);
  const passing = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(passing.status, 0, passing.stdout + passing.stderr);
});

test("--check passes a freshly scaffolded project with antelope-lock/ and no commit yet, where a check that counts only committed files fails every template before its first commit, while the next test keeps failing one that has commits", (t) => {
  const root = tempDir(t, "antelope-guardrails-");
  execFileSync("git", ["init", "-q"], { cwd: root });
  put(root, "package.json", '{\n  "name": "fresh",\n  "type": "module"\n}\n');
  put(root, "antelope.config.ts", "export default {};\n");
  bin(root, "sync", TEMPLATE);
  put(root, "antelope-lock/lock.json", "{}\n");
  const fresh = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
});

test("--check passes a project template that ignores antelope-lock/, where a check that demands the lock be tracked fails a repository that chose to ignore it", (t) => {
  const root = projectTemplate(t);
  put(root, ".gitignore", `${read(root, ".gitignore")}antelope-lock/\n`);
  put(root, "antelope-lock/lock.json", "{}\n");
  commit(root);
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("--check still reports antelope-lock/ when a generic lockfile pattern in .gitignore hides files inside it, where --exclude-standard drops the warning", (t) => {
  const root = projectTemplate(t);
  put(root, ".gitignore", `${read(root, ".gitignore")}package-lock.json\n`);
  put(root, "antelope-lock/pkg@1.0.0/package-lock.json", "{}\n");
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(check.status, 1);
  assert.equal(check.stderr, `${LOCK_MESSAGE}\n`);
});

test("plain sync reports the uncommitted antelope-lock/ without failing or blocking its other writes, where a sync that fails on it never writes the .gitignore entries", (t) => {
  const root = unsyncedTemplate(t);
  put(root, "antelope-lock/lock.json", "{}\n");
  const run = bin(root, "sync", TEMPLATE);
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.includes(LOCK_MESSAGE), run.stdout);
  assert.match(read(root, ".gitignore"), /^\.mcp\.json$/m);
});

test("the full profile and a repository without antelope.config.ts leave .gitignore alone, where a sync that ignores the runtime files everywhere rewrites every module's .gitignore", (t) => {
  const full = testRepo(t);
  put(full, "antelope.config.ts", "export default {};\n");
  assert.equal(bin(full, "sync").status, 0);
  assert.equal(read(full, ".gitignore"), "node_modules\n");
  const bare = testRepo(t);
  assert.equal(bin(bare, "sync", TEMPLATE).status, 0);
  assert.equal(read(bare, ".gitignore"), "node_modules\n");
});
