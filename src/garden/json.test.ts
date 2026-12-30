import assert from "node:assert/strict";
import test from "node:test";

import { isString, optStr, str, stringValues, strings } from "./json.ts";

test("isString recognizes strings and rejects non-strings without coercing objects with a toString key or null prototype", () => {
  assert.equal(isString(""), true);
  assert.equal(isString("hello"), true);
  assert.equal(isString(0), false);
  assert.equal(isString(false), false);
  assert.equal(isString(null), false);
  assert.equal(isString([]), false);
  assert.equal(isString({}), false);
  assert.equal(isString({ toString: 1 }), false);
  assert.equal(isString({ toString: null }), false);
  assert.equal(isString(Object.create(null)), false);
});

test("string decoders reject objects with a toString key cleanly instead of throwing a primitive conversion TypeError", () => {
  assert.equal(optStr({ name: { toString: 1 } }, "name"), undefined);
  assert.deepEqual(
    stringValues({ ok: "yes", bad: { toString: null } }),
    new Map([["ok", "yes"]]),
  );
  assert.deepEqual(strings({ items: ["a", { toString: 1 }, "b"] }, "items"), [
    "a",
    "b",
  ]);
  assert.throws(
    () => str({ name: { toString: 1 } }, "name"),
    /name: expected a string/,
  );
});
