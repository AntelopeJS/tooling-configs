import assert from "node:assert/strict";
import { delimiter } from "node:path";
import test from "node:test";

import { parseJson } from "../garden/json.ts";
import {
  parseRequiredContexts,
  readRequiredContexts,
} from "../guardrails/ci-gate-ruleset.ts";
import { fixture } from "../guardrails/helpers/ci-text.ts";
import { writeTool } from "../guardrails/helpers/shell.ts";
import { commit, put, testRepo } from "../guardrails/helpers/test-repo.ts";
import { tempDir } from "../helpers/temp-dir.ts";
import { lostCheckVerdict, reportLines } from "./consumers.ts";

/** What `GET /repos/{owner}/{repo}/rules/branches/main` answers for a repo whose ruleset requires `contexts`, beside a rule of another type. */
function ruleset(...contexts: string[]): string {
  return JSON.stringify([
    { type: "deletion", ruleset_id: 1 },
    {
      type: "required_status_checks",
      ruleset_id: 2,
      parameters: {
        required_status_checks: contexts.map((context) => ({
          context,
          integration_id: 15368,
        })),
      },
    },
  ]);
}

function consumer(t: test.TestContext, ci: string): string {
  const root = testRepo(t);
  put(root, ".github/workflows/ci.yml", ci);
  commit(root);
  return root;
}

const readRuleset = (rules: string) => () =>
  parseRequiredContexts(parseJson(rules));

test("a candidate that syncs the inline verdict into the call to ci-verdict.yml fails a consumer whose ruleset requires verdict, naming the repo and the check, which a check that only compares against the contexts sync always reports would pass", (t) => {
  const root = consumer(t, fixture("dms-lang-ci.yml"));
  const verdict = lostCheckVerdict(
    "dms-lang",
    root,
    readRuleset(ruleset("verdict", "ci / checks")),
  );
  assert.equal(verdict?.kind, "required check lost");
  const lines = reportLines(verdict === undefined ? [] : [verdict]);
  assert.match(lines[0] ?? "", /^dms-lang: required check lost$/u);
  assert.match(lines.join("\n"), /^ {2}verdict: required by its ruleset/mu);
  assert.doesNotMatch(lines.join("\n"), /ci \/ checks: required/u);
});

test("a ruleset that already requires verdict / verdict and one that requires a check another app reports pass, which blaming every required context absent from the synced CI would not", (t) => {
  const root = consumer(t, fixture("dms-lang-ci.yml"));
  for (const required of [
    ["verdict / verdict", "ci / checks"],
    ["CodeQL", "ci / checks"],
  ])
    assert.equal(
      lostCheckVerdict("dms-lang", root, readRuleset(ruleset(...required))),
      undefined,
      required.join(", "),
    );
});

test("a consumer whose .dependency-cruiser.cjs prints a line passes when no check is lost, which planning its ci.yml with the entry-only check would not", (t) => {
  const root = consumer(t, fixture("dms-lang-ci.yml"));
  put(
    root,
    ".dependency-cruiser.cjs",
    'console.log("loaded");\nmodule.exports = { forbidden: [] };\n',
  );
  commit(root);
  assert.equal(
    lostCheckVerdict("dms-lang", root, readRuleset(ruleset("ci / checks"))),
    undefined,
  );
});

test("a ruleset that cannot be read fails the consumer, which a release that passes unchecked would not", (t) => {
  const root = consumer(t, fixture("dms-lang-ci.yml"));
  const verdict = lostCheckVerdict("dms-lang", root, () => undefined);
  assert.equal(verdict?.kind, "required check lost");
  assert.match(
    reportLines(verdict === undefined ? [] : [verdict]).join("\n"),
    /could not be read with gh/u,
  );
});

/** Puts a `gh` first on PATH for this test: the default branch is `main`, and each branch of `rules` answers its own. */
function ghWithRules(t: test.TestContext, rules: Record<string, string>): void {
  const directory = tempDir(t, "antelope-gh-");
  writeTool(
    directory,
    "gh",
    `const args = process.argv.slice(2);
process.stdout.write(args[0] === "repo" ? "main\\n" : ${JSON.stringify(rules)}[args[1].split("/").at(-1)]);`,
  );
  const path = process.env.PATH ?? "";
  process.env.PATH = `${directory}${delimiter}${path}`;
  t.after(() => {
    process.env.PATH = path;
  });
}

test("the required checks of a repo with an integration branch are read there, and of any other on its default branch, which reading one branch for both would not", (t) => {
  ghWithRules(t, {
    main: ruleset("ci / checks"),
    develop: ruleset("ci / checks", "feature-flag-line"),
  });
  const required = (name: string) => {
    const root = testRepo(t);
    put(root, "package.json", JSON.stringify({ name }));
    return [...(readRequiredContexts(root) ?? [])];
  };
  assert.deepEqual(required("@antelopejs-private/cloud"), [
    "ci / checks",
    "feature-flag-line",
  ]);
  assert.deepEqual(required("@antelopejs/dms"), ["ci / checks"]);
});
