import assert from "node:assert/strict";
import test from "node:test";

import { bin, linkOxlint, put, read, testRepo } from "./helpers/test-repo.ts";
import { type Manifest, parseManifest } from "./package.ts";

function write(root: string, path: string, manifest: Manifest): void {
  put(root, path, `${JSON.stringify(manifest, null, 2)}\n`);
}

function nodeOf(root: string, path: string): string | undefined {
  return parseManifest(read(root, path)).engines?.node;
}

test("sync writes engines.node >=24 in the root and each published member that declares none, >=20, >=22.12.0 or a union reaching below 24, and --check names each until it does; a sync that reads only the root, compares the end of the range, lowers a higher floor or writes a private member fails", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  write(root, "package.json", {
    name: "workspace",
    private: true,
    type: "module",
    packageManager: "npm@11.0.0",
    workspaces: ["packages/*"],
  });
  const declared = {
    missing: undefined,
    twenty: ">=20",
    "twenty-two": ">=22.12.0",
    union: "^20.19.0 || >=24",
    higher: ">=24.3.0 <27",
    major: "26",
  };
  for (const [name, node] of Object.entries(declared))
    write(root, `packages/${name}/package.json`, {
      name,
      version: "1.0.0",
      ...(node && { engines: { node } }),
    });
  write(root, "packages/private/package.json", {
    name: "private",
    private: true,
    engines: { node: ">=20" },
  });

  const before = bin(root, "sync", ["--check"]);
  assert.equal(before.status, 1);
  assert.deepEqual(
    before.stdout.match(/(?<=^Drift: ).*package\.json(?=;)/gmu)?.sort(),
    [
      "package.json",
      "packages/missing/package.json",
      "packages/twenty-two/package.json",
      "packages/twenty/package.json",
      "packages/union/package.json",
    ],
  );

  const synced = bin(root, "sync");
  assert.equal(synced.status, 0, synced.stderr);
  assert.equal(nodeOf(root, "package.json"), ">=24");
  assert.deepEqual(
    Object.keys(declared).map((name) =>
      nodeOf(root, `packages/${name}/package.json`),
    ),
    [">=24", ">=24", ">=24", ">=24", ">=24.3.0 <27", "26"],
  );
  assert.equal(nodeOf(root, "packages/private/package.json"), ">=20");
  const after = bin(root, "sync", ["--check"]);
  assert.equal(after.status, 0, after.stdout + after.stderr);
});

test("one sync raises engines.node, keeps the other engines and states the raised range in the README; a sync that plans the README from the old manifest needs a second run", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "fixture", type: "module", packageManager: "npm@11.0.0", engines: { node: ">=22.18.0", vscode: "^1.90.0" }, antelopeJs: { docs: { standard: true } } }, null, 2)}\n`,
  );
  put(root, "README.md", "# Fixture\n");
  assert.equal(bin(root, "sync").status, 0);
  assert.deepEqual(parseManifest(read(root, "package.json")).engines, {
    node: ">=24",
    vscode: "^1.90.0",
  });
  assert.match(
    read(root, "README.md"),
    /This package requires Node\.js `>=24`\./,
  );
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("the template profile writes engines.node and leaves the template's own .nvmrc, where a sync that skips the profile leaves the floor out and one that manages .nvmrc overwrites 26", (t) => {
  const root = testRepo(t);
  linkOxlint(root);
  put(root, ".nvmrc", "26\n");
  assert.equal(bin(root, "sync", ["--profile", "template"]).status, 0);
  assert.equal(nodeOf(root, "package.json"), ">=24");
  assert.equal(read(root, ".nvmrc"), "26\n");
});
