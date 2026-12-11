import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test, { type TestContext } from "node:test";

import { CHECK_STEPS } from "./checks.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";

/** The steps that read the npm registry; every other step is skipped, so `readme:version` alone decides the run. */
const REGISTRY_STEPS = [
  "lockfile:module-peers",
  "dependency:ranges",
  "readme:version",
  "published:types",
];

const OTHER_STEPS = CHECK_STEPS.filter(
  (step) => !REGISTRY_STEPS.includes(step),
).join(",");

/** A repository on `origin/main` whose README range no longer admits its own version, then a pull request commit that writes `path`. */
function pullRequest(t: TestContext, path: string): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({ name: "@antelopejs/brevo", version: "0.0.9" }),
  );
  put(
    root,
    "README.md",
    '```ts\nsource: { type: "package", package: "@antelopejs/brevo", version: "^0.0.6" }\n```\n',
  );
  put(root, "src/index.ts", "export const value = 1;\n");
  put(root, "playground/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  put(root, "antelope.config.ts", "export default {};\n");
  commit(root);
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
    cwd: root,
  });
  put(root, path, `${read(root, path)}\n`);
  commit(root);
  return root;
}

test("a pull request that changes a package.json, a lockfile, a README or an antelope.config.ts runs the registry steps on the draft, fast and full tiers, and one that changes neither skips them, where a tier that skips them on every pull request lets a Renovate update through to the merge queue and one that never skips them reads the registry on every pull request", (t) => {
  const cases = [
    { path: "package.json", runs: true },
    { path: "playground/pnpm-lock.yaml", runs: true },
    { path: "README.md", runs: true },
    { path: "antelope.config.ts", runs: true },
    { path: "src/index.ts", runs: false },
  ];
  for (const { path, runs } of cases) {
    const root = pullRequest(t, path);
    for (const tier of ["draft", "fast", "full"]) {
      const result = bin(root, "checks", ["--no-services"], {
        ANTELOPEJS_CHECKS_SKIP: OTHER_STEPS,
        ANTELOPEJS_CI_TIER: tier,
        GITHUB_BASE_REF: "main",
      });
      const label = `${path} on ${tier}: ${result.stdout}${result.stderr}`;
      if (runs) {
        assert.equal(result.status, 1, label);
        assert.match(
          result.stdout,
          /^\[readme:version\]\nREADME\.md:2 /,
          label,
        );
      } else {
        assert.equal(result.status, 0, label);
        assert.doesNotMatch(result.stdout, /\[readme:version\]/, label);
      }
    }
  }
});
