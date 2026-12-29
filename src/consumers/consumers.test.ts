import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import test from "node:test";

import type { JsonValue } from "../garden/json.ts";
import { tempDir } from "../helpers/temp-dir.ts";
import { commit, put, testRepo } from "../guardrails/helpers/test-repo.ts";
import type { warningRules } from "../oxc/rollout.ts";
import {
  checkConsumers,
  discoverConsumers,
  enclosingNodeModules,
  ownRegistryVerdict,
  parseConcurrency,
  parseConsumers,
  reportLines,
  rolloutLines,
  type Verdict,
} from "./consumers.ts";
import { writeTool } from "../guardrails/helpers/shell.ts";
import { fakeGitHub, orbMachine, useEnv } from "./helpers/orb.ts";

function node(name: string, packageJson: string | null): JsonValue {
  return {
    name,
    packageJson: packageJson === null ? null : { text: packageJson },
  };
}

function page(...nodes: JsonValue[]): JsonValue {
  return { data: { organization: { repositories: { nodes } } } };
}

const PACKAGE = "@antelopejs/tooling-configs";
const LINT = { lint: "oxlint" };

function manifest(extra: Record<string, JsonValue>): string {
  return JSON.stringify({ name: "x", scripts: LINT, ...extra });
}

const PAGES = [
  page(
    node("zeta", manifest({ dependencies: { [PACKAGE]: "1" } })),
    node("alpha", manifest({ devDependencies: { [PACKAGE]: "1" } })),
    node("empty", null),
    node("broken", "{not json"),
    node("unrelated", manifest({ devDependencies: { other: "1" } })),
    node(
      "no-lint",
      JSON.stringify({ devDependencies: { [PACKAGE]: "1" }, scripts: {} }),
    ),
  ),
  page(
    node("middle", manifest({ peerDependencies: { [PACKAGE]: "1" } })),
    node(
      "tooling-configs",
      manifest({ name: PACKAGE, devDependencies: { [PACKAGE]: "1" } }),
    ),
  ),
];

test("parseConsumers keeps dependents of any dependency kind from every page, sorted, which reading only the first page or one kind would not", () => {
  assert.deepEqual(parseConsumers(PAGES), ["alpha", "middle", "zeta"]);
});

test("discoverConsumers reads the manifest of a repo with an integration branch there, which reading only the default branch would not", async (t) => {
  const dependency = { devDependencies: { [PACKAGE]: "1" } };
  const depends = manifest(dependency);
  const cloud = (extra: Record<string, JsonValue>) =>
    manifest({ name: "@antelopejs-private/cloud", ...extra });
  const branches = {
    gains: { HEAD: cloud({}), develop: cloud(dependency) },
    drops: { HEAD: cloud(dependency), develop: cloud({}) },
    trunk: { HEAD: depends, develop: manifest({}) },
  };
  const bin = tempDir(t, "consumers-gh-");
  writeTool(
    bin,
    "gh",
    `const args = process.argv.slice(2);
const query = args.find((arg) => arg.startsWith("query="));
const asked = args.find((arg) => arg.startsWith("manifest=")).slice("manifest=".length);
const nodes = Object.entries(${JSON.stringify(branches)}).map(([name, files]) => {
  const node = { name };
  for (const [, alias, literal] of query.matchAll(/(\\w+): object\\(expression: (?:"([^"]+)"|\\$manifest)\\)/g))
    node[alias] = { text: files[(literal ?? asked).split(":")[0]] };
  return node;
});
console.log(JSON.stringify([{ data: { organization: { repositories: { nodes } } } }]));`,
  );
  useEnv(t, { PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}` });

  assert.deepEqual(await discoverConsumers(), ["gains", "trunk"]);
});

test("parseConsumers throws when no repo qualifies, which an empty list would pass as a clean run", () => {
  assert.throws(() => parseConsumers([page(node("empty", null))]), /No repo/u);
});

test("reportLines is empty when every consumer is clean, which a summary line would not be", () => {
  assert.deepEqual(
    reportLines([
      { repo: "a", kind: "clean" },
      { repo: "b", kind: "clean" },
    ]),
    [],
  );
});

test("reportLines lists each failing repo with its indented output and counts failures out of all repos, which printing clean repos or counting only failures as the total would not", () => {
  assert.deepEqual(
    reportLines([
      { repo: "a", kind: "clean" },
      { repo: "b", kind: "violations", output: "one\ntwo\n\n" },
      { repo: "c", kind: "install failed", output: "boom" },
    ]),
    [
      "b: violations",
      "  one",
      "  two",
      "c: install failed",
      "  boom",
      "2 of 3 consumers need a fix before release: b, c.",
    ],
  );
});

test("reportLines of a registry run names each drifting repo with its indented output and ends on the drift sentence, which the lint summary would not", () => {
  assert.deepEqual(
    reportLines(
      [
        { repo: "a", kind: "clean" },
        { repo: "b", kind: "registry drift", output: "range\n" },
        { repo: "c", kind: "registry drift", output: "peer" },
      ],
      "registry",
    ),
    [
      "b: registry drift",
      "  range",
      "c: registry drift",
      "  peer",
      "2 of 3 repos drift from the registry: b, c. In each, antelopejs-sync moves the dependency ranges it can, and each other step prints its own fix above.",
    ],
  );
});

test("ownRegistryVerdict reports the drift of the registry steps on the package's own checkout, caught by an implementation that runs the default steps or leaves its own repo out", async (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "@antelopejs/brevo",
      version: "0.0.9",
      scripts: { lint: 'node -e "process.exit(1)"' },
    }),
  );
  put(
    root,
    "README.md",
    '```ts\nsource: { type: "package", package: "@antelopejs/brevo", version: "^0.0.6" }\n```\n',
  );
  commit(root);
  const verdict = await ownRegistryVerdict("brevo", root);
  assert.ok(verdict.kind === "registry drift", JSON.stringify(verdict));
  assert.match(verdict.output, /^\[readme:version\]\nREADME\.md:2 /);
});

test("enclosingNodeModules finds the nearest node_modules in the checkout dir or above it, which looking only in the dir or only above it would not", (t) => {
  const root = tempDir(t, "consumers-test-");
  const dir = join(root, "a", "b");
  mkdirSync(join(root, "node_modules"));
  mkdirSync(dir, { recursive: true });
  assert.equal(enclosingNodeModules(dir), join(root, "node_modules"));
  mkdirSync(join(dir, "node_modules"));
  assert.equal(enclosingNodeModules(dir), join(dir, "node_modules"));
});

const POSIX_GH = {
  skip:
    process.platform === "win32" &&
    "the stand-in gh is a shell script, which Node cannot spawn on Windows",
};

for (const { machine, ghLogin, ghToken, ghOffline, password } of [
  { machine: "gh has no login", password: "orb-token" },
  { machine: "gh gets no token", ghOffline: true, password: "orb-token" },
  { machine: "gh is logged in", ghLogin: "gh-token", password: "gh-token" },
  { machine: "GH_TOKEN is set", ghToken: "env-token", password: "env-token" },
]) {
  test(
    `checkConsumers reaches GitHub with one gh run at most when ${machine} and the global git config has its own helper, which a credential helper that runs gh, whose git re-enters it, would not`,
    POSIX_GH,
    async (t) => {
      const { port, seen } = await fakeGitHub(t, {
        challenge: true,
        holdMs: 0,
      });
      const { dir, ghCalls } = orbMachine(t, port, {
        ghLogin,
        ghToken,
        ghOffline,
      });
      await checkConsumers(["alpha"], dir, "unused.tgz", "registry", {
        concurrency: 1,
      });
      assert.deepEqual(
        { ghRunsAtMostOne: ghCalls() <= 1, passwords: seen.passwords },
        { ghRunsAtMostOne: true, passwords: [password] },
      );
    },
  );
}

test(
  "checkConsumers checks as many consumers at once as its concurrency and no more, which a fixed pool or one at a time would not",
  POSIX_GH,
  async (t) => {
    const { port, seen } = await fakeGitHub(t, {
      challenge: false,
      holdMs: 300,
    });
    const { dir } = orbMachine(t, port, { ghToken: "env-token" });
    const verdicts = await checkConsumers(
      ["a", "b", "c", "d", "e"],
      dir,
      "unused.tgz",
      "registry",
      { concurrency: 2 },
    );
    assert.deepEqual(
      { checked: verdicts.length, maxActive: seen.maxActive },
      { checked: 5, maxActive: 2 },
    );
  },
);

test("parseConcurrency is 1 when unset, so one install at a time fits an Amp orb, and takes a positive integer, which the former fixed 4 or a fraction would not", () => {
  assert.deepEqual(
    [parseConcurrency(undefined), parseConcurrency("3")],
    [1, 3],
  );
  for (const value of ["0", "-1", "2.5", "two", ""])
    assert.throws(
      () => parseConcurrency(value),
      /positive integer/u,
      JSON.stringify(value),
    );
});

type WarningRule = ReturnType<typeof warningRules>[number];

const OLD = {
  rule: "antelopejs/no-comments",
  added: "2026-12-01",
} satisfies WarningRule;
const NEW = {
  rule: "anti-slop/no-reflect-get",
  added: "2026-12-10",
} satisfies WarningRule;
const WARNING = [OLD, NEW];

function breaks(repo: string, output: string): Verdict {
  return { repo, kind: "rule warnings", output };
}

test("rolloutLines names the repos that break a rule inside its window with the day count, which reporting only past-window rules or a zero-based day would not", () => {
  assert.deepEqual(
    rolloutLines(
      [
        breaks("a", "x anti-slop(no-reflect-get): m"),
        breaks("b", "anti-slop/no-reflect-get"),
        { repo: "c", kind: "clean" },
      ],
      "2026-12-12",
      [NEW],
    ),
    [
      "anti-slop/no-reflect-get: warning since 2026-12-10, day 3 of 7. Repos that break it: a, b.",
    ],
  );
});

test("rolloutLines tells to promote a rule past its window that no repo breaks, and says nothing of a clean rule inside its window, which a promote line for the young rule would not", () => {
  assert.deepEqual(
    rolloutLines([{ repo: "a", kind: "clean" }], "2026-12-12", WARNING),
    [
      "antelopejs/no-comments: warning since 2026-12-01, past 7 days and no repo breaks it. Promote it: set its promoted date in src/oxc/rollout.ts.",
    ],
  );
});

test("rolloutLines finds a rule through both the oxlint and the ESLint spelling and lists the repo once, which matching one spelling or counting a repo per match would not", () => {
  assert.deepEqual(
    rolloutLines(
      [
        breaks(
          "a",
          "antelopejs(no-comments) one\n  antelopejs/no-comments two\n",
        ),
        breaks("b", "  antelopejs/no-comments"),
        { repo: "c", kind: "clean" },
      ],
      "2026-12-12",
      [OLD],
    ),
    [
      "antelopejs/no-comments: warning since 2026-12-01, past 7 days, for the Friday report. Repos that break it: a, b.",
    ],
  );
});

test("rolloutLines ignores a promoted or unknown rule name in the output, which listing every name it finds would not", () => {
  assert.deepEqual(
    rolloutLines(
      [breaks("a", "antelopejs(no-comments) anti-slop(no-module-mocking)")],
      "2026-12-12",
      [NEW],
    ),
    [
      "a: rule warnings",
      "  antelopejs(no-comments) anti-slop(no-module-mocking)",
      "1 repos could not be linted, so no rule is promoted: a.",
    ],
  );
});

test("rolloutLines lists an unchecked repo and withholds the promote line, which promoting while a repo could not be linted would not", () => {
  assert.deepEqual(
    rolloutLines(
      [
        { repo: "a", kind: "checkout failed", output: "no repo\n" },
        { repo: "b", kind: "install failed", output: "boom" },
        { repo: "d", kind: "clean" },
      ],
      "2026-12-12",
      WARNING,
    ),
    [
      "a: checkout failed",
      "  no repo",
      "b: install failed",
      "  boom",
      "2 repos could not be linted, so no rule is promoted: a, b.",
    ],
  );
});

test("rolloutLines is empty when every repo is clean and every rule is inside its window, which a summary line would not be", () => {
  assert.deepEqual(
    rolloutLines([{ repo: "a", kind: "clean" }], "2026-12-12", [NEW]),
    [],
  );
});

test("rolloutLines counts whole UTC days across a month end, which comparing day numbers would not", () => {
  assert.deepEqual(
    rolloutLines([breaks("a", "antelopejs/no-comments")], "2027-01-02", [
      { rule: "antelopejs/no-comments", added: "2026-12-30" },
    ]),
    [
      "antelopejs/no-comments: warning since 2026-12-30, day 4 of 7. Repos that break it: a.",
    ],
  );
});
