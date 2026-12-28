# `antelopejs/no-wall-clock-test-bound`

The time a test measures on the wall clock includes the time its host spends on other work, so an upper limit fails on a loaded CI runner while the code is right. A lower limit fails too: Node counts a timer from the start of the event loop's turn, so a 40 ms timer can fire 39 ms after the test read the clock.

## What it flags

In a test file, an assertion that holds `Date.now() - x` or `performance.now() - x` to a limit:

- A comparison: `assert.ok(performance.now() - started < 500)`, also joined to another condition with `&&` or `||`.
- A matcher that orders numbers: `expect(Date.now() - started).to.be.lessThan(500)`, `.at.least`, `.within`, `.toBeLessThan`, `assert.isBelow` and their synonyms.
- Arithmetic on the difference, such as `(performance.now() - started) / 1000`.

These pass:

- An elapsed time stored in a variable first, which the rule does not follow. It is as fragile as the direct form.
- An exact time, `assert.equal(Date.now() - started, 250)`, which only a faked clock can pass.
- A clock read compared with a date, such as `assert.ok(session.expiresAt > Date.now())`, or passed to the code under test, such as `store.since(Date.now() - DAY_MS)`.
- A polling loop outside an assertion, such as `while (Date.now() - started < 5_000)`.

## Fix

- Assert the answer that only the right path gives. When a limit proves that a call stopped at its timeout, assert the timeout's error. When it proves that a call did not wait, assert what the code would have done after the wait.
- To test a delay, fake the clock (`vi.useFakeTimers()`, `mock.timers` of `node:test`) and assert the state just before and at the exact time.
- To refuse an algorithm that takes quadratic time, limit the CPU time `process.cpuUsage()` reads, or count the steps.
- To stop a test that hangs, use the test runner's own timeout.

## Example

```ts fragment [src/pattern.ts]
export function isSlug(text: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(text);
}
```

```ts flagged fragment [test/pattern.test.ts]
import { strict as assert } from "node:assert";
import { test } from "node:test";

import { isSlug } from "../src/pattern.js";

test("a long text is refused without backtracking", () => {
  const started = performance.now();
  assert.equal(isSlug(`${"a".repeat(50_000)}!`), false);
  assert.ok(performance.now() - started < 500);
});
```

```ts fixed fragment [test/pattern.test.ts]
import { strict as assert } from "node:assert";
import { test } from "node:test";

import { isSlug } from "../src/pattern.js";

test("a long text is refused without backtracking", () => {
  const started = process.cpuUsage();
  assert.equal(isSlug(`${"a".repeat(50_000)}!`), false);
  const { user, system } = process.cpuUsage(started);
  assert.ok((user + system) / 1000 < 500);
});
```
