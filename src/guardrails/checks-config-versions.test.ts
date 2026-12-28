import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import {
  bin,
  commit,
  put,
  report,
  SKIP_SCRIPTS,
  testRepo,
} from "./helpers/test-repo.ts";

const DMS = "@antelopejs/dms";

/** A repository that tracks `files`. */
function repository(
  t: TestContext,
  files: Readonly<Record<string, string>>,
): string {
  const root = testRepo(t);
  for (const [path, content] of Object.entries(files)) put(root, path, content);
  commit(root);
  return root;
}

/** A package.json whose devDependencies are `ranges`. */
const manifest = (ranges: Readonly<Record<string, string>>) =>
  JSON.stringify({ devDependencies: ranges });

/** A project configuration that loads each `[package, version]` of `sources`. */
function config(...sources: (readonly [string, string])[]): string {
  return `export default defineConfig({ modules: { ${sources
    .map(
      ([name, version], index) =>
        `m${index}: { source: { type: "package", package: "${name}", version: "${version}" } }`,
    )
    .join(", ")} } });\n`;
}

const failure = (root: string) => {
  const result = bin(root, "checks", [], {
    ANTELOPEJS_CHECKS_SKIP: `${SKIP_SCRIPTS.ANTELOPEJS_CHECKS_SKIP},pnpm:release-age`,
  });
  return result.status === 0 ? "" : report(result.stdout);
};

test("each playground config left on the release before its manifest's range fails, the one beside the package and the one under the root alike, where a check that reads only a root antelope.config.ts passes both", (t) => {
  const root = repository(t, {
    "package.json": manifest({ [DMS]: "~0.28.0" }),
    "packages/media/package.json": manifest({ [DMS]: "~0.28.0" }),
    "packages/media/playground/antelope.config.ts": config([DMS, "0.27.0"]),
    "e2e/playground/antelope.config.ts": config([DMS, "~0.27.0"]),
  });
  assert.equal(
    failure(root),
    `[dependency:config-versions]
e2e/playground/antelope.config.ts: "~0.27.0" loads "${DMS}" outside "~0.28.0", the range package.json declares in devDependencies. Set the source to a version in that range.
packages/media/playground/antelope.config.ts: "0.27.0" loads "${DMS}" outside "~0.28.0", the range packages/media/package.json declares in devDependencies. Set the source to a version in that range.
Checks: 2 passed, 1 failed, 9 skipped.
`,
  );
});

test("a config source passes on a range, a release or a preview inside the declared range, a dist-tag, a package no manifest above it declares and a workspace sibling, where a check that compares the two texts fails the first three", (t) => {
  const root = repository(t, {
    "package.json": manifest({
      [DMS]: "~0.28.2",
      "@antelopejs/mongodb": "~1.9.0",
      "@antelopejs/auth-jwt": "~1.2.3",
      "@antelopejs/api": "~1.7.0",
      "@antelopejs/kit": "workspace:~",
    }),
    "other/package.json": manifest({ "@antelopejs/redis": "~2.0.0" }),
    "playground/antelope.config.ts": config(
      [DMS, "~0.28.0"],
      ["@antelopejs/mongodb", "1.9.4"],
      ["@antelopejs/auth-jwt", "1.2.4-next.7.gabc1234"],
      ["@antelopejs/api", "next"],
      ["@antelopejs/redis", "1.0.0"],
      ["@antelopejs/kit", "0.1.0"],
    ),
  });
  assert.equal(failure(root), "");
});

test("the nearest manifest that declares the package decides, and a catalog range counts, where a check that reads the root first or takes the text catalog: for the range passes the source", (t) => {
  const root = repository(t, {
    "package.json": manifest({ [DMS]: "~0.27.0" }),
    "pnpm-workspace.yaml": `packages: ["packages/*"]\ncatalog:\n  "${DMS}": ~0.28.0\n`,
    "packages/media/package.json": manifest({ [DMS]: "catalog:" }),
    "packages/media/playground/package.json": '{"private":true}',
    "packages/media/playground/antelope.config.ts": config([DMS, "0.27.0"]),
  });
  assert.match(
    failure(root),
    /"0\.27\.0" loads "@antelopejs\/dms" outside "~0\.28\.0", the range packages\/media\/package\.json declares/u,
  );
});
