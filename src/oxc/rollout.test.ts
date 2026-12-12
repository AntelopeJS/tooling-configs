import assert from "node:assert/strict";
import { test } from "node:test";

import antiSlopPlugin from "./anti-slop/index.ts";
import guardrailsPlugin from "./guardrails/index.ts";
import {
  isRolloutRule,
  ROLLOUT_ENV,
  RULE_ROLLOUT,
  type IsoDate,
  type Rollout,
  rolloutSeverity,
  WARNING_DAYS,
  warningRules,
} from "./rollout.ts";

const POLICY_START: IsoDate = "2026-12-12";
const DAY_MS = 86_400_000;

function pluginRules(): string[] {
  return [
    ...Object.keys(antiSlopPlugin.rules).map((rule) => `anti-slop/${rule}`),
    ...Object.keys(guardrailsPlugin.rules).map((rule) => `antelopejs/${rule}`),
  ];
}

function entries(): [string, Rollout][] {
  return Object.keys(RULE_ROLLOUT)
    .filter(isRolloutRule)
    .map((rule) => [rule, RULE_ROLLOUT[rule]]);
}

test("the rollout table names exactly the rules of the two plugins, which a new rule with no date or a stale entry would break", () => {
  assert.deepEqual(
    Object.keys(RULE_ROLLOUT).toSorted(),
    pluginRules().toSorted(),
  );
});

test("every rollout date is a real calendar day, which 2026-02-30 or a free-form string would not be", () => {
  for (const [rule, rollout] of entries())
    for (const date of [rollout.added, rollout.promoted]) {
      if (date === undefined) continue;
      assert.equal(new Date(date).toISOString().slice(0, 10), date, rule);
    }
});

test("a rule is never promoted before it was added, which swapped dates would allow", () => {
  for (const [rule, rollout] of entries())
    assert.ok(
      rollout.promoted === undefined || rollout.promoted >= rollout.added,
      rule,
    );
});

test("a rule added since the policy start is promoted at least WARNING_DAYS after it was added or not at all, which a new rule that skips the warning stage would not be", () => {
  for (const [rule, rollout] of entries()) {
    if (rollout.added < POLICY_START || rollout.promoted === undefined)
      continue;
    const days =
      (Date.parse(rollout.promoted) - Date.parse(rollout.added)) / DAY_MS;
    assert.ok(days >= WARNING_DAYS, `${rule} was promoted after ${days} days`);
  }
});

test("rolloutSeverity warns for an unpromoted rule, errors for a promoted one, and errors for an unpromoted one under the rollout env, which ignoring either input would not", () => {
  const added: IsoDate = "2026-12-12";
  assert.equal(rolloutSeverity({ added }, {}), "warn");
  assert.equal(rolloutSeverity({ added, promoted: added }, {}), "error");
  assert.equal(rolloutSeverity({ added }, { [ROLLOUT_ENV]: "error" }), "error");
  assert.equal(rolloutSeverity({ added }, { [ROLLOUT_ENV]: "warn" }), "warn");
});

test("warningRules lists the rules with no promoted date and no other, which listing every rule or only the newest would not", () => {
  const expected = entries()
    .filter(([, rollout]) => rollout.promoted === undefined)
    .map(([rule]) => rule)
    .toSorted();
  assert.deepEqual(
    warningRules()
      .map(({ rule }) => rule)
      .toSorted(),
    expected,
  );
});
