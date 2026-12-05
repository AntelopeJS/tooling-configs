import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test, { type TestContext } from "node:test";

import { writeTool } from "./helpers/shell.ts";
import { bin, testRepo } from "./helpers/test-repo.ts";

/** A `gh` on PATH that answers the property-values read with `pack`, or fails as a signed-out `gh` does when `pack` is `undefined`. */
function ghWithPack(t: TestContext, pack: string | undefined) {
  const directory = mkdtempSync(join(tmpdir(), "antelope-gh-pack-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const answer =
    pack === undefined
      ? 'process.stderr.write("gh auth login\\n"); process.exit(1);'
      : `if (process.argv.slice(2).join(" ") !== "api repos/{owner}/{repo}/properties/values") process.exit(1);\nprocess.stdout.write(${JSON.stringify(
          JSON.stringify([
            { property_name: "tier", value: "1" },
            { property_name: "pack", value: pack },
          ]),
        )});`;
  writeTool(directory, "gh", answer);
  return { PATH: [directory, process.env.PATH ?? ""].join(delimiter) };
}

const TEMPLATE = ["--profile", "template"];

for (const args of [[], ["--check"]])
  test(`sync ${args.join(" ")} refuses the full profile in a repository whose pack property is template and names the scripts to set, where a sync that reads only the flag lets a template whose scripts lost --profile template inherit the full profile's hooks, CLAUDE.md and prepare script`, (t) => {
    const root = testRepo(t);
    const result = bin(root, "sync", args, ghWithPack(t, "template"));
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr,
      `antelopejs-sync runs the full profile but this repository's pack property is template: set "sync" to "antelopejs-sync --profile template" and "sync:check" to "antelopejs-sync --check --profile template"\n`,
    );
    assert.equal(result.stdout, "");
  });

test("sync --check passes a template repository whose scripts carry --profile template, where a guard that refuses every profile of a template pack fails the repository that is right", (t) => {
  const root = testRepo(t);
  const env = ghWithPack(t, "template");
  assert.equal(bin(root, "sync", TEMPLATE, env).status, 0);
  const check = bin(root, "sync", [...TEMPLATE, "--check"], env);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync refuses the template profile in a repository whose pack property is full and names the full scripts, where a guard that checks only the template pack lets a full repository's scripts gain --profile template", (t) => {
  const root = testRepo(t);
  const result = bin(root, "sync", TEMPLATE, ghWithPack(t, "full"));
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    `antelopejs-sync runs the template profile but this repository's pack property is full: set "sync" to "antelopejs-sync" and "sync:check" to "antelopejs-sync --check"\n`,
  );
});

for (const [label, pack] of [
  ["signed out", undefined],
  ["a pack property that names no profile", "other"],
] as const)
  test(`sync runs the full profile when gh is ${label}, where a guard that fails on an unreadable pack breaks every scaffold and fork`, (t) => {
    const root = testRepo(t);
    const result = bin(root, "sync", [], ghWithPack(t, pack));
    assert.equal(result.status, 0, result.stderr);
  });
