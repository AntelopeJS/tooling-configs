import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { parseManifest, PREPARE_INSTALL } from "./package.ts";
import { runScript, SCRIPT_SHELLS, writeTool } from "./helpers/shell.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";

const PREVIOUS_PREPARE =
  "if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && command -v lefthook >/dev/null 2>&1; then lefthook install; fi";
const POSIX_PREPARE =
  "if [ -e .git ] && command -v git >/dev/null 2>&1 && command -v lefthook >/dev/null 2>&1 && GIT_DIR=.git GIT_WORK_TREE=. git rev-parse --git-dir >/dev/null 2>&1; then GIT_DIR=.git GIT_WORK_TREE=. lefthook install; fi";
const HOOK_MARKER = "lefthook-installed-here";

function syncedRepo(t: Parameters<typeof testRepo>[0]): string {
  const root = testRepo(t);
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  commit(root);
  return root;
}

function preparedScript(root: string): string {
  const prepare = parseManifest(read(root, "package.json")).scripts?.prepare;
  assert.ok(prepare);
  return prepare;
}

/** A `lefthook` that records the repository whose hooks `lefthook install` would write. */
function stubLefthook(root: string): string {
  const stubs = join(root, "stub-bin");
  mkdirSync(stubs);
  writeTool(
    stubs,
    "lefthook",
    [
      'const { execFileSync } = process.getBuiltinModule("node:child_process");',
      'const { join } = process.getBuiltinModule("node:path");',
      'if (process.argv[2] === "install")',
      `  process.getBuiltinModule("node:fs").writeFileSync(join(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(), "${HOOK_MARKER}"), "");`,
    ].join("\n"),
  );
  return stubs;
}

for (const shell of SCRIPT_SHELLS) {
  test(`${shell}: a package nested in another repository's checkout leaves that repository's hooks alone`, (t) => {
    const outer = syncedRepo(t);
    const prepare = preparedScript(outer);
    const stubs = stubLefthook(outer);
    const nested = join(outer, "cache", "module");
    mkdirSync(nested, { recursive: true });
    const result = runScript(prepare, nested, [stubs], {}, shell);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout + result.stderr, "");
    assert.equal(existsSync(join(outer, HOOK_MARKER)), false);
    assert.equal(existsSync(join(nested, HOOK_MARKER)), false);
  });

  test(`${shell}: the project under development installs its hooks from the checkout, a linked worktree and a symlinked path`, (t) => {
    const root = syncedRepo(t);
    const prepare = preparedScript(root);
    const stubs = stubLefthook(root);
    const top = runScript(prepare, root, [stubs], {}, shell);
    assert.equal(top.status, 0, top.stderr);
    assert.equal(top.stdout + top.stderr, "");
    assert.equal(existsSync(join(root, HOOK_MARKER)), true);

    const worktree = join(root, "linked-worktree");
    execFileSync("git", ["worktree", "add", "-q", worktree, "-b", "linked"], {
      cwd: root,
    });
    assert.equal(existsSync(join(worktree, ".git")), true);
    assert.equal(runScript(prepare, worktree, [stubs], {}, shell).status, 0);
    assert.equal(existsSync(join(worktree, HOOK_MARKER)), true);

    rmSync(join(worktree, HOOK_MARKER));
    const alias = join(root, "alias");
    symlinkSync(worktree, alias);
    assert.equal(runScript(prepare, alias, [stubs], {}, shell).status, 0);
    assert.equal(existsSync(join(worktree, HOOK_MARKER)), true);
  });

  test(`${shell}: GIT_DIR pointing at the outer repository, as inside a git hook, still leaves its hooks alone; a guard that trusts GIT_DIR installs them`, (t) => {
    const outer = syncedRepo(t);
    const prepare = preparedScript(outer);
    const stubs = stubLefthook(outer);
    const nested = join(outer, "cache", "module");
    mkdirSync(nested, { recursive: true });
    const result = runScript(
      prepare,
      nested,
      [stubs],
      {
        GIT_DIR: join(outer, ".git"),
      },
      shell,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(outer, HOOK_MARKER)), false);
    assert.equal(existsSync(join(nested, HOOK_MARKER)), false);
  });

  test(`${shell}: a .git that does not resolve, a dangling gitfile or an empty folder, skips silently instead of failing the install or writing an outer repository's hooks`, (t) => {
    const outer = syncedRepo(t);
    const prepare = preparedScript(outer);
    const stubs = stubLefthook(outer);
    const dangling = join(outer, "copied");
    mkdirSync(dangling);
    put(outer, "copied/.git", "gitdir: ../.git/modules/gone\n");
    const empty = join(outer, "vendored");
    mkdirSync(join(empty, ".git"), { recursive: true });
    for (const cwd of [dangling, empty]) {
      const result = runScript(prepare, cwd, [stubs], {}, shell);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout + result.stderr, "");
    }
    assert.equal(existsSync(join(outer, HOOK_MARKER)), false);
  });

  test(`${shell}: a nested repository installs into its own hooks even with GIT_DIR pointing at the outer one; a guard that only tests for .git lets lefthook follow GIT_DIR`, (t) => {
    const outer = syncedRepo(t);
    const prepare = preparedScript(outer);
    const stubs = stubLefthook(outer);
    const inner = join(outer, "inner");
    mkdirSync(inner);
    execFileSync("git", ["init", "-q"], { cwd: inner });
    const result = runScript(
      prepare,
      inner,
      [stubs],
      {
        GIT_DIR: join(outer, ".git"),
        GIT_WORK_TREE: outer,
      },
      shell,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(outer, HOOK_MARKER)), false);
    assert.equal(existsSync(join(inner, HOOK_MARKER)), true);
  });
}

test("the written prepare is one node command whose program neither a POSIX shell nor cmd.exe expands, and it exits silently outside a checkout; a POSIX `if` line fails under cmd.exe", (t) => {
  const root = syncedRepo(t);
  const program = /^node -e "([^"$`\\%!^]*)"$/.exec(preparedScript(root))?.[1];
  assert.ok(program, preparedScript(root));
  const outside = join(root, "outside");
  mkdirSync(outside);
  const result = spawnSync(process.execPath, ["-e", program], {
    cwd: outside,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout + result.stderr, "");
});

test("sync reports the previous prepare install as drift and rewrites it, keeping the rest of the script", (t) => {
  const root = syncedRepo(t);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
  for (const [previous, expected] of [
    [POSIX_PREPARE, PREPARE_INSTALL],
    [
      `printf existing && ${POSIX_PREPARE}`,
      `printf existing && ${PREPARE_INSTALL}`,
    ],
    [PREVIOUS_PREPARE, PREPARE_INSTALL],
    [
      `printf existing && ${PREVIOUS_PREPARE}`,
      `printf existing && ${PREPARE_INSTALL}`,
    ],
  ]) {
    const manifest = parseManifest(read(root, "package.json"));
    manifest.scripts = { ...manifest.scripts, prepare: previous };
    put(root, "package.json", `${JSON.stringify(manifest, null, 2)}\n`);
    const check = bin(root, "sync", ["--check"]);
    assert.equal(check.status, 1, check.stdout);
    assert.match(check.stdout, /^Drift: package\.json;/m);
    const sync = bin(root, "sync");
    assert.equal(sync.status, 0, sync.stderr);
    assert.equal(preparedScript(root), expected);
    assert.equal(bin(root, "sync", ["--check"]).status, 0);
  }
});

test("a prepare holding both the current and an earlier install keeps only the current one; a migration that stops at the current one leaves the unguarded install", (t) => {
  const root = syncedRepo(t);
  const manifest = JSON.parse(read(root, "package.json"));
  manifest.scripts.prepare = `${PREPARE_INSTALL} && ${PREVIOUS_PREPARE}`;
  put(root, "package.json", `${JSON.stringify(manifest, null, 2)}\n`);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(preparedScript(root), PREPARE_INSTALL);
});

test("an earlier install beside the current one is dropped whatever separator joins them; a dedupe that only knows `&&` keeps both", (t) => {
  const root = syncedRepo(t);
  const manifest = JSON.parse(read(root, "package.json"));
  manifest.scripts.prepare = `${PREVIOUS_PREPARE}; echo kept || ${PREPARE_INSTALL}`;
  put(root, "package.json", `${JSON.stringify(manifest, null, 2)}\n`);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(preparedScript(root), `${PREPARE_INSTALL}; echo kept`);
});
