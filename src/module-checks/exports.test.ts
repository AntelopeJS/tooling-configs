import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { bin, put, testRepo } from "../guardrails/helpers/test-repo.ts";
import type { ExportTarget } from "../guardrails/package.ts";

const EXPORTS = {
  ".": "./dist/index.js",
  "./a": { types: "./dist/a/index.d.ts", default: "./dist/a/index.js" },
  "./*": "./dist/*.js",
  "./internal": null,
};

function check(t: TestContext, exports: ExportTarget, files: string[] = []) {
  const root = testRepo(t);
  put(root, "package.json", JSON.stringify({ name: "pack", exports }));
  for (const file of [
    "index.js",
    "a/index.js",
    "a/index.d.ts",
    "b.js",
    "internal/index.js",
    ...files,
  ])
    put(root, `dist/${file}`, "");
  return bin(root, "check-exports");
}

test("a map that reaches or hides every built module passes", (t) => {
  const { status, stderr } = check(t, EXPORTS);
  assert.equal(stderr, "");
  assert.equal(status, 0);
});

test("a package that is not built fails", (t) => {
  const root = testRepo(t);
  put(root, "package.json", JSON.stringify({ name: "pack", exports: EXPORTS }));
  const { status, stderr } = bin(root, "check-exports");
  assert.equal(status, 1);
  assert.match(stderr, /build the package/u);
});

const { "./a": a, "./*": pattern, ...rest } = EXPORTS;

for (const [name, exports, files, failure] of [
  [
    "a directory index that only a pattern could reach",
    { ...rest, "./*": pattern },
    [],
    /no "\.\/a" entry/u,
  ],
  [
    "an entry whose module is gone",
    { ...EXPORTS, "./c": "./dist/c/index.js" },
    [],
    /exports\["\.\/c"\] names \.\/dist\/c\/index\.js/u,
  ],
  [
    "an entry whose types are gone",
    { ...EXPORTS, "./a": { ...a, types: "./dist/gone.d.ts" } },
    [],
    /exports\["\.\/a"\] names \.\/dist\/gone\.d\.ts/u,
  ],
  [
    "an entry with types and no module",
    { ...EXPORTS, "./a": { types: a.types } },
    [],
    /exports\["\.\/a"\] does not resolve/u,
  ],
  [
    "a module no entry reaches",
    { ...rest, "./a": a, "./b": "./dist/b.js" },
    ["orphan.js"],
    /no exports entry reaches \.\/dist\/orphan\.js/u,
  ],
] as const)
  test(`${name} fails`, (t) => {
    const { status, stderr } = check(t, exports, [...files]);
    assert.equal(status, 1);
    assert.match(stderr, failure);
  });
