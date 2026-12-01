import assert from "node:assert/strict";
import test from "node:test";

import { bin, commit, put, testRepo } from "./helpers/test-repo.ts";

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

test("a Renovate pull request runs dependency:ranges on the draft, fast and full tiers and fails on an exact AntelopeJS pin, where a step skipped on every pull request tier lets the pin through to the merge queue, and other branches keep it skipped", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      packageManager: "pnpm@10.33.0",
      scripts: Object.fromEntries(
        PASSING_STEPS.map((name) => [name, 'node -e "process.exit(0)"']),
      ),
      dependencies: { "@antelopejs/dms-frontend": "1.24.9" },
    }),
  );
  put(
    root,
    "pnpm-workspace.yaml",
    'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@antelopejs/*"\n',
  );
  put(
    root,
    "README.md",
    '```ts\nsource: { type: "package", package: "@antelopejs/brevo", version: "^0.0.6" }\n```\n',
  );
  commit(root);
  for (const tier of ["draft", "fast", "full"]) {
    const env = { ANTELOPEJS_CI_TIER: tier };
    const renovate = bin(root, "checks", [], {
      ...env,
      GITHUB_HEAD_REF: "renovate/antelopejs-dms-frontend-1.x",
    });
    assert.equal(renovate.status, 1, `${tier}: ${renovate.stdout}`);
    assert.match(
      renovate.stdout,
      /\[dependency:ranges\]\npackage\.json: dependencies\["@antelopejs\/dms-frontend"\] is "1\.24\.9"/,
    );
    assert.match(renovate.stdout, /, 1 failed, 1 skipped\./);
    const other = bin(root, "checks", [], {
      ...env,
      GITHUB_HEAD_REF: "feat/frontend",
    });
    assert.equal(other.status, 0, `${tier}: ${other.stdout}`);
    assert.match(other.stdout, /, 0 failed, 2 skipped\./);
  }
});
