# `antelopejs/no-fs-read-in-tests`

A test that reads source files asserts the text of the code, so it passes while the behaviour is broken and fails when only the wording changes.

## What it flags

In a test file (`*.test.*`, `*.spec.*`, or a file under `test/`, `tests/` or `__tests__/`):

- A `readFileSync` or `readdirSync` imported from `fs` or `node:fs`, such as `import { readFileSync } from "node:fs"`.
- `readFileSync` or `readdirSync` called through an `fs` namespace or default import, or through `require("fs")`, such as `fs.readFileSync(...)`.
- `readFileSync` or `readdirSync` destructured from `require("node:fs")`.

In a test file under `fixtures/`, `helpers/` or `locales/`, which may read data, only a `readFileSync` of a source file: a script (`.ts`, `.js` and their variants), a `.vue` file or a stylesheet outside the test folders. The rule works out the path from the file itself, through its constants, the `join`, `resolve` and `new URL` calls, and what the same file passes to a function that reads, taking all the arguments of a path from one call at a time.

These pass:

- In those folders, a read of any other file, such as JSON, of a source file in a test folder, `node_modules` or `dist`, of a path only the caller knows, or one passed straight to a parser or compiler, such as `postcss.parse(readFileSync(path, "utf8"))`.
- `import type` from `fs`, and every other `fs` function, such as `mkdtempSync`, `writeFileSync`, `fs.readFile` or `node:fs/promises`.

## Fix

Import the module under test and assert what it returns or does. When a test needs file content as input, such as a sample payload or a locale file, move the read into a helper under `fixtures/` or `helpers/` and import that helper from the test. When a helper is flagged, import or render what the source file defines, or compile it with the tool that ships it, and assert the result.

## Example

```ts fragment [src/greeting.ts]
export function greeting(name: string): string {
  return `Hello, ${name}`;
}
```

```ts flagged fragment [test/greeting.test.ts]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

describe("greeting", () => {
  it("says hello to the name it gets", () => {
    const source = readFileSync("src/greeting.ts", "utf8");
    assert.match(source, /Hello/u);
  });
});
```

Moving the read into a helper changes nothing:

```ts flagged fragment [test/helpers/source.ts]
import { readFileSync } from "node:fs";

export const greetingSource = readFileSync("src/greeting.ts", "utf8");
```

```ts fixed fragment [test/greeting.test.ts]
import assert from "node:assert/strict";

import { greeting } from "../src/greeting.js";

describe("greeting", () => {
  it("says hello to the name it gets", () => {
    assert.equal(greeting("Ada"), "Hello, Ada");
  });
});
```
