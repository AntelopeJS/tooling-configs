import assert from "node:assert/strict";
import test from "node:test";

import { CHECKS_SKIP_ENV } from "./checks.ts";
import { bin, put, read, report, testRepo } from "./helpers/test-repo.ts";

test("checks suppresses passing output, reports missing scripts, and continues after failures", (t) => {
  const root = testRepo(t);
  const scripts = {
    typecheck: "node -e \"console.log('hidden success')\"",
    lint: "node -e \"console.error('lint broke');process.exit(2)\"",
    "format:check": "node -e \"console.log('hidden success')\"",
    knip: "node -e \"console.log('hidden success')\"",
    test: "node -e \"console.log('hidden success')\"",
    "sync:check": "node -e \"console.error('later failure');process.exit(1)\"",
  };
  put(
    root,
    "package.json",
    JSON.stringify({ packageManager: "npm@11.0.0", scripts }),
  );
  const result = bin(root, "checks");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /lint broke/);
  assert.match(result.stdout, /Missing package.json script "size"/);
  assert.match(result.stdout, /later failure/);
  assert.doesNotMatch(result.stdout, /hidden success/);
  assert.match(result.stdout, /Missing package.json script "suppressions"/);
  assert.deepEqual(
    result.stdout.match(/^gate .*$/gmu)?.toSorted(),
    [
      "gate format:check: pass (exit 0)",
      "gate git:identity: pass (exit 0)",
      "gate knip: pass (exit 0)",
      "gate lint: fail (exit 2)",
      "gate size: fail (exit 1)",
      "gate suppressions: fail (exit 1)",
      "gate sync:check: fail (exit 1)",
      "gate test: pass (exit 0)",
      "gate test:runs: pass (exit 0)",
      "gate typecheck: pass (exit 0)",
    ],
    "a line per gate that ran, with the script's own exit code",
  );
  assert.ok(
    result.stdout.endsWith("Checks: 6 passed, 4 failed.\n"),
    "the totals come last, once every step ended",
  );
  put(
    root,
    "package.json",
    JSON.stringify({
      packageManager: "npm@11.0.0",
      scripts: Object.fromEntries(
        [
          "typecheck",
          "lint",
          "format:check",
          "knip",
          "test",
          "size",
          "suppressions",
          "sync:check",
        ].map((name) => [name, "node -e \"console.log('hidden success')\""]),
      ),
    }),
  );
  const passing = bin(root, "checks");
  assert.equal(passing.status, 0);
  assert.equal(report(passing.stdout), "Checks: 10 passed, 0 failed.\n");
  assert.equal(passing.stderr, "");
});

const ALL_STEPS = [
  "typecheck",
  "lint",
  "format:check",
  "knip",
  "test",
  "size",
  "suppressions",
  "sync:check",
];

function stepsRepo(
  t: Parameters<typeof testRepo>[0],
  failing: string[],
  extra: Record<string, string> = {},
) {
  const root = testRepo(t);
  const scripts = Object.fromEntries(
    ALL_STEPS.map((name) => [
      name,
      failing.includes(name)
        ? `node -e "console.error('${name} ran');process.exit(1)"`
        : 'node -e "process.exit(0)"',
    ]),
  );
  put(
    root,
    "package.json",
    JSON.stringify({
      packageManager: "npm@11.0.0",
      scripts: { ...scripts, ...extra },
    }),
  );
  return root;
}

test("ANTELOPEJS_CHECKS_SKIP leaves the named steps unrun and reports them as skipped, not passed", (t) => {
  const root = stepsRepo(t, ["test", "size"]);
  const result = bin(root, "checks", [], {
    ANTELOPEJS_CHECKS_SKIP: " test , size ",
  });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(
    report(result.stdout),
    "Checks: 8 passed, 0 failed, 2 skipped.\n",
  );
  assert.doesNotMatch(
    result.stdout,
    /^gate (test|size): /mu,
    "a skipped step has no gate line, so none reads as passed",
  );
});

test("checks --list names each gate the repository has with its command, built-in and registry-only gates marked, and runs none; a list of every known step or of names alone fails it", (t) => {
  const root = stepsRepo(t, ALL_STEPS, { lint: "" });
  put(
    root,
    "README.md",
    '```ts\nexport default defineConfig({\n  modules: {\n    brevo: {\n      source: { type: "package", package: "@antelopejs/brevo", version: "~0.0.9" },\n    },\n  },\n});\n```\n',
  );
  const result = bin(root, "checks", ["--list"]);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(
    result.stdout,
    [
      `typecheck: npm run typecheck (node -e "console.error('typecheck ran');process.exit(1)")`,
      `lint: missing package.json script "lint"; run antelopejs-sync`,
      `format:check: npm run format:check (node -e "console.error('format:check ran');process.exit(1)")`,
      `knip: npm run knip (node -e "console.error('knip ran');process.exit(1)")`,
      `test: npm run test (node -e "console.error('test ran');process.exit(1)")`,
      "test:runs: built into antelopejs-checks",
      `size: npm run size (node -e "console.error('size ran');process.exit(1)")`,
      `suppressions: npm run suppressions (node -e "console.error('suppressions ran');process.exit(1)")`,
      `sync:check: npm run sync:check (node -e "console.error('sync:check ran');process.exit(1)")`,
      "git:identity: built into antelopejs-checks",
      "readme:version: built into antelopejs-checks, in the --registry run only",
      "",
    ].join("\n"),
  );
});

test("ANTELOPEJS_CHECKS_SKIP still runs the steps it does not name", (t) => {
  const root = stepsRepo(t, ["test", "lint"]);
  const result = bin(root, "checks", [], { ANTELOPEJS_CHECKS_SKIP: "test" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /lint ran/);
  assert.doesNotMatch(result.stdout, /test ran/);
  assert.match(result.stdout, /Checks: 8 passed, 1 failed, 1 skipped\./);
});

test("an unknown ANTELOPEJS_CHECKS_SKIP name fails and names the valid steps instead of skipping nothing", (t) => {
  const root = stepsRepo(t, []);
  const result = bin(root, "checks", [], {
    ANTELOPEJS_CHECKS_SKIP: "tset,test",
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Unknown step "tset"/);
  assert.match(
    result.stdout,
    /Valid steps: typecheck, lint, format:check, knip, test, test:runs, size, suppressions, budgets, sync:check, lockfile:frozen, lockfile:singletons, lockfile:antelopejs-peers, lockfile:module-peers, pnpm:release-age, dependency:ranges, dependency:one-range, dependency:engines, git:identity, readme:version, published:types, ci:gates\./,
  );
});

test("a checks skip set in the test runner's own environment does not reach the bin under test", (t) => {
  const previous = process.env[CHECKS_SKIP_ENV];
  process.env[CHECKS_SKIP_ENV] = "test";
  t.after(() => {
    if (previous === undefined) delete process.env[CHECKS_SKIP_ENV];
    else process.env[CHECKS_SKIP_ENV] = previous;
  });
  const root = stepsRepo(t, ["test"]);
  const result = bin(root, "checks");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Checks: 9 passed, 1 failed\./);
});

test("an unset, empty or blank ANTELOPEJS_CHECKS_SKIP runs every step", (t) => {
  const root = stepsRepo(t, ["test"]);
  const settings: Record<string, string>[] = [
    {},
    { ANTELOPEJS_CHECKS_SKIP: "" },
    { ANTELOPEJS_CHECKS_SKIP: " , " },
  ];
  for (const env of settings) {
    const result = bin(root, "checks", [], env);
    assert.equal(result.status, 1, JSON.stringify(env));
    assert.match(result.stdout, /Checks: 9 passed, 1 failed\./);
  }
});

const FAILING_GATES = {
  "ci:gates": "node -e \"console.error('gates ran');process.exit(1)\"",
};

test("a failing ci:gates script fails checks and is named [ci:gates]", (t) => {
  const root = stepsRepo(t, [], FAILING_GATES);
  const result = bin(root, "checks", [], { GITHUB_ACTIONS: "" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /\[ci:gates\]\n[\s\S]*gates ran/);
  assert.match(result.stdout, /Checks: 10 passed, 1 failed\./);
});

test("ci:gates is skipped and counted as skipped in a GitHub Actions run, where CI runs those gates in its own jobs", (t) => {
  const root = stepsRepo(t, [], FAILING_GATES);
  const result = bin(root, "checks", [], { GITHUB_ACTIONS: "true" });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(
    report(result.stdout),
    "Checks: 10 passed, 0 failed, 1 skipped.\n",
  );
});

test("a repository without a ci:gates script neither runs nor counts the step", (t) => {
  const root = stepsRepo(t, []);
  const result = bin(root, "checks", [], { GITHUB_ACTIONS: "" });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report(result.stdout), "Checks: 10 passed, 0 failed.\n");
});

test("ci:gates runs after the other steps, so its builds never race them", (t) => {
  const root = stepsRepo(t, [], {
    "ci:gates":
      "node -e \"require('fs').appendFileSync('order.log','gates\\n')\"",
    test: "node -e \"setTimeout(()=>require('fs').appendFileSync('order.log','test\\n'),300)\"",
  });
  const result = bin(root, "checks", [], { GITHUB_ACTIONS: "" });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(read(root, "order.log"), "test\ngates\n");
});
