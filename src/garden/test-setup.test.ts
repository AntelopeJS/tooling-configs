import assert from "node:assert/strict";
import test from "node:test";

import { testSetup } from "./checks/test-setup.ts";
import { FakeApi } from "./helpers/fake-api.ts";
import type { Finding } from "./types.ts";

type Files = Record<string, string>;
type Manifest = Parameters<typeof JSON.stringify>[0];

const manifest = (body: Manifest) => JSON.stringify(body);

async function findings(repos: Record<string, Files>): Promise<Finding[]> {
  const api = new FakeApi().org(Object.keys(repos).map((name) => ({ name })));
  for (const [name, files] of Object.entries(repos)) api.repo(name, files);
  const result = await testSetup.run(api.context());
  return result.kind === "findings" ? result.findings : [];
}

async function keys(repos: Record<string, Files>): Promise<string[]> {
  return (await findings(repos)).map(({ key }) => key);
}

const HEALTHY = {
  "package.json": manifest({
    name: "@antelopejs/mollie",
    scripts: { test: "pnpm run build && ajs module test .", build: "tsc" },
    devDependencies: { mocha: "^12.0.0", "fast-check": "4.3.0" },
    antelopeJs: {
      implements: ["@antelopejs/interface-payment"],
      test: "src/test/antelope.test.ts",
    },
  }),
  ".github/workflows/ci.yml":
    'jobs:\n  ci:\n    with:\n      formal-checks: |\n        [{"skill": "formal-lifecycle"}]\n',
  ".agents/skills/formal-lifecycle/SKILL.md": "# Lifecycle\n",
  ".agents/skills/formal-lifecycle/check.mjs": "",
  ".agents/skills/formal-calendar/SKILL.md":
    "# Calendar\n\n```sh\npnpm run build && pnpm exec ajs module test . -f dist/test/calendar.test.js\n```\n",
  "src/test/antelope.test.ts": "export default defineConfig({});\n",
  "src/test/calendar.test.ts": "",
  "src/test/conformance.test.ts": "",
} satisfies Files;

test("a repository whose test script runs its suites and formal properties, on current tools, has no finding", async () => {
  assert.deepEqual(await findings({ mollie: HEALTHY }), []);
});

test("a root test script that only runs another package's check is reported, caught by a check that reads the root manifest alone", async () => {
  assert.deepEqual(
    await keys({
      "dms-saas": {
        "package.json": manifest({
          scripts: { test: "pnpm --filter @acme/shop check:exports" },
        }),
        "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
        "packages/shop/package.json": manifest({
          name: "@acme/shop",
          scripts: { "check:exports": "node scripts/check-exports.mjs" },
        }),
      },
    }),
    ["dms-saas|test-setup|test-script"],
  );
});

test("a tool major is compared with the one more than half of the repositories reached, a newer one included, caught by a check that takes the newest or the most frequent major", async () => {
  const using = (range: string) => ({
    "package.json": manifest({
      scripts: { test: "vitest run" },
      devDependencies: { vitest: range },
    }),
  });
  const [old, ...others] = await findings({
    a: using("^3.2.4"),
    b: using("^3.2.4"),
    c: using("^4.0.0"),
    d: using("^4.1.0"),
    e: using("^5.0.0"),
  });
  assert.equal(old.key, "a|test-setup|major:vitest");
  assert.match(
    old.evidence,
    /package\.json has vitest \^3\.2\.4, while 3 of the 5 repositories that use it are on 4 or newer/,
  );
  assert.deepEqual(
    others.map(({ key }) => key),
    ["b|test-setup|major:vitest"],
  );
});

test("a formal skill with a check.mjs no workflow names is reported although a test file it cites runs, and one a workflow only names in a comment too", async () => {
  assert.deepEqual(
    await keys({
      mollie: {
        ...HEALTHY,
        ".github/workflows/ci.yml":
          "jobs:\n  ci:\n    # formal-lifecycle is slow\n    uses: x\n",
        ".agents/skills/formal-lifecycle/SKILL.md":
          "```sh\npnpm exec mocha dist/test/calendar.test.js\n```\n",
      },
    }),
    ["mollie|test-setup|formal:formal-lifecycle"],
  );
});

test("a formal skill whose test file the test script leaves out is reported with that file, caught by a check that only asks for the file to exist", async () => {
  const [skill, ...others] = await findings({
    "dms-database": {
      "package.json": manifest({
        scripts: {
          test: "ajs module test . -f dist/test/other.test.js",
          "formal:write-back": "ajs module test . -f dist/test/write.test.js",
        },
      }),
      ".agents/skills/formal-write-back/SKILL.md":
        "```sh\npnpm run formal:write-back\n```\n",
      "src/test/other.test.ts": "",
      "src/test/write.test.ts": "",
    },
  });
  assert.equal(skill.key, "dms-database|test-setup|formal:formal-write-back");
  assert.match(skill.evidence, /reaches src\/test\/write\.test\.ts/);
  assert.deepEqual(others, []);
});

test("a conformance suite the test script's file list leaves out is reported, as stripe's is, until a workflow runs a script that reaches it", async () => {
  const stripe = (workflow: string) => ({
    "package.json": manifest({
      scripts: {
        test: "ajs module test . -f dist/test/webhook.test.js --timeout 30000",
        "test:stripe": "MODE=live ajs module test . --timeout 30000",
      },
    }),
    ".github/workflows/ci.yml": workflow,
    "src/test/conformance.test.ts": "",
    "src/test/webhook.test.ts": "",
  });
  assert.deepEqual(await keys({ stripe: stripe("jobs: {}\n") }), [
    "stripe|test-setup|conformance:src/test/conformance.test.ts",
  ]);
  assert.deepEqual(
    await keys({ stripe: stripe("steps:\n  - run: pnpm run test:stripe\n") }),
    [],
  );
});

test("a workflow that runs a script with a flag around run reaches its suites, where a check that reads the flag as the script name reports them", async () => {
  for (const line of [
    "pnpm run --silent test:stripe",
    "pnpm --silent run test:stripe",
    "npm run --silent test:stripe",
  ])
    assert.deepEqual(
      await keys({
        stripe: {
          "package.json": manifest({
            scripts: {
              test: "ajs module test . -f dist/test/webhook.test.js",
              "test:stripe": "ajs module test .",
            },
          }),
          ".github/workflows/ci.yml": `steps:\n  - run: ${line}\n`,
          "src/test/conformance.test.ts": "",
        },
      }),
      [],
      line,
    );
});

test("a glob decides which suites a runner reaches, from the package it runs in", async () => {
  assert.deepEqual(
    await keys({
      shop: {
        "package.json": manifest({
          scripts: { test: "pnpm --dir packages/shop test" },
        }),
        "packages/shop/package.json": manifest({
          scripts: { test: "tsc && node --test 'dist/unit/**/*.test.js'" },
        }),
        "packages/shop/src/unit/deep/conformance.test.ts": "",
        "packages/shop/src/live/conformance.test.ts": "",
      },
    }),
    ["shop|test-setup|conformance:packages/shop/src/live/conformance.test.ts"],
  );
});

test("an option's value is not the list of tests, so a config, setup or reporter file hides no suite, which a check that takes every script word after the runner for a test does", async () => {
  const runs = (test: string) => ({
    "package.json": manifest({ scripts: { test } }),
    "src/test/conformance.test.ts": "",
  });
  assert.deepEqual(
    await keys({
      config: runs("mocha --config .mocharc.cjs"),
      setup: runs("node --test --import ./test/setup.mjs"),
      reporter: runs("node --test --test-reporter=./reporter.mjs"),
      folder: runs("mocha dist/test --require ./dist/setup.js"),
      listed: runs("mocha dist/test/a.test.js --timeout 30000"),
    }),
    ["listed|test-setup|conformance:src/test/conformance.test.ts"],
  );
});

const tested = (name: string, config: string, interfaces?: string[]) => ({
  "package.json": manifest({
    name: `@antelopejs/${name}`,
    scripts: { test: "ajs module test ." },
    antelopeJs: { implements: interfaces, test: "src/antelope.test.ts" },
  }),
  "src/antelope.test.ts": config,
});
const ON_REDIS =
  'modules: { redis: { source: "@antelopejs/redis", config: { useMock: true } } }';

test("an interface suite is reported when its own repository and every module that implements it use a mock, as interface-redis is, not when one module runs it for real", async () => {
  const org = {
    "interface-redis": tested("interface-redis", ON_REDIS),
    redis: tested("redis", "config: { useMock: true }", [
      "@antelopejs/interface-redis",
    ]),
  };
  assert.deepEqual(await keys(org), [
    "interface-redis|test-setup|conformance:mock",
  ]);
  assert.deepEqual(
    await keys({
      ...org,
      valkey: tested("valkey", "config: { url: process.env.URL }", [
        "@antelopejs/interface-redis",
      ]),
    }),
    [],
  );
});
