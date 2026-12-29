import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { DIRECTORY_LINK } from "./revisions.ts";
import {
  API_BUILD_SCRIPT,
  apiRepo,
  bin,
  commit,
  put,
} from "./helpers/test-repo.ts";

test("api-diff still compares a wildcard entry reached through a directory link inside the package, past a link to itself", (t) => {
  const root = apiRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "public-api",
      type: "module",
      scripts: { build: API_BUILD_SCRIPT },
      exports: {
        ".": "./dist/index.js",
        "./compat/*": "./compat/*/index.js",
      },
    }),
  );
  put(root, "src/index.ts", "export const value = 1;\n");
  put(root, "legacy/index.js", "export const a = 1;\nexport const b = 2;\n");
  put(root, "compat/v1/index.js", "export const v1 = 1;\n");
  symlinkSync("../legacy", join(root, "compat/v2"), DIRECTORY_LINK);
  symlinkSync("loop", join(root, "compat/loop"));
  symlinkSync(".", join(root, "compat/back"), "dir");
  commit(root);
  put(root, "legacy/index.js", "export const a = 1;\n");
  commit(root);
  const result = bin(root, "api-diff", ["HEAD~1"]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /Runtime API: differences/);
  assert.match(result.stdout, /compat%2Fv2/);
});
