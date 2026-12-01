import assert from "node:assert/strict";
import { test } from "node:test";

import { dropRequiredGates } from "./ci-gate-ruleset.ts";

const GATE =
  "Gate: .github/workflows/ci.yml job e2e runs beside the ci caller, so ci / checks passes when it fails. verdict needs it with ci, so require verdict in the ruleset.";
const VERDICT_GATE =
  "Gate: .github/workflows/ci.yml job e2e runs beside the ci caller, so ci / checks passes when it fails. verdict / verdict needs it with ci, so require verdict / verdict in the ruleset.";
const OTHER = "Note: something else.";

test("no Gate note when the ruleset requires verdict, so a filter that keeps it fails", () => {
  assert.deepEqual(dropRequiredGates([GATE, OTHER], new Set(["verdict"])), [
    OTHER,
  ]);
});

test("the Gate note stays when verdict is not required, so a filter that drops every Gate note fails", () => {
  assert.deepEqual(dropRequiredGates([GATE], new Set(["ci / checks"])), [GATE]);
  assert.deepEqual(dropRequiredGates([GATE], new Set()), [GATE]);
});

test("a Gate note naming verdict / verdict is dropped when that check is required and kept when only verdict is, so a pattern that stops at the first space fails", () => {
  assert.deepEqual(
    dropRequiredGates(
      [VERDICT_GATE, OTHER],
      new Set(["verdict / verdict", "ci / checks"]),
    ),
    [OTHER],
  );
  assert.deepEqual(dropRequiredGates([VERDICT_GATE], new Set(["verdict"])), [
    VERDICT_GATE,
  ]);
});
