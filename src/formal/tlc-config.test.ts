import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { check, FIXTURES } from "./helpers/check.ts";

/** Runs {@link check} on a copy of the fixtures whose `Counter.cfg` ends with `rules` in place of its invariants. */
function checkRules(t: TestContext, rules: string, findings = {}) {
  const dir = mkdtempSync(join(tmpdir(), "formal-rules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(FIXTURES, dir, { recursive: true });
  writeFileSync(
    join(dir, "Counter.cfg"),
    `SPECIFICATION Spec\nCONSTANTS\n  Limit = 4\n${rules}`,
  );
  return check({ dir, findings });
}

for (const cfg of [
  "INVARIANTS\n  Bounded\n  BelowThree\n",
  "INVARIANT Bounded BelowThree\n",
  "  INVARIANT Bounded \\* the limit\n  INVARIANT BelowThree\n",
  "INVARIANT\n  Bounded (* the limit *)\n  BelowThree\n",
])
  test(`every invariant of ${JSON.stringify(cfg)} is checked, where a runner that reads one name after an INVARIANT at the start of a line passes a spec that breaks BelowThree`, (t) => {
    const run = checkRules(t, cfg);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(
      run.lines.includes("BROKEN BelowThree: Initial -> Inc -> Inc -> Inc"),
      run.lines.join("\n"),
    );
  });

test("an invariant a comment names is not checked, so a runner that reads names out of comments fails", (t) => {
  const run = checkRules(
    t,
    "INVARIANT Bounded \\* not BelowThree\n\\* INVARIANT NotTwo\n",
  );
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.lines.includes("holds  Bounded (5 states)"));
});

for (const comment of ["(*\nCONSTRAINT Small\n*)", "(*\n  Limit = 2\n*)"])
  test(`${JSON.stringify(comment)} changes nothing, where a runner that reads it bounds the model and passes a spec that breaks BelowThree`, (t) => {
    const run = checkRules(t, `${comment}\nINVARIANT BelowThree\n`);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(
      run.lines.includes("BROKEN BelowThree: Initial -> Inc -> Inc -> Inc"),
      run.lines.join("\n"),
    );
  });

test("a CONSTRAINT with a comment after its name bounds the model, where a runner that reads the comment as a second name exits 2", (t) => {
  const run = checkRules(
    t,
    "CONSTRAINT Small \\* keep it small\nINVARIANT BelowThree\n",
  );
  assert.equal(run.status, 0, run.stderr);
});

test("a temporal property exits 2, where a runner that drops the line passes a configuration it did not check", (t) => {
  const run = checkRules(t, "INVARIANT Bounded\nPROPERTY Live\n");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Counter\.cfg names a PROPERTY/);
});

test("a configuration that does not exist exits 2, where an uncaught read error exits 1 as a changed rule does", () => {
  const run = check({ config: "Missing", findings: {} });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^check: cannot read .*Missing\.cfg/m);
});

test("a finding the initial state breaks counts that one state, where a runner that reads only numbered states counts none", (t) => {
  const run = checkRules(t, "INVARIANT Started\n", { Started: 1 });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.lines.includes("finding Started: 1 states (recorded 1): Initial"),
    run.lines.join("\n"),
  );
});
