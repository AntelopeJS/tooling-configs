import assert from "node:assert/strict";
import test from "node:test";

import { parseJson } from "../garden/json.ts";
import { parseRequiredContexts } from "../guardrails/ci-gate-ruleset.ts";
import { fixture } from "../guardrails/helpers/ci-text.ts";
import { commit, put, testRepo } from "../guardrails/helpers/test-repo.ts";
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

test("a ruleset that already requires verdict / verdict, one that requires a check another app reports and one the CI never reported pass, which blaming every required context absent from the synced CI would not", (t) => {
  const root = consumer(t, fixture("dms-lang-ci.yml"));
  for (const required of [
    ["verdict / verdict", "ci / checks"],
    ["CodeQL", "ci / checks"],
    ["never-reported"],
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
