import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { generateDtsBundle } from "dts-bundle-generator";

import {
  bundleDeclarations,
  generatorEntry,
  WORKER_NODE_ARGS,
  workerCount,
} from "./declaration-bundle.ts";

const GIB = 1024 ** 3;

test("workerCount needs enough entries per worker and stays inside the cpus, the cap and the free memory", () => {
  assert.deepEqual(
    [
      workerCount(15, 32, 64 * GIB),
      workerCount(100, 32, 64 * GIB),
      workerCount(1000, 32, 64 * GIB),
      workerCount(1000, 3, 64 * GIB),
      workerCount(1000, 32, 4 * GIB),
      workerCount(1000, 32, GIB),
    ],
    [1, 6, 8, 3, 2, 1],
  );
});

test("a worker started with the worker options cannot grow its heap past the per-worker memory workerCount budgets for", () => {
  const run = spawnSync(
    process.execPath,
    [
      ...WORKER_NODE_ARGS,
      "-e",
      "process.stdout.write(String(require('node:v8').getHeapStatistics().heap_size_limit))",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.ok(Number(run.stdout) <= 1.5 * GIB, run.stdout);
});

test("bundleDeclarations returns each entry's bundle at its own index whether one process or several produce them", (t) => {
  const root = mkdtempSync(join(tmpdir(), "antelope-bundle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const names = ["alpha", "beta", "gamma", "delta", "epsilon"];
  for (const name of names)
    writeFileSync(
      join(root, `${name}.d.ts`),
      `export interface ${name[0].toUpperCase()}${name.slice(1)} { ${name}: string }\n`,
    );
  const config = join(root, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: { types: [] },
      files: names.map((name) => `${name}.d.ts`),
    }),
  );
  const entries = names.map((name) => ({
    filePath: join(root, `${name}.d.ts`),
    output: { exportReferencedTypes: false, noBanner: true },
    libraries: { inlinedLibraries: [] },
  }));
  const options = { preferredConfigPath: config };
  const sequential = bundleDeclarations(join(root, "one"), entries, options, 1);
  const parallel = bundleDeclarations(join(root, "many"), entries, options, 3);
  assert.equal(sequential.length, names.length);
  assert.match(sequential[3], /interface Delta/);
  assert.deepEqual(parallel, sequential);
});

test("bundleDeclarations keeps a declaration used only through a cycle, which a negative answer remembered before its search ends would drop", (t) => {
  const root = mkdtempSync(join(tmpdir(), "antelope-bundle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const entry = join(root, "entry.d.ts");
  writeFileSync(
    entry,
    [
      "interface Leaf { leaf: string }",
      "interface Back { cycle: Cycle }",
      "interface Cycle { back: Back; leaf: Leaf }",
      "export interface Root { cycle: Cycle }",
      "export {};",
      "",
    ].join("\n"),
  );
  const config = join(root, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: { types: [] },
      files: ["entry.d.ts"],
    }),
  );
  const entries = [
    {
      filePath: entry,
      output: { exportReferencedTypes: false, noBanner: true },
      libraries: { inlinedLibraries: [] },
    },
  ];
  const options = { preferredConfigPath: config };
  const [bundle] = bundleDeclarations(join(root, "copy"), entries, options, 1);
  assert.match(bundle, /interface Back/);
  assert.deepEqual([bundle], generateDtsBundle(entries, options));
});

test("a .d.mts entry with a default function or class, overloads or a namespace bundles, where an ambient copy that leaves them as they are fails to compile", (t) => {
  const cases = {
    function: "export default function f(a: string): void;\n",
    anonymous: "export default function (a: string): void;\n",
    class: "export default class Foo {\n    run(): void;\n}\n",
    abstract:
      "export default abstract class Foo {\n    abstract run(): void;\n}\n",
    overloads:
      "export default function f(a: string): void;\nexport default function f(a: number): void;\n",
    namespace:
      "export function f(): void;\nexport namespace f {\n    let x: number;\n}\n",
  };
  for (const [name, text] of Object.entries(cases)) {
    const root = mkdtempSync(join(tmpdir(), "antelope-bundle-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(join(root, "index.d.mts"), text);
    writeFileSync(join(root, "package.json"), '{"type":"module"}');
    const config = join(root, "tsconfig.json");
    writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: { module: "NodeNext", strict: true, types: [] },
      }),
    );
    const entry = generatorEntry(join(root, "index.d.mts"));
    const [bundle] = bundleDeclarations(
      join(root, "copy"),
      [
        {
          filePath: entry,
          output: { exportReferencedTypes: false, noBanner: true },
        },
      ],
      { preferredConfigPath: config },
      1,
    );
    assert.match(bundle, /export default|export \{|namespace f/u, name);
  }
});

test("a .d.mts entry that ends in a comment without a newline keeps its default export, where an export appended to the last line lands in the comment", (t) => {
  const root = mkdtempSync(join(tmpdir(), "antelope-bundle-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, "index.d.mts"),
    "export default function f(a: string): void;\n//# sourceMappingURL=index.d.mts.map",
  );
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const config = join(root, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({ compilerOptions: { module: "NodeNext", types: [] } }),
  );
  const [bundle] = bundleDeclarations(
    join(root, "copy"),
    [
      {
        filePath: generatorEntry(join(root, "index.d.mts")),
        output: { exportReferencedTypes: false, noBanner: true },
      },
    ],
    { preferredConfigPath: config },
    1,
  );
  assert.match(bundle, /function f\(a: string\): void/u);
});
