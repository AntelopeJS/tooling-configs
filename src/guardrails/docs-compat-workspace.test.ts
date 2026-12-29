import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { workspaceDirectories } from "./docs-compat.ts";
import { parseManifest, type Manifest } from "./package.ts";
import { syncRepository } from "./sync.ts";
import { formatCheck, put, read, testRepo } from "./helpers/test-repo.ts";

function manifest(fields: Manifest): string {
  return `${JSON.stringify(fields, null, 2)}\n`;
}

function repo(
  t: Parameters<typeof testRepo>[0],
  spec: string,
  sibling: string,
) {
  const root = testRepo(t, false);
  put(
    root,
    "package.json",
    manifest({
      name: "fixture",
      private: true,
      packageManager: "pnpm@10.33.0",
    }),
  );
  put(root, "pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
  put(
    root,
    "pnpm-lock.yaml",
    "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n",
  );
  put(
    root,
    "packages/a/package.json",
    manifest({
      name: "@antelopejs/a",
      version: "1.0.0",
      dependencies: { [sibling]: spec },
    }),
  );
  put(root, "packages/a/README.md", "# A\n");
  put(
    root,
    "packages/b/package.json",
    manifest({ name: "@antelopejs/b", version: "0.4.1" }),
  );
  return root;
}

for (const [spec, shown] of [
  ["workspace:^", "^0.4.1"],
  ["workspace:~", "~0.4.1"],
  ["workspace:*", "0.4.1"],
  ["workspace:^0.3.0", "^0.3.0"],
] as const)
  test(`the Supported cell shows the range pnpm pack writes for ${spec}`, (t) => {
    const root = repo(t, spec, "@antelopejs/b");
    assert.deepEqual(syncRepository(root).errors, []);
    assert.ok(read(root, "packages/a/README.md").includes(`| \`${shown}\``));
    assert.deepEqual(
      syncRepository(root, { check: true }).paths.filter((path) =>
        path.endsWith("README.md"),
      ),
      [],
    );
  });

test("the Supported cell shows the catalog entry of a catalog: spec, where a plan that passes the spec through shows `catalog:`", (t) => {
  const root = repo(t, "catalog:", "@antelopejs/b");
  put(
    root,
    "pnpm-workspace.yaml",
    'packages:\n  - "packages/*"\ncatalog:\n  "@antelopejs/b": ~0.4.0\n',
  );
  assert.deepEqual(syncRepository(root).errors, []);
  assert.ok(read(root, "packages/a/README.md").includes("| `~0.4.0`"));
  assert.equal(
    parseManifest(read(root, "packages/a/package.json")).dependencies?.[
      "@antelopejs/b"
    ],
    "catalog:",
  );
});

test("a workspace spec naming no workspace package fails instead of publishing workspace:^", (t) => {
  const root = repo(t, "workspace:^", "@antelopejs/ghost");
  assert.match(syncRepository(root).errors.join("\n"), /ghost@workspace:\^/);
});

const KNOWS_STAR = "a matcher that knows only * and ? misses them";

for (const [label, workspace, members, where] of [
  [
    "a brace",
    'packages:\n  - "packages/{a,b}"\n',
    ["packages/a", "packages/b"],
    KNOWS_STAR,
  ],
  [
    "a bracket class",
    'packages:\n  - "packages/[ab]"\n',
    ["packages/a", "packages/b"],
    KNOWS_STAR,
  ],
  [
    "an extglob",
    'packages:\n  - "packages/@(a|b)"\n',
    ["packages/a", "packages/b"],
    KNOWS_STAR,
  ],
  [
    "a YAML alias",
    "x: &x packages/*\npackages:\n  - *x\n",
    ["packages/a", "packages/b", "packages/c"],
    "a reader that keeps only plain scalars drops the alias",
  ],
  [
    "a braced exclusion",
    'packages:\n  - "packages/*"\n  - "!packages/{a,c}"\n',
    ["packages/b"],
    KNOWS_STAR,
  ],
  [
    "a `!dir/**` exclusion",
    'packages:\n  - "packages/*"\n  - "!packages/a/**"\n',
    ["packages/b", "packages/c"],
    "a glob that only excludes what lies below dir keeps dir",
  ],
  [
    "a recursive `**` glob with `./` prefix skipping node_modules and dot directories",
    'packages:\n  - "./packages/**"\n',
    ["packages/a", "packages/b", "packages/c"],
    "a matcher that descends into node_modules or hidden folders lists extra packages",
  ],
] as const)
  test(`the workspace lists the members pnpm installs for ${label}, where ${where}`, (t) => {
    const root = testRepo(t, false);
    put(root, "package.json", manifest({ name: "fixture", private: true }));
    put(root, "pnpm-workspace.yaml", workspace);
    for (const name of ["a", "b", "c"])
      put(root, `packages/${name}/package.json`, manifest({ name }));
    put(
      root,
      "packages/node_modules/ignored/package.json",
      manifest({ name: "ignored" }),
    );
    put(
      root,
      "packages/.hidden/ignored/package.json",
      manifest({ name: "hidden" }),
    );
    assert.deepEqual(workspaceDirectories(root), members);
  });

const PER_PACKAGE_LOCK = (core: string) => `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@antelopejs/core':
        specifier: ^1.17.0
        version: ${core}(typescript@5.9.3)
`;

function perPackageRepo(t: TestContext, setting: "npmrc" | "workspace" | "on") {
  const root = testRepo(t, false);
  put(
    root,
    "package.json",
    manifest({
      name: "fixture-workspace",
      private: true,
      packageManager: "pnpm@10.33.0",
      scripts: { "sync:check": "antelopejs-sync --check" },
    }),
  );
  put(
    root,
    "pnpm-workspace.yaml",
    `packages:\n  - "packages/*"\n${setting === "workspace" ? "sharedWorkspaceLockfile: false\n" : ""}`,
  );
  if (setting === "npmrc")
    put(root, ".npmrc", "# per package\nshared-workspace-lockfile=false\n");
  if (setting === "on") put(root, ".npmrc", "shared-workspace-lockfile=true\n");
  put(
    root,
    "pnpm-lock.yaml",
    "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n",
  );
  for (const [name, core] of [
    ["a", "1.17.2"],
    ["b", "1.18.0"],
  ]) {
    put(
      root,
      `packages/${name}/package.json`,
      manifest({
        name: `@antelopejs/${name}`,
        version: "1.0.0",
        peerDependencies: { "@antelopejs/core": ">=1.17.0 <2" },
      }),
    );
    put(root, `packages/${name}/README.md`, `# ${name}\n`);
    put(root, `packages/${name}/pnpm-lock.yaml`, PER_PACKAGE_LOCK(core));
  }
  return root;
}

function testedWith(root: string, name: string): string {
  return read(root, `packages/${name}/README.md`)
    .split("\n")
    .filter((line) => line.startsWith("| `@antelopejs/core`"))
    .join("");
}

for (const setting of ["npmrc", "workspace"] as const)
  test(`Tested with reads each package's own lockfile when shared-workspace-lockfile is off in ${setting === "npmrc" ? ".npmrc" : "pnpm-workspace.yaml"}`, (t) => {
    const root = perPackageRepo(t, setting);
    assert.deepEqual(syncRepository(root).errors, []);
    assert.match(testedWith(root, "a"), /`1\.17\.2`/);
    assert.match(testedWith(root, "b"), /`1\.18\.0`/);
    assert.deepEqual(
      syncRepository(root, { check: true }).paths.filter((path) =>
        path.endsWith("README.md"),
      ),
      [],
    );
  });

test("Tested with resolves a link in a package's own lockfile from that package's directory", (t) => {
  const root = perPackageRepo(t, "npmrc");
  put(
    root,
    "packages/a/package.json",
    manifest({
      name: "@antelopejs/a",
      version: "1.0.0",
      peerDependencies: { "@antelopejs/core": ">=1.17.0 <2" },
      dependencies: { "@antelopejs/b": "workspace:*" },
    }),
  );
  put(
    root,
    "packages/a/pnpm-lock.yaml",
    `${PER_PACKAGE_LOCK("1.17.2")}      '@antelopejs/b':\n        specifier: workspace:*\n        version: link:../b\n`,
  );
  assert.deepEqual(syncRepository(root).errors, []);
  assert.match(
    read(root, "packages/a/README.md"),
    /`@antelopejs\/b`.*`1\.0\.0`/,
  );
});

test("a package without its own lockfile fails naming that lockfile when the workspace lockfile is not shared", (t) => {
  const root = perPackageRepo(t, "npmrc");
  rmSync(join(root, "packages/b/pnpm-lock.yaml"));
  const { errors } = syncRepository(root, { check: true });
  assert.match(errors.join("\n"), /packages\/b\/pnpm-lock\.yaml.*is missing/);
});

test("an explicit shared-workspace-lockfile=true keeps reading the root lockfile", (t) => {
  const root = perPackageRepo(t, "on");
  assert.deepEqual(syncRepository(root).errors, []);
  assert.match(testedWith(root, "a"), /\| —\s+\|/);
});

test("Tested with reads the project document of a pnpm 11 lockfile, where a parser that keeps the first document reads its config dependencies", (t) => {
  const root = perPackageRepo(t, "npmrc");
  put(
    root,
    "packages/a/pnpm-lock.yaml",
    `---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    configDependencies: {}\n\n---\n${PER_PACKAGE_LOCK("1.17.2")}`,
  );
  assert.deepEqual(syncRepository(root).errors, []);
  assert.match(testedWith(root, "a"), /`1\.17\.2`/);
});

test("sync removes the block once the last @antelopejs dependency is gone, where a plan that skips a package without rows keeps the stale table", (t) => {
  const root = perPackageRepo(t, "npmrc");
  assert.deepEqual(syncRepository(root).errors, []);
  put(
    root,
    "packages/a/package.json",
    manifest({ name: "@antelopejs/a", version: "1.0.0" }),
  );
  assert.deepEqual(syncRepository(root).errors, []);
  assert.equal(read(root, "packages/a/README.md"), "# a\n\n## Compatibility\n");
  assert.equal(formatCheck(root, ["packages/a/README.md"]).status, 0);
  assert.deepEqual(syncRepository(root, { check: true }).paths, []);
});
