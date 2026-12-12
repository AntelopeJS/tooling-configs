import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

import { parseManifest } from "./package.ts";
import { writeTool } from "./helpers/shell.ts";
import { binAsync, commit, put, read, testRepo } from "./helpers/test-repo.ts";
import { stubRegistry } from "./helpers/registry.ts";

test("sync rewrites a preview pin whose stable release is published to its tilde and relocks, and leaves a pin on an unpublished release, where a sync that skips the pin keeps the template on a preview after the release", async (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "template", private: true, type: "module", packageManager: "pnpm@10.33.0" }, null, 2)}\n`,
  );
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  put(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  put(
    root,
    "packages/playground/package.json",
    `${JSON.stringify({ name: "playground", private: true, devDependencies: { "@antelopejs/released": "0.5.2-next.926.gdaa3203", "@antelopejs/unreleased": "0.8.0-next.12.gabcdef0" } }, null, 2)}\n`,
  );
  commit(root);
  const registry = await stubRegistry(
    t,
    { "@antelopejs/released": "0.5.3", "@antelopejs/unreleased": "0.7.9" },
    {},
    [],
    { "@antelopejs/released": ["0.5.2"] },
  );
  const directory = mkdtempSync(join(tmpdir(), "antelope-pnpm-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = join(directory, "calls.log");
  writeTool(
    directory,
    "pnpm",
    `require("node:fs").appendFileSync(${JSON.stringify(log)}, [require("node:fs").realpathSync.native(process.cwd()), ...process.argv.slice(2)].join(" ") + "\\n");`,
  );
  const pnpm = {
    env: { PATH: `${directory}${delimiter}${process.env.PATH ?? ""}` },
    calls: (): string[] =>
      existsSync(log) ? read(directory, "calls.log").trim().split("\n") : [],
  };
  const result = await binAsync(root, "sync", [], {
    ...pnpm.env,
    npm_config_registry: registry,
  });
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(
    parseManifest(read(root, "packages/playground/package.json"))
      .devDependencies,
    {
      "@antelopejs/released": "~0.5.2",
      "@antelopejs/unreleased": "0.8.0-next.12.gabcdef0",
    },
  );
  assert.deepEqual(pnpm.calls(), [
    `${realpathSync.native(root)} install --lockfile-only`,
  ]);
});
