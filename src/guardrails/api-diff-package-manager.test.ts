import assert from "node:assert/strict";
import test from "node:test";

import {
  API_BUILD_SCRIPT,
  apiRepo,
  bin,
  commit,
  put,
  read,
} from "./helpers/test-repo.ts";

test("api-diff builds a workspace package with the package manager its workspace root declares", (t) => {
  const root = apiRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "root",
      private: true,
      packageManager: "npm@11.0.0",
    }),
  );
  put(
    root,
    "packages/lib/package.json",
    JSON.stringify({
      name: "lib",
      type: "module",
      scripts: { build: `node manager.cjs && ${API_BUILD_SCRIPT}` },
      types: "./dist/index.d.ts",
      exports: { ".": "./dist/index.js" },
    }),
  );
  put(
    root,
    "packages/lib/manager.cjs",
    'const runner = require("node:path").basename(process.env.npm_execpath ?? "");\nif (runner !== "npm-cli.js") { console.error(`built by ${runner}`); process.exit(1); }\n',
  );
  put(root, "packages/lib/tsconfig.json", read(root, "tsconfig.json"));
  put(root, "packages/lib/src/index.ts", "export const answer = 42;\n");
  commit(root);
  const result = bin(root, "api-diff", ["HEAD"]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Runtime API: 1 packages, 1 entries unchanged/);
});
