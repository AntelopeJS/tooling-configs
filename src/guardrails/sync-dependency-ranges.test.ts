import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";
import test from "node:test";

import { checkRepositoryRanges } from "./dependency-ranges-sync.ts";
import { parseManifest } from "./package.ts";
import { writeTool } from "./helpers/shell.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";
import { stubRegistry, useRegistry } from "./helpers/registry.ts";

const INTERFACE = "@antelopejs/interface-dms-marketing";
const MODULE_MANIFEST = "packages/dms-marketing/package.json";

/** The newest release of the interface the workspace takes from the registry, which its range admits. */
const PUBLISHED = { "@antelopejs/interface-dms": "0.12.3" };

/** A pnpm on PATH that records each call's real directory and arguments, then succeeds or fails as `exitCode` says. */
function recordingPnpm(t: TestContext, exitCode = 0) {
  const directory = mkdtempSync(join(tmpdir(), "antelope-pnpm-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = join(directory, "calls.log");
  writeTool(
    directory,
    "pnpm",
    `const fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(log)}, [fs.realpathSync.native(process.cwd()), ...process.argv.slice(2)].join(" ") + "\\n");\nprocess.exit(${exitCode});`,
  );
  return {
    env: { PATH: `${directory}${delimiter}${process.env.PATH ?? ""}` },
    calls: (): string[] =>
      existsSync(log) ? read(directory, "calls.log").trim().split("\n") : [],
  };
}

/** A pnpm workspace whose module implements the interface beside it, released at `interfaceVersion`. */
function workspace(
  t: TestContext,
  interfaceVersion: string,
  packageManager = "pnpm@10.33.0",
): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "dms-marketing-workspace", private: true, type: "module", packageManager }, null, 2)}\n`,
  );
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  put(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  put(
    root,
    "packages/interface-dms-marketing/package.json",
    `${JSON.stringify({ name: INTERFACE, version: interfaceVersion }, null, 2)}\n`,
  );
  put(
    root,
    MODULE_MANIFEST,
    `${JSON.stringify(
      {
        name: "@antelopejs/dms-marketing",
        version: "0.9.2",
        dependencies: {
          "@antelopejs/interface-dms": "~0.12.0",
          [INTERFACE]: "~0.6.0",
        },
        antelopeJs: { implements: [INTERFACE] },
      },
      null,
      2,
    )}\n`,
  );
  commit(root);
  return root;
}

function moduleRange(root: string): string | undefined {
  return parseManifest(read(root, MODULE_MANIFEST)).dependencies?.[INTERFACE];
}

test("sync moves a module's range to the next minor of the interface released beside it and relocks with pnpm, where a sync that leaves the range fails the dependency:ranges check on the release commit and one that skips the relock fails CI's frozen install", async (t) => {
  const root = workspace(t, "0.7.0");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(moduleRange(root), "~0.7.0");
  assert.equal(
    parseManifest(read(root, MODULE_MANIFEST)).dependencies?.[
      "@antelopejs/interface-dms"
    ],
    "~0.12.0",
  );
  assert.match(
    result.stdout,
    /Updated: packages\/dms-marketing\/package\.json/,
  );
  assert.deepEqual(pnpm.calls(), [
    `${realpathSync.native(root)} install --lockfile-only`,
  ]);
  useRegistry(t, await stubRegistry(t, PUBLISHED));
  assert.equal(await checkRepositoryRanges(root), "");
});

test("sync moves a sibling's devDependency range on the released package too, where a sync that moves only the implementer's range leaves the sibling failing the dependency:ranges check on the release commit", async (t) => {
  const root = workspace(t, "0.7.0");
  put(
    root,
    "packages/playground/package.json",
    `${JSON.stringify({ name: "playground", private: true, devDependencies: { [INTERFACE]: "^0.6.0" } }, null, 2)}\n`,
  );
  commit(root);
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(
    parseManifest(read(root, "packages/playground/package.json"))
      .devDependencies?.[INTERFACE],
    "~0.7.0",
  );
  useRegistry(t, await stubRegistry(t, PUBLISHED));
  assert.equal(await checkRepositoryRanges(root), "");
});

test("sync writes the module's docs-compat table from the moved range, where a sync that plans the README before moving the range leaves sync --check failing on the release commit", (t) => {
  const root = workspace(t, "0.7.0");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(
    read(root, "packages/dms-marketing/README.md"),
    /`@antelopejs\/interface-dms-marketing` \| `~0\.7\.0`/,
  );
  const check = bin(root, "sync", ["--check"], pnpm.env);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync keeps a workspace:^ on a 0.x sibling and documents its caret beside a workspace:~ it leaves as it was, where a sync that forces workspace:~ widens ^0.0.4 to ~0.0.4 and lets an install resolve a later 0.0.x patch", (t) => {
  const root = workspace(t, "0.6.1");
  put(
    root,
    "packages/dms-design/package.json",
    `${JSON.stringify({ name: "@antelopejs/dms-design", version: "0.0.4" }, null, 2)}\n`,
  );
  const dependencies = {
    "@antelopejs/dms-design": "workspace:^",
    [INTERFACE]: "workspace:~",
  };
  put(
    root,
    MODULE_MANIFEST,
    `${JSON.stringify({ name: "@antelopejs/dms-marketing", version: "0.9.2", dependencies }, null, 2)}\n`,
  );
  commit(root);
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(
    parseManifest(read(root, MODULE_MANIFEST)).dependencies,
    dependencies,
  );
  assert.deepEqual(pnpm.calls(), []);
  const readme = read(root, "packages/dms-marketing/README.md");
  assert.match(readme, /`@antelopejs\/dms-design` +\| `\^0\.0\.4`/);
  assert.match(readme, /`@antelopejs\/interface-dms-marketing` +\| `~0\.6\.1`/);
  const check = bin(root, "sync", ["--check"], pnpm.env);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync leaves a module's range and lockfile alone after a patch release of its interface, where a sync that moves the floor to every release or relocks on each run rewrites files the release did not change", (t) => {
  const root = workspace(t, "0.6.2");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(moduleRange(root), "~0.6.0");
  assert.deepEqual(pnpm.calls(), []);
});

test("sync --check reports the stale range as drift without writing or installing, where a check that rewrites files or runs pnpm changes the tree it only inspects", (t) => {
  const root = workspace(t, "0.7.0");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", ["--check"], pnpm.env);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /Drift: packages\/dms-marketing\/package\.json/);
  assert.equal(moduleRange(root), "~0.6.0");
  assert.deepEqual(pnpm.calls(), []);
});

test("sync fails, names the manifest and leaves its range unmoved when the relock fails, where a sync that keeps the moved range passes on its next run with a lockfile CI's frozen install refuses", (t) => {
  const root = workspace(t, "0.7.0");
  const failing = recordingPnpm(t, 1);
  const result = bin(root, "sync", [], failing.env);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stderr,
    /Left the dependency ranges in packages\/dms-marketing\/package\.json unmoved: the lockfile could not follow them\. pnpm install --lockfile-only failed \(exit 1\)/,
  );
  assert.equal(moduleRange(root), "~0.6.0");
  const pnpm = recordingPnpm(t);
  const retry = bin(root, "sync", [], pnpm.env);
  assert.equal(retry.status, 0, retry.stderr + retry.stdout);
  assert.deepEqual(pnpm.calls(), [
    `${realpathSync.native(root)} install --lockfile-only`,
  ]);
});

test("sync leaves a range it does not own or need to move: an open range on a package published from another repository and a capped range that admits the local version, where a sync that drops either filter rewrites them and relocks from npm", (t) => {
  const root = workspace(t, "0.6.2");
  const outsider = {
    name: "@antelopejs/dms-marketing-extra",
    version: "0.1.0",
    dependencies: {
      "@antelopejs/interface-database": ">=0.3.0 <1.0.0",
      [INTERFACE]: "~0.6.0",
    },
    antelopeJs: { implements: ["@antelopejs/interface-database"] },
  };
  const text = `${JSON.stringify(outsider, null, 2)}\n`;
  put(root, "packages/extra/package.json", text);
  commit(root);
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(read(root, "packages/extra/package.json"), text);
  assert.deepEqual(pnpm.calls(), []);
});

test("sync refuses to move a range in a repository it cannot relock with pnpm and leaves the manifest as it was, where a sync that writes it leaves an npm lockfile its install refuses", (t) => {
  const root = workspace(t, "0.7.0", "npm@11.0.0");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /npm is not pnpm, so sync cannot relock them/);
  assert.equal(moduleRange(root), "~0.6.0");
  assert.deepEqual(pnpm.calls(), []);
});

/** A workspace whose module also depends on `@antelopejs/interface-database`, which no package here holds, on `range`. */
function withOutsideRange(t: TestContext, range: string): string {
  const root = workspace(t, "0.6.2");
  const manifest = parseManifest(read(root, MODULE_MANIFEST));
  put(
    root,
    MODULE_MANIFEST,
    `${JSON.stringify(
      {
        ...manifest,
        dependencies: {
          ...manifest.dependencies,
          "@antelopejs/interface-database": range,
        },
      },
      null,
      2,
    )}\n`,
  );
  commit(root);
  return root;
}

function outsideRange(root: string): string | undefined {
  return parseManifest(read(root, MODULE_MANIFEST)).dependencies?.[
    "@antelopejs/interface-database"
  ];
}

test("sync rewrites a compound or caret range on a package no workspace member holds to its tilde and relocks, where a sync that moves only the ranges on a local package leaves them for a Renovate that can only widen them", (t) => {
  const root = withOutsideRange(t, ">=0.4.0 <0.5.0");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(outsideRange(root), "~0.4.0");
  assert.match(
    result.stdout,
    /packages\/dms-marketing\/package\.json: rewrote dependencies\["@antelopejs\/interface-database"\] from ">=0\.4\.0 <0\.5\.0" to "~0\.4\.0", the same releases in the form Renovate bumps\./,
  );
  assert.deepEqual(pnpm.calls(), [
    `${realpathSync.native(root)} install --lockfile-only`,
  ]);
  assert.equal(moduleRange(root), "~0.6.0");
});

test("sync leaves a range on a package no workspace member holds that admits more than its tilde, where a sync that rewrites every violation silently narrows a range that crosses the next minor", (t) => {
  for (const range of [">=0.4.0 <1.0.0", "^0.4.0 || ^0.5.0"]) {
    const root = withOutsideRange(t, range);
    const pnpm = recordingPnpm(t);
    const result = bin(root, "sync", [], pnpm.env);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(outsideRange(root), range);
    assert.deepEqual(pnpm.calls(), []);
  }
});

test("sync leaves a sibling's compound range that spans more than its minor and still reports it, where a sync that moves it to the tilde of the local version narrows >=0.3.0 <0.5.0 to ~0.3.5", async (t) => {
  const root = workspace(t, "0.3.5");
  put(
    root,
    "packages/playground/package.json",
    `${JSON.stringify({ name: "playground", private: true, devDependencies: { [INTERFACE]: ">=0.3.0 <0.5.0" } }, null, 2)}\n`,
  );
  put(
    root,
    MODULE_MANIFEST,
    `${JSON.stringify({ name: "@antelopejs/dms-marketing", version: "0.9.2", dependencies: { [INTERFACE]: "~0.3.0" }, antelopeJs: { implements: [INTERFACE] } }, null, 2)}\n`,
  );
  commit(root);
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(
    parseManifest(read(root, "packages/playground/package.json"))
      .devDependencies?.[INTERFACE],
    ">=0.3.0 <0.5.0",
  );
  assert.deepEqual(pnpm.calls(), []);
  useRegistry(t, await stubRegistry(t, PUBLISHED));
  assert.match(
    await checkRepositoryRanges(root),
    />=0\.3\.0 <0\.5\.0/,
    result.stderr + result.stdout,
  );
});

test("sync rewrites a sibling's compound range on its own minor to the tilde of its floor, where a sync that leaves it keeps the form Renovate can only widen", (t) => {
  const root = workspace(t, "0.5.2");
  put(
    root,
    "packages/playground/package.json",
    `${JSON.stringify({ name: "playground", private: true, devDependencies: { [INTERFACE]: ">=0.5.0 <0.6.0" } }, null, 2)}\n`,
  );
  put(
    root,
    MODULE_MANIFEST,
    `${JSON.stringify({ name: "@antelopejs/dms-marketing", version: "0.9.2", dependencies: { [INTERFACE]: "~0.5.0" }, antelopeJs: { implements: [INTERFACE] } }, null, 2)}\n`,
  );
  commit(root);
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(
    parseManifest(read(root, "packages/playground/package.json"))
      .devDependencies?.[INTERFACE],
    "~0.5.0",
  );
});

const DMS = "@antelopejs/dms";

/** A module whose playground loads the DMS release its dev dependency names, as dms-lang's `check-dms-versions` holds it to. */
function moduleWithPlayground(
  t: TestContext,
  range: string,
  sources: string,
): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "dms-lang", version: "0.1.0", packageManager: "pnpm@10.33.0", devDependencies: { [DMS]: range } }, null, 2)}\n`,
  );
  put(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  put(
    root,
    "playground/antelope.config.ts",
    `export default defineConfig({\n  modules: {\n${sources}  },\n});\n`,
  );
  commit(root);
  return root;
}

const source = (name: string, version: string): string =>
  `    x: { source: { type: "package", package: "${name}", version: "${version}" } },\n`;

interface DmsVersions {
  loaded?: string;
  required?: string;
}

/** What `check-dms-versions` compares: the `dms` source version of the playground and the module's dev dependency. */
function dmsVersions(root: string): DmsVersions {
  return {
    loaded: /package: "@antelopejs\/dms", version: "(?<range>[^"]+)"/.exec(
      read(root, "playground/antelope.config.ts"),
    )?.groups?.range,
    required: parseManifest(read(root, "package.json")).devDependencies?.[DMS],
  };
}

test("sync moves the dms source version of a playground config with the dev dependency it followed, where a sync that rewrites only the manifest leaves check-dms-versions failing until a hand edit", (t) => {
  const root = moduleWithPlayground(
    t,
    ">=0.25.7 <0.26.0",
    source(DMS, ">=0.25.7 <0.26.0"),
  );
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.deepEqual(dmsVersions(root), {
    loaded: "~0.25.7",
    required: "~0.25.7",
  });
  assert.match(result.stdout, /Updated: playground\/antelope\.config\.ts/);
  assert.deepEqual(pnpm.calls(), [
    `${realpathSync.native(root)} install --lockfile-only`,
  ]);
});

test("sync leaves a config source on an exact release or another package, where a sync that sets every source to the moved range unpins a deliberate release", (t) => {
  const sources =
    source("@antelopejs/dms-frontend", ">=0.25.7 <0.26.0") +
    source(DMS, "0.25.8");
  const root = moduleWithPlayground(t, ">=0.25.7 <0.26.0", sources);
  const result = bin(root, "sync", [], recordingPnpm(t).env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(
    read(root, "playground/antelope.config.ts"),
    `export default defineConfig({\n  modules: {\n${sources}  },\n});\n`,
  );
});

test("sync --check reports the config that must follow without writing it, and a failed relock leaves it as it was, where a sync that writes the config first leaves it moved beside a manifest that was not", (t) => {
  const sources = source(DMS, ">=0.25.7 <0.26.0");
  const root = moduleWithPlayground(t, ">=0.25.7 <0.26.0", sources);
  const checked = bin(root, "sync", ["--check"], recordingPnpm(t).env);
  assert.equal(checked.status, 1);
  assert.match(checked.stdout, /playground\/antelope\.config\.ts/);
  const failed = bin(root, "sync", [], recordingPnpm(t, 1).env);
  assert.equal(failed.status, 1);
  assert.deepEqual(dmsVersions(root), {
    loaded: ">=0.25.7 <0.26.0",
    required: ">=0.25.7 <0.26.0",
  });
});

const CATALOG_INTERFACE = "@antelopejs/interface-database-catalog";

/** A workspace whose module declares `range` on the catalog interface while its lockfile resolves it to 0.1.2. */
function withLockedCatalog(t: TestContext, range: string): string {
  const root = withOutsideRange(t, "~0.4.0");
  const manifest = parseManifest(read(root, MODULE_MANIFEST));
  put(
    root,
    MODULE_MANIFEST,
    `${JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, [CATALOG_INTERFACE]: range } }, null, 2)}\n`,
  );
  put(
    root,
    "pnpm-lock.yaml",
    `lockfileVersion: '9.0'\nimporters:\n  packages/dms-marketing:\n    dependencies:\n      '${CATALOG_INTERFACE}':\n        specifier: ${range}\n        version: 0.1.2\n`,
  );
  commit(root);
  return root;
}

function catalogRange(root: string): string | undefined {
  return parseManifest(read(root, MODULE_MANIFEST)).dependencies?.[
    CATALOG_INTERFACE
  ];
}

test("sync keeps the declared floor of a compound range whose lockfile holds a newer patch, where a sync that rewrites to the locked patch turns >=0.1.1 <0.2.0 into ~0.1.2 and raises the floor", (t) => {
  const root = withLockedCatalog(t, ">=0.1.1 <0.2.0");
  const result = bin(root, "sync", [], recordingPnpm(t).env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(catalogRange(root), "~0.1.1");
});

test("sync leaves an existing tilde below the locked patch untouched, where a sync that moves every floor to the lockfile turns ~0.1.1 into ~0.1.2", (t) => {
  const root = withLockedCatalog(t, "~0.1.1");
  const pnpm = recordingPnpm(t);
  const result = bin(root, "sync", [], pnpm.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(catalogRange(root), "~0.1.1");
  assert.deepEqual(pnpm.calls(), []);
});

test("sync keeps the declared floor of a compound range on a sibling released at a newer patch, where a sync that moves the floor to the local version turns >=0.1.1 <0.2.0 into ~0.1.2", (t) => {
  const root = workspace(t, "0.1.2");
  put(
    root,
    "packages/playground/package.json",
    `${JSON.stringify({ name: "playground", private: true, devDependencies: { [INTERFACE]: ">=0.1.1 <0.2.0" } }, null, 2)}\n`,
  );
  commit(root);
  const result = bin(root, "sync", [], recordingPnpm(t).env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(
    parseManifest(read(root, "packages/playground/package.json"))
      .devDependencies?.[INTERFACE],
    "~0.1.1",
  );
});
