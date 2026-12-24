import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { CHECK_STEPS } from "./checks.ts";
import { bin, put, report, testRepo } from "./helpers/test-repo.ts";

/** A repository with `scripts`, and with the workspace package `@acme/shop` when `shop` gives its scripts, checked with every step but `test:runs` skipped. */
function testRuns(
  t: TestContext,
  scripts: Record<string, string>,
  shop?: Record<string, string>,
) {
  const root = testRepo(t);
  if (shop) {
    put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
    put(
      root,
      "packages/shop/package.json",
      JSON.stringify({ name: "@acme/shop", scripts: shop }),
    );
  }
  put(
    root,
    "package.json",
    JSON.stringify({ packageManager: "npm@11.0.0", scripts }),
  );
  return bin(root, "checks", ["--no-services"], {
    ANTELOPEJS_CHECKS_SKIP: CHECK_STEPS.filter(
      (step) => step !== "test:runs",
    ).join(","),
  });
}

test("a test script that only echoes fails and names the script, as mailchimp's does, caught by a check that only asks for a test script", (t) => {
  const result = testRuns(t, { test: "echo 'No tests defined'" });
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    report(result.stdout),
    /^\[test:runs\]\npackage\.json: the test script runs no test: "echo 'No tests defined'"\./,
  );
});

test("a test script that only runs the build fails, as interface-mongodb's does, caught by a check that counts any script run as a test", (t) => {
  const result = testRuns(t, {
    test: "pnpm run build",
    build: "rimraf dist && tsc",
  });
  assert.equal(result.status, 1, result.stdout);
  assert.match(report(result.stdout), /the test script runs no test/);
});

test("an echo whose quoted text holds && vitest still fails, caught by a check that splits commands inside quotes", (t) => {
  const result = testRuns(t, { test: "echo 'run && vitest run later'" });
  assert.equal(result.status, 1, result.stdout);
});

test("a build then a test runner passes, as brevo's does, caught by a check that fails every script holding a build", (t) => {
  const result = testRuns(t, {
    test: "pnpm run build && ajs module test . --timeout 30000",
    build: "rimraf dist && tsc",
  });
  assert.equal(result.status, 0, result.stdout);
  assert.match(report(result.stdout), /^Checks: 1 passed, 0 failed, /mu);
});

test("a test script that runs another package's tests passes, caught by a check that follows --dir into this package's scripts", (t) => {
  const result = testRuns(t, {
    test: "pnpm --dir frontend-vue test",
  });
  assert.equal(result.status, 0, result.stdout);
});

test("a runner after || passes, caught by a check that does not split commands on ||", (t) => {
  const result = testRuns(t, { test: '[ -n "$PREBUILT" ] || vitest run' });
  assert.equal(result.status, 0, result.stdout);
});

test("a compiler behind a VAR=value prefix fails, caught by a check that reads the assignment as the program", (t) => {
  const result = testRuns(t, { test: "NODE_ENV=test CI=1 tsup" });
  assert.equal(result.status, 1, result.stdout);
});

test("a runner the package manager starts by name passes, caught by a check that follows a script the package does not have", (t) => {
  const result = testRuns(t, { test: "pnpm vitest run" });
  assert.equal(result.status, 0, result.stdout);
});

const CHECK_EXPORTS = { "check:exports": "node scripts/check-exports.mjs" };

for (const command of [
  "pnpm --filter @acme/shop check:exports",
  'pnpm --filter "@acme/shop" run check:exports',
  "pnpm --dir packages/shop check:exports",
  "cd packages/shop && pnpm check:exports",
])
  test(`${command} fails when that script is no test, as dms-saas's is, caught by a check that counts any run in another package`, (t) => {
    const result = testRuns(t, { test: command }, CHECK_EXPORTS);
    assert.equal(result.status, 1, result.stdout);
    assert.match(report(result.stdout), /the test script runs no test/);
  });

for (const [name, script] of [
  ["test:unit", "node scripts/run.mjs"],
  ["check", "tsc && mocha dist"],
])
  test(`a run of another package's ${name}, ${script}, passes, caught by a check that fails every run in another package`, (t) => {
    const result = testRuns(
      t,
      { test: `pnpm --filter @acme/shop ${name}` },
      { [name]: script },
    );
    assert.equal(result.status, 0, result.stdout);
  });
