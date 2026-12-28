import assert from "node:assert/strict";
import test from "node:test";

import { check, rules } from "./helpers/check.ts";

test("a spec whose rules match the record exits 0 and prints one line per rule", () => {
  const run = check({ findings: { BelowThree: 4, NotTwo: 3 } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
    "holds  Bounded (5 states)",
    "finding BelowThree: 4 states (recorded 4): Initial -> Inc -> Inc -> Inc",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a rule that breaks without a record exits 1 with BROKEN", () => {
  const run = check({ findings: { NotTwo: 3 } });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
    "BROKEN BelowThree: Initial -> Inc -> Inc -> Inc",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
  ]);
  assert.match(run.lines.at(-1) ?? "", /^TLC output kept in /);
});

test("a finding that breaks at another length exits 1 with CHANGED", () => {
  const run = check({ findings: { BelowThree: 4, NotTwo: 5 } });
  assert.equal(run.status, 1, run.stderr);
  assert.ok(
    run.lines.includes(
      "CHANGED NotTwo: 3 states (recorded 5): Initial -> Inc -> Inc",
    ),
    run.lines.join("\n"),
  );
});

test("a recorded finding that now holds exits 1 with HOLDS", () => {
  const run = check({ findings: { Bounded: 2, BelowThree: 4, NotTwo: 3 } });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
    "HOLDS  Bounded: the finding is gone (5 states)",
    "finding BelowThree: 4 states (recorded 4): Initial -> Inc -> Inc -> Inc",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
  ]);
});

test("another configuration keeps its constraint", () => {
  const run = check({ config: "Counter.small", findings: { NotTwo: 3 } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.small.cfg) with Limit = 4",
    "holds  Bounded, BelowThree (2 states)",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a rule broken in the several-worker run prints the same shortest trace on every run", () => {
  const grid = { spec: "Grid", findings: {} };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const run = check(grid);
    assert.equal(run.status, 1, run.stderr);
    assert.deepEqual(rules(run.lines), [
      "TLC 1.7.4 on Grid.tla (Grid.cfg) with N = 12",
      `BROKEN NoCorner: Initial -> ${Array(12).fill("IncA").join(" -> ")} -> ${Array(11).fill("IncB").join(" -> ")}`,
    ]);
  }
});

const RECORDED_PATHS = { findings: { NotBad: 2 }, violating: { NotBad: 1 } };

test("a finding recorded with its violating states matches while no new path breaks the rule", () => {
  const run = check({ spec: "Paths", ...RECORDED_PATHS });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Paths.tla (Paths.cfg) with Detour = FALSE",
    "finding NotBad: 2 states (recorded 2), 1 violating (recorded 1): Initial -> Jump",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a longer new path to a recorded finding exits 1 with CHANGED", () => {
  const run = check({
    spec: "Paths",
    config: "Paths.detour",
    ...RECORDED_PATHS,
  });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Paths.tla (Paths.detour.cfg) with Detour = TRUE",
    "CHANGED NotBad: 2 states (recorded 2), 2 violating (recorded 1): Initial -> Jump",
  ]);
});

test("a finding that is not an invariant of the configuration exits 2", () => {
  const run = check({ findings: { Missing: 1 } });
  assert.equal(run.status, 2);
  assert.equal(
    run.stderr,
    "check: finding Missing is not an INVARIANT in Counter.cfg\n",
  );
  assert.deepEqual(run.lines, []);
});

test("a violating count covers every reachable state that breaks the finding", () => {
  const run = check({
    spec: "Grid",
    config: "Grid.wide",
    findings: { Low: 4 },
    violating: { Low: 9251 },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Grid.tla (Grid.wide.cfg) with N = 20",
    "finding Low: 4 states (recorded 4), 9251 violating (recorded 9251): Initial -> IncA -> IncA -> IncA",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a violating count leaves out the states a CONSTRAINT keeps out of the model", () => {
  const run = check({
    spec: "Grid",
    config: "Grid.box",
    findings: { Low: 4 },
    violating: { Low: 10 },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.lines.includes(
      "finding Low: 4 states (recorded 4), 10 violating (recorded 10): Initial -> IncA -> IncA -> IncA",
    ),
    run.lines.join("\n"),
  );
});

test("a violating count under an ACTION_CONSTRAINT exits 2", () => {
  const run = check({
    spec: "Grid",
    config: "Grid.action",
    findings: { Low: 4 },
    violating: { Low: 10 },
  });
  assert.equal(run.status, 2);
  assert.equal(
    run.stderr,
    "check: violating counts states outside an ACTION_CONSTRAINT; Grid.action.cfg has one\n",
  );
});

test("a bound line naming no single rule exits 2 rather than dropping the bound", () => {
  const run = check({ spec: "Grid", config: "Grid.stacked", findings: {} });
  assert.equal(run.status, 2);
  assert.equal(
    run.stderr,
    'check: Grid.stacked.cfg: "CONSTRAINT" is not one keyword and one name; write one CONSTRAINT, ACTION_CONSTRAINT, SYMMETRY or VIEW line per name\n',
  );
});

test("a violating count for a rule that is not a finding exits 2", () => {
  const run = check({ findings: { NotTwo: 3 }, violating: { Bounded: 1 } });
  assert.equal(run.status, 2);
  assert.equal(run.stderr, "check: violating Bounded is not a finding\n");
  assert.deepEqual(run.lines, []);
});

test("a Java that cannot start exits 2", () => {
  const run = check({ findings: {} }, { JAVA: "/nonexistent/java" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^check: cannot run \/nonexistent\/java: /);
});
