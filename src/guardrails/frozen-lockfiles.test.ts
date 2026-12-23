import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { checkFrozenLockfiles } from "./frozen-lockfiles.ts";
import { bin, put, read, report, testRepo } from "./helpers/test-repo.ts";
import { shimInvocation } from "./run-command.ts";

/** A private package manifest with `dependencies`, which fixtures keep to `link:` ranges pnpm resolves without the registry. */
function manifest(
  name: string,
  dependencies: Record<string, string> = {},
): string {
  return JSON.stringify({ name, private: true, dependencies });
}

/** A lockfile that locks a dependency no manifest declares, so a frozen install of its folder fails. */
const STALE_LOCK =
  "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      gone:\n        specifier: 1.0.0\n        version: 1.0.0\n";

/** Writes `folder`'s lockfile as pnpm does, alone or as the workspace its `pnpm-workspace.yaml` makes it. */
function lock(root: string, folder: string, alone: boolean): void {
  const pnpm = shimInvocation("pnpm", [
    "install",
    "--lockfile-only",
    "--ignore-scripts",
    ...(alone ? ["--ignore-workspace"] : []),
  ]);
  const result = spawnSync(pnpm.command, pnpm.args, {
    cwd: join(root, folder),
    encoding: "utf8",
    shell: pnpm.shell,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

/** A repository whose root workspace lists `packages/*`, with `packages/a` and a `playground` outside the workspace, each locked as pnpm installs it. */
function workspaceRepo(t: TestContext): string {
  const root = testRepo(t);
  put(root, "package.json", manifest("root"));
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  put(root, "packages/a/package.json", manifest("a"));
  put(root, "playground/package.json", manifest("playground"));
  lock(root, ".", false);
  lock(root, "playground", true);
  return root;
}

test("passes when every lockfile matches its manifests", async (t) => {
  const root = workspaceRepo(t);

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
});

test("names a playground outside the workspace whose lockfile misses a dependency, which a run that reads the enclosing workspace passes", async (t) => {
  const root = workspaceRepo(t);
  put(
    root,
    "playground/package.json",
    manifest("playground", { a: "link:../packages/a" }),
  );

  assert.match(
    await checkFrozenLockfiles(root, undefined),
    /^playground\/pnpm-lock\.yaml is out of date with its manifests: run pnpm --dir playground install --lockfile-only and commit it\n/,
  );
});

test("names the root lockfile when a workspace member's manifest drifts from it", async (t) => {
  const root = workspaceRepo(t);
  put(root, "packages/b/package.json", manifest("b", { a: "link:../a" }));

  assert.match(
    await checkFrozenLockfiles(root, undefined),
    /^pnpm-lock\.yaml is out of date with its manifests: run pnpm --dir \. install --lockfile-only and commit it\n/,
  );
});

test("skips the lockfile of a workspace member, which pnpm never reads", async (t) => {
  const root = workspaceRepo(t);
  put(root, "packages/a/pnpm-lock.yaml", STALE_LOCK);

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
});

test("checks a member holding its own pnpm-workspace.yaml as the workspace pnpm installs there", async (t) => {
  const root = workspaceRepo(t);
  put(root, "packages/sub/package.json", manifest("sub"));
  put(root, "packages/sub/pnpm-workspace.yaml", "packages: []\n");
  lock(root, "packages/sub", false);
  lock(root, ".", false);
  put(root, "packages/sub/package.json", manifest("sub", { a: "link:../a" }));

  assert.match(
    await checkFrozenLockfiles(root, undefined),
    /packages\/sub\/pnpm-lock\.yaml is out of date with its manifests/,
  );
});

test("skips the lockfile of a folder an outer workspace lists, though the nearer workspace does not, since the outer install holds it", async (t) => {
  const root = workspaceRepo(t);
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/**\n");
  put(root, "packages/sub/package.json", manifest("sub"));
  put(root, "packages/sub/pnpm-workspace.yaml", "packages: []\n");
  put(root, "packages/sub/y/package.json", manifest("y"));
  lock(root, "packages/sub", false);
  lock(root, ".", false);
  put(root, "packages/sub/y/pnpm-lock.yaml", STALE_LOCK);

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
});

test("checks the lockfile of a folder a `!dir/**` pattern excludes from the workspace, which a glob that only excludes what lies below dir skips", async (t) => {
  const root = workspaceRepo(t);
  put(
    root,
    "pnpm-workspace.yaml",
    "packages:\n  - packages/*\n  - '!packages/c/**'\n",
  );
  put(root, "packages/c/package.json", manifest("c"));
  lock(root, ".", false);
  put(root, "packages/c/pnpm-lock.yaml", STALE_LOCK);

  assert.match(
    await checkFrozenLockfiles(root, undefined),
    /^packages\/c\/pnpm-lock\.yaml is out of date with its manifests/,
  );
});

test("leaves a matching lockfile byte for byte as it was, which pnpm rewrites to its own layout", async (t) => {
  const root = workspaceRepo(t);
  const path = "playground/pnpm-lock.yaml";
  put(root, path, `${read(root, path)}\n\n`);
  const before = read(root, path);

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
  assert.equal(read(root, path), before);
});

test("leaves every package.json byte for byte as it was when pnpm rewrites one during the frozen install, which a run that restores only the lockfile misses", async (t) => {
  const root = workspaceRepo(t);
  put(
    root,
    ".pnpmfile.cjs",
    'const fs = require("node:fs");\nmodule.exports = { hooks: { updateConfig(config) { fs.appendFileSync("package.json", " "); fs.appendFileSync("packages/a/package.json", " "); return config; } } };\n',
  );
  lock(root, ".", false);
  const paths = ["package.json", "packages/a/package.json"];
  const before = paths.map((path) => read(root, path));

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
  assert.deepEqual(
    paths.map((path) => read(root, path)),
    before,
  );
});

test("terminates on a workspace whose packages link each other in a cycle, which a walk that follows symlinked folders never leaves", async (t) => {
  const root = workspaceRepo(t);
  symlinkSync("..", join(root, "packages/a/up"), "dir");
  symlinkSync("../packages", join(root, "playground/packages"), "dir");

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
});

test("skips a folder it cannot read, which a walk that throws on EACCES fails on", async (t) => {
  const root = workspaceRepo(t);
  put(root, "packages/a/locked/x.txt", "x");
  const locked = join(root, "packages/a/locked");
  if (process.platform === "win32" || process.getuid?.() === 0) {
    t.skip("a folder stays readable here");
    return;
  }
  chmodSync(locked, 0o000);

  try {
    assert.equal(await checkFrozenLockfiles(root, undefined), "");
  } finally {
    chmodSync(locked, 0o755);
  }
});

test("puts back a manifest the install deleted with its folder, which a restore that never recreates the folder throws on", async (t) => {
  const root = workspaceRepo(t);
  const before = read(root, "packages/a/package.json");
  put(
    root,
    ".pnpmfile.cjs",
    'const fs = require("node:fs");\nmodule.exports = { hooks: { updateConfig(config) { if (process.argv.includes("--frozen-lockfile")) fs.rmSync("packages/a", { recursive: true }); return config; } } };\n',
  );

  lock(root, ".", false);
  assert.equal(await checkFrozenLockfiles(root, undefined), "");
  assert.ok(existsSync(join(root, "packages/a/package.json")));
  assert.equal(read(root, "packages/a/package.json"), before);
});

test("checks runs lockfile:frozen and names its failure under the step, which a run that never schedules the step passes", (t) => {
  const root = workspaceRepo(t);
  put(
    root,
    "playground/package.json",
    manifest("playground", { a: "link:../packages/a" }),
  );

  const result = bin(root, "checks", [], {
    ANTELOPEJS_CHECKS_SKIP:
      "typecheck,lint,format:check,knip,test,size,suppressions,sync:check,lockfile:singletons,pnpm:release-age,git:identity",
  });

  assert.equal(result.status, 1, result.stdout);
  assert.match(
    report(result.stdout),
    /^\[lockfile:frozen\]\nplayground\/pnpm-lock\.yaml is out of date with its manifests/,
  );
});

test("lint never sees the temporary lockfile pnpm writes, which a run of lockfile:frozen beside lint lets it list", (t) => {
  const root = workspaceRepo(t);
  put(
    root,
    "lint.cjs",
    `const fs = require("node:fs");
const end = Date.now() + 3000;
while (Date.now() < end) {
  const found = fs.readdirSync(".").find((name) => /^pnpm-lock\\.yaml\\.\\d+$/.test(name));
  if (found) {
    console.error("lint saw " + found);
    process.exit(1);
  }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
`,
  );
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "root",
      private: true,
      scripts: { lint: "node lint.cjs" },
    }),
  );
  put(
    root,
    ".pnpmfile.cjs",
    `const fs = require("node:fs");
module.exports = { hooks: { updateConfig(config) {
  if (!process.argv.includes("--frozen-lockfile")) return config;
  fs.writeFileSync("pnpm-lock.yaml.4242", "");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  fs.rmSync("pnpm-lock.yaml.4242");
  return config;
} } };
`,
  );
  lock(root, ".", false);

  const result = bin(root, "checks", [], {
    ANTELOPEJS_CHECKS_CONCURRENCY: "8",
    ANTELOPEJS_CHECKS_SKIP:
      "typecheck,format:check,knip,test,size,suppressions,sync:check,pnpm:release-age,git:identity",
  });

  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /^gate lockfile:frozen: pass/m);
});

test("never runs two lock roots' installs at once, which a run of every root together lets both write a nested lockfile", async (t) => {
  const root = workspaceRepo(t);
  const log = join(root, "install-order.log");
  const hook = `const fs = require("node:fs");
module.exports = { hooks: { updateConfig(config) {
  fs.appendFileSync(${JSON.stringify(log)}, "start\\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  fs.appendFileSync(${JSON.stringify(log)}, "end\\n");
  return config;
} } };
`;
  put(root, ".pnpmfile.cjs", hook);
  put(root, "playground/.pnpmfile.cjs", hook);
  lock(root, ".", false);
  lock(root, "playground", true);
  rmSync(log, { force: true });

  assert.equal(await checkFrozenLockfiles(root, undefined), "");
  const events = read(root, "install-order.log").trim().split("\n");
  assert.ok(events.length >= 4, events.join(","));
  events.forEach((event, index) =>
    assert.equal(event, index % 2 === 0 ? "start" : "end", events.join(",")),
  );
});
