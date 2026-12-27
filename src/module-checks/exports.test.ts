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

const manifest = (exports: ExportTarget) =>
  JSON.stringify({
    name: "pack",
    version: "1.0.0",
    files: ["dist", "!dist/.tsbuildinfo"],
    exports,
  });

function check(t: TestContext, exports: ExportTarget, files: string[] = []) {
  const root = testRepo(t);
  put(root, "package.json", manifest(exports));
  put(root, "src/index.ts", "");
  for (const file of [
    ".tsbuildinfo",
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
  put(root, "package.json", manifest(EXPORTS));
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
    "an entry whose file is in a directory the package does not publish",
    { ...EXPORTS, "./extra": "./src/index.ts" },
    [],
    /exports\["\.\/extra"\] names \.\/src\/index\.ts, which the package does not publish/u,
  ],
  [
    "an entry whose file `files` excludes",
    { ...EXPORTS, "./info": "./dist/.tsbuildinfo" },
    [],
    /exports\["\.\/info"\] names \.\/dist\/\.tsbuildinfo, which the package does not publish/u,
  ],
  [
    "a pattern whose one file is gone",
    { ...EXPORTS, "./x/*": "./dist/gone.js" },
    [],
    /exports\["\.\/x\/\*"\] names \.\/dist\/gone\.js, which does not exist/u,
  ],
  [
    "a pattern over a directory the package does not publish",
    { ...EXPORTS, "./src/*": "./src/*.ts" },
    [],
    /exports\["\.\/src\/\*"\] names \.\/src\/\*\.ts, which matches no published file/u,
  ],
  [
    "a pattern target that repeats its * where no file fills each * with the same text",
    { ...EXPORTS, "./c/*": "./dist/c/*/*.js" },
    ["c/x/y.js"],
    /exports\["\.\/c\/\*"\] names \.\/dist\/c\/\*\/\*\.js, which matches no published file/u,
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

test("a directory index that a literal entry or a pattern over indexes exports under another subpath passes, where a check that wants an entry named after the directory fails it", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    manifest({
      ".": "./dist/src/index.js",
      "./server": "./dist/backend/index.js",
      "./*": "./dist/*/index.js",
    }),
  );
  for (const file of ["src/index.js", "backend/index.js", "c/index.js"])
    put(root, `dist/${file}`, "");
  const { status, stderr } = bin(root, "check-exports");
  assert.equal(stderr, "");
  assert.equal(status, 0);
});

test("a pattern target that repeats its * passes when one file fills each * with the same text, where a check that splits on the first * finds no file", (t) => {
  const { status, stderr } = check(
    t,
    { ...EXPORTS, "./c/*": "./dist/c/*/*.js" },
    ["c/x/x.js"],
  );
  assert.equal(stderr, "");
  assert.equal(status, 0);
});
