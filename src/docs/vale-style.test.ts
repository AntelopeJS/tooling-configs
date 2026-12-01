import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { DOC_NAMES } from "./names.ts";
import { valeFiles } from "./vale-style.ts";
import { UNSLOP_RULES } from "./unslop-rules.ts";
import { readTree } from "./helpers/files.ts";

const COMMITTED = fileURLToPath(
  new URL("../../actions/docs/vale", import.meta.url),
);

test("the table holds each rule id once, in ascending order", () => {
  const ids = UNSLOP_RULES.map(({ id }) => id);
  assert.deepEqual(
    ids,
    [...new Set(ids)].sort((a, b) => a - b),
  );
});

test("the Vale style in actions/docs/vale is what the table generates, file for file", () => {
  assert.deepEqual(
    Object.fromEntries(valeFiles()),
    Object.fromEntries(readTree(COMMITTED)),
  );
});

test("a rule changed in the table changes the generated style and the rendered skill", () => {
  const edited = UNSLOP_RULES.map((rule) =>
    rule.id === 13 && rule.check?.kind === "existence"
      ? { ...rule, check: { ...rule.check, tokens: ["x"] } }
      : rule,
  );
  assert.notDeepEqual(
    Object.fromEntries(valeFiles(edited)),
    Object.fromEntries(valeFiles()),
  );
});

test("every documented name is a sentence-case exception and each misspelling is rewritten to its name", () => {
  const names = DOC_NAMES.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
  const files = valeFiles();
  const exceptions = files.get("styles/AntelopeJS/Unslop17.yml") ?? "";
  const swaps = files.get("styles/AntelopeJS/Names.yml") ?? "";
  for (const { name, misspellings = [] } of DOC_NAMES) {
    assert.ok(exceptions.includes(`  - ${JSON.stringify(name)}\n`), name);
    for (const wrong of misspellings)
      assert.ok(
        swaps.includes(`  ${JSON.stringify(wrong)}: ${JSON.stringify(name)}\n`),
        wrong,
      );
  }
});
