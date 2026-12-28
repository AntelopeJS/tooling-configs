import assert from "node:assert/strict";
import test from "node:test";

import { report } from "./helpers/test-repo.ts";
import { checks, typedRepo } from "./helpers/typed-repo.ts";

test("checks reports an error in a file a wildcard export reaches and none in a shipped file no export reaches, caught by an implementation that checks every shipped declaration or skips wildcard subpaths", (t) => {
  const broken =
    'import type { Missing } from "not-a-dependency";\nexport declare const value: Missing;\n';
  const root = typedRepo(
    t,
    {
      exports: {
        ".": { types: "./index.d.ts", default: "./index.js" },
        "./parts/*": { types: "./parts/*.d.ts", default: "./parts/*.js" },
      },
    },
    {
      "index.d.ts": "export declare const count: number;\n",
      "index.js": "export const count = 1;\n",
      "parts/broken.d.ts": broken,
      "parts/broken.js": "export const value = 1;\n",
      "layer/unexported.d.ts": broken,
    },
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout,
    /@fixture\/typed\/parts\/broken\.d\.ts\(1,\d+\): error TS2307/,
  );
  assert.doesNotMatch(result.stdout, /unexported/);
});

test("an exports types target the tarball does not ship fails checks, caught by an implementation that only checks the declaration files the tarball holds", (t) => {
  const root = typedRepo(
    t,
    {
      exports: {
        ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      },
    },
    {
      "dist/index.js": "export const count = 1;\n",
      "dist/main.d.ts": "export declare const count: number;\n",
    },
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout,
    /consumer\.mts\(1,\d+\): error TS7016: Could not find a declaration file for module '@fixture\/typed'/,
  );
});

test("checks reports a broken declaration only require reaches and none for a subpath a null pattern hides, a stylesheet or a script without declarations, caught by an implementation that resolves one ESM condition set, expands a pattern past a more specific key or reads only the first star of a target", (t) => {
  const root = typedRepo(
    t,
    {
      exports: {
        ".": {
          import: { types: "./index.d.mts", default: "./index.mjs" },
          require: { types: "./index.d.cts", default: "./index.cjs" },
        },
        "./*": { types: "./dist/*.d.ts", default: "./dist/*.js" },
        "./parts/*": {
          types: "./parts/*/*.d.ts",
          default: "./parts/*/*.js",
        },
        "./internal/*": null,
        "./register": "./register.js",
        "./style.css": "./style.css",
      },
    },
    {
      "index.d.mts": "export declare const count: number;\n",
      "index.d.cts": "export declare const count: Missing;\n",
      "dist/part.d.ts": "export declare const part: number;\n",
      "dist/internal/secret.d.ts": "export declare const secret: number;\n",
      "parts/button/button.d.ts": "export declare const button: Absent;\n",
      "parts/button/other.d.ts": "export declare const other: Unreached;\n",
      "register.js": "globalThis.registered = true;\n",
      "style.css": "body {}\n",
    },
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout,
    /@fixture\/typed\/index\.d\.cts\(1,\d+\): error TS2304: Cannot find name 'Missing'/,
  );
  assert.match(result.stdout, /Cannot find name 'Absent'/);
  assert.doesNotMatch(
    result.stdout,
    /internal|register|style|part\.d|Unreached/,
  );
});

test("a package that only CommonJS can require passes checks, caught by an implementation that only imports it as an ES module", (t) => {
  const root = typedRepo(
    t,
    {
      exports: {
        ".": { require: { types: "./index.d.cts", default: "./index.cjs" } },
      },
    },
    { "index.d.cts": "export declare const count: number;\n" },
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
});

test("a broken declaration behind a types condition listed after import and require fails checks, caught by an implementation that stops at the first matching condition", (t) => {
  const root = typedRepo(
    t,
    {
      exports: {
        ".": {
          import: "./esm/index.js",
          require: "./cjs/index.cjs",
          types: "./types/index.d.ts",
        },
      },
    },
    {
      "esm/index.js": "export const count = 1;\n",
      "cjs/index.cjs": "exports.count = 1;\n",
      "types/index.d.ts": "export declare const count: Missing;\n",
    },
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout,
    /@fixture\/typed\/types\/index\.d\.ts\(1,\d+\): error TS2304: Cannot find name 'Missing'/,
  );
});

test("a suffix-less pattern beside a longer null pattern passes checks, caught by an implementation that imports declaration files by name or breaks a pattern tie by key order", (t) => {
  const root = typedRepo(
    t,
    { exports: { "./*": "./dist/*", "./*.d.ts": null } },
    {
      "dist/part.js": "export const part = 1;\n",
      "dist/part.d.ts": "export declare const part: number;\n",
    },
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
});
