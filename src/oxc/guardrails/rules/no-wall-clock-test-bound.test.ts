import { RuleTester } from "oxlint/plugins-dev";

import { noWallClockTestBoundRule } from "./no-wall-clock-test-bound.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});
const errors = [{ messageId: "wallClock" }];

tester.run("antelopejs/no-wall-clock-test-bound", noWallClockTestBoundRule, {
  valid: [
    {
      name: "a clock read that is an input of the call under test, reported by a search of the whole assertion",
      code: "expect(store.since(Date.now() - span)).toBeLessThan(5);",
    },
    {
      name: "an exact time, which only a faked clock can pass, reported by a rule that takes any matcher",
      code: "assert.equal(Date.now() - started, LEFT_MS, wait);",
    },
    {
      name: "an expiry in the future, reported by a rule that takes any clock read",
      code: "assert.ok(session.expiresAt > Date.now());",
    },
    {
      name: "the time left before a moment, reported by a rule that takes the clock on either side of the minus",
      code: "expect(Date.parse(change.retryAt) - Date.now()).to.be.at.most(5_000);",
    },
    {
      name: "a past moment used as the limit, reported by a rule that takes the elapsed time on either side",
      code: "assert.ok(row.deletedAt < Date.now() - DAY_MS); expect(row.deletedAt).to.be.below(Date.now() - DAY_MS);",
    },
    {
      name: "a wait outside an assertion, reported by a rule that takes any comparison",
      code: "while (Date.now() - started < 5_000) await sleep(20);",
    },
    {
      name: "CPU time, which the load of the host does not change",
      code: "const cpu = startCpuClock(); decode(body); assert.ok(cpu() < 1000);",
    },
    {
      name: "a condition inside a callback of the assertion, reported by a search of the whole assertion",
      code: "await assert.rejects(until(() => Date.now() - started < 50));",
    },
  ],
  invalid: [
    {
      name: "dms@64b30f0:packages/dms/src/test/unit/builder/database-check-local-credentials.test.ts:408, flaky until dms#1764",
      code: "expect(performance.now() - started).to.be.lessThan(500);",
      errors,
    },
    {
      name: "dms@be88af4:packages/interface-dms/tests/row-rule-decoder.test.mjs:154, flaky until dms#951",
      code: "assert.ok(performance.now() - started < 1000);",
      errors,
    },
    {
      name: "a lower bound, the kind a timer fired early broke in dms#983, missed by a rule that reads upper bounds only",
      code: "expect(Date.now() - saved).to.be.at.least(WATCH_DEBOUNCE_MS);",
      errors,
    },
    {
      name: "mysql@c74b275:src/test/sqlserver/statement-limit.test.ts:75, missed by a rule that reads one-sided matchers only",
      code: "expect(Date.now() - started).to.be.within(LIMIT_MS / 2, HELD_MS);",
      errors,
    },
    {
      name: "template-dms-adonis@7028fd1:tests/unit/mongo_unreachable.spec.ts:39, missed by a rule that reads expect chains only",
      code: "assert.isBelow(performance.now() - startedAt, BUDGET_MS);",
      errors,
    },
    {
      name: "dms-assistant@db677c4:sidecar/tests/integration/recipe-turn.test.ts:206, missed by a rule that reads chai matchers only",
      code: "expect(Date.now() - startedAt).toBeLessThan(INTERRUPT_BUDGET_MS);",
      errors,
    },
    {
      name: "seconds, missed by a rule that wants the bare difference",
      code: "expect((performance.now() - started) / 1000).toBeLessThan(2);",
      errors,
    },
    {
      name: "a limit joined to another condition, missed by a rule that wants the bare comparison",
      code: "assert(answered && Date.now() - started <= LIMIT_MS);",
      errors,
    },
  ],
});
