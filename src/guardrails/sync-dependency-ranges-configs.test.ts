import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import type { TestContext } from "node:test";
import test from "node:test";

import { parseManifest } from "./package.ts";
import { recordingPnpm } from "./helpers/shell.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";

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
