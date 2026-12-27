import assert from "node:assert/strict";
import test from "node:test";

import { admits } from "./semver.ts";

test("a 0.x caret stops at the next minor, so a range that skips the newest minor excludes it", () => {
  assert.equal(admits("^0.2.3", "0.2.9"), true);
  assert.equal(admits("^0.2.3", "0.3.0"), false);
  assert.equal(admits(">=0.7.1 <0.8.0", "0.9.0"), false);
});

test("a tilde, an exact pin, alternatives and wildcards each follow their npm meaning", () => {
  assert.equal(admits("~1.4.2", "1.4.9"), true);
  assert.equal(admits("~1.4.2", "1.5.0"), false);
  assert.equal(admits("1.4.2", "1.4.3"), false);
  assert.equal(admits("<1.0.0 || >=2.0.0 <3.0.0", "2.5.0"), true);
  assert.equal(admits("*", "9.9.9"), true);
  assert.equal(admits("workspace:*", "9.9.9"), true);
});

test("a prerelease, a partial version and a hyphen range follow npm, where a parser that drops the prerelease and reads a partial version as a wildcard admits 0.5.2-next, 2.0.0 for ^1 and 0.9.0 for ~0.4, and refuses 0.4.5 for 0.4.0 - 0.5.0", () => {
  assert.equal(admits("^0.5.0", "0.5.2-next.926.g1a2b3c4"), false);
  assert.equal(admits("^1", "2.0.0"), false);
  assert.equal(admits("~0.4", "0.9.0"), false);
  assert.equal(admits("0.4.0 - 0.5.0", "0.4.5"), true);
});
