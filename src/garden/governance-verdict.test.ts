import assert from "node:assert/strict";
import test from "node:test";

import { branchGovernance, orgChecksRuleset } from "./checks/governance.ts";
import {
  ORG_SETS,
  PROTECTED,
  ciRule,
  findingSubjects,
  orgWorld,
  protection,
  repoWorld,
  requiredCi,
} from "./helpers/builders.ts";
import type { JsonObject } from "./json.ts";

const ACTIONS_APP = 15368;

function requiring(
  contexts: readonly string[],
  integration_id = ACTIONS_APP,
): JsonObject {
  return ciRule(contexts.map((context) => ({ context, integration_id })));
}

const ACCEPTED = [
  ["verdict / verdict"],
  ["verdict"],
  ["ci / checks"],
  ["verdict / verdict", "ci / checks"],
];

test("a default branch that requires verdict / verdict, verdict or ci / checks from GitHub Actions meets the check, where one that accepts only verdict or ci / checks reports a branch whose ruleset moved to the check of a synced repository", async () => {
  for (const contexts of ACCEPTED)
    assert.deepEqual(
      findingSubjects(
        await branchGovernance.run(
          repoWorld(
            [...PROTECTED.slice(0, 5), requiring(contexts)],
            ORG_SETS,
          ).context(),
        ),
      ),
      [],
      contexts.join(),
    );
});

test("a required verdict from another app or another required context does not meet the check, where one that matches any context lets a foreign status gate the branch", async () => {
  for (const checks of [
    requiring(["verdict / verdict"], 1),
    requiring(["ci / checks"], 1),
    requiring(["verdict /"]),
    requiring(["checks"]),
  ])
    assert.deepEqual(
      findingSubjects(
        await branchGovernance.run(
          repoWorld([...PROTECTED.slice(0, 5), checks], ORG_SETS).context(),
        ),
      ),
      ["main:checks"],
    );
});

test("Required CI that requires verdict / verdict, verdict or ci / checks raises nothing, where a check that accepts only verdict or ci / checks flags the ruleset switch to verdict / verdict as drift", async () => {
  for (const contexts of ACCEPTED)
    assert.deepEqual(
      findingSubjects(
        await orgChecksRuleset.run(
          orgWorld([
            protection(),
            requiredCi({ rules: [requiring(contexts)] }),
          ]).context(),
        ),
      ),
      [],
      contexts.join(),
    );
});
