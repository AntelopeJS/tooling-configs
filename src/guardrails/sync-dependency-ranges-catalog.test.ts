import assert from "node:assert/strict";
import test from "node:test";

import { checkDependencyRanges } from "./dependency-ranges.ts";
import { moveDependencyRanges } from "./dependency-ranges-sync.ts";
import { commit, put, testRepo } from "./helpers/test-repo.ts";

const INTERFACE = "@antelopejs/interface-dms-marketing";

test("a catalog: spec is judged as its catalog entry and kept, where a check that reads the spec itself rewrites catalog: to a literal range", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "w", private: true, packageManager: "pnpm@10.33.0" })}\n`,
  );
  put(
    root,
    "pnpm-workspace.yaml",
    `packages:\n  - packages/*\ncatalog:\n  "${INTERFACE}": ~0.6.0\n`,
  );
  put(
    root,
    "packages/i/package.json",
    `${JSON.stringify({ name: INTERFACE, version: "0.6.1" })}\n`,
  );
  put(
    root,
    "packages/m/package.json",
    `${JSON.stringify({ name: "@antelopejs/m", version: "1.0.0", dependencies: { [INTERFACE]: "catalog:" } })}\n`,
  );
  commit(root);
  assert.deepEqual(moveDependencyRanges(root, true).paths, []);
  const local = new Map([[INTERFACE, "0.7.0"]]);
  const catalogs = new Map([["default", new Map([[INTERFACE, "~0.6.0"]])]]);
  const manifest = { dependencies: { [INTERFACE]: "catalog:" } };
  assert.deepEqual(checkDependencyRanges(manifest, local, catalogs), [
    {
      field: "dependencies",
      name: INTERFACE,
      spec: "catalog:",
      local: "0.7.0",
      expected: "~0.7.0",
      resolved: "~0.6.0",
    },
  ]);
  assert.equal(checkDependencyRanges(manifest, local)[0]?.resolved, undefined);
});
