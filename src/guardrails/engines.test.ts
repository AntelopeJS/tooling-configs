import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { Manifest } from "./package.ts";
import { bin, commit, put, report, testRepo } from "./helpers/test-repo.ts";

const PASSING_STEPS = [
  "typecheck",
  "lint",
  "format:check",
  "knip",
  "test",
  "size",
  "suppressions",
  "sync:check",
];

interface Fixture {
  own?: string;
  theirs?: string;
  private?: boolean;
  field?: "dependencies" | "devDependencies";
}

/** A committed package declaring `engines.node` `own` and depending on `driver`, installed with `engines.node` `theirs`. */
function repo(t: TestContext, fixture: Fixture): string {
  const root = testRepo(t);
  const manifest: Manifest = {
    name: "pkg",
    version: "1.0.0",
    packageManager: "pnpm@10.2.0",
    scripts: Object.fromEntries(
      PASSING_STEPS.map((name) => [name, 'node -e "process.exit(0)"']),
    ),
    [fixture.field ?? "dependencies"]: { driver: "^7.0.0" },
  };
  if (fixture.own !== undefined) manifest.engines = { node: fixture.own };
  if (fixture.private === true) manifest.private = true;
  put(root, "package.json", JSON.stringify(manifest));
  const driver: Manifest = { name: "driver", version: "7.0.0" };
  if (fixture.theirs !== undefined) driver.engines = { node: fixture.theirs };
  put(root, "node_modules/driver/package.json", JSON.stringify(driver));
  commit(root);
  return root;
}

function run(root: string) {
  return bin(root, "checks");
}

test("a dependency whose engines.node floor is above the package's fails checks naming both, where a check that compares nothing passes the release that breaks Node 18", (t) => {
  const result = run(repo(t, { own: ">=18", theirs: ">=20.19.0" }));
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stdout,
    /\[dependency:engines\]\npackage\.json: dependencies\["driver"\] needs Node\.js >=20\.19\.0 \(floor 20\.19\.0\), above this package's engines\.node ">=18" \(floor 18\.0\.0\)/,
  );
});

test("a dependency whose floor is within the package's passes, where a check that fails on any dependency engines fails here", (t) => {
  const result = run(repo(t, { own: ">=22.18.0", theirs: ">=20.19.0" }));
  assert.doesNotMatch(
    report(result.stdout),
    /dependency:engines/,
    result.stdout,
  );
});

test("a private package, one without engines.node and a dependency without engines.node pass, where a check that treats a missing floor as zero or as infinite fails them", (t) => {
  for (const root of [
    repo(t, { own: ">=18", theirs: ">=20", private: true }),
    repo(t, { theirs: ">=20" }),
    repo(t, { own: ">=18" }),
  ])
    assert.doesNotMatch(report(run(root).stdout), /dependency:engines/);
});

test("a devDependency above the package's floor passes, where a check that reads devDependencies fails a package that ships none of it", (t) => {
  const root = repo(t, {
    own: ">=18",
    theirs: ">=20",
    field: "devDependencies",
  });
  assert.doesNotMatch(report(run(root).stdout), /dependency:engines/);
});
