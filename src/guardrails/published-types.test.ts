import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { bin, put, report, testRepo } from "./helpers/test-repo.ts";
import { typedPackages } from "./published-types.ts";
import { shimInvocation } from "./run-command.ts";
import { writeTool } from "./helpers/shell.ts";
import { checks, typedRepo } from "./helpers/typed-repo.ts";

test("a declaration importing a package the tarball does not depend on fails checks and names the file, caught by an implementation that runs tsc with skipLibCheck on", (t) => {
  const root = typedRepo(
    t,
    {},
    {
      "index.d.ts":
        'import type { Claims } from "not-a-dependency";\nexport declare const claims: Claims;\n',
    },
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    report(result.stdout),
    /^\[published:types\]\npackage\.json: @fixture\/typed as a consumer installs it, checked by tsc with skipLibCheck off:\n@fixture\/typed\/index\.d\.ts\(1,\d+\): error TS2307: Cannot find module 'not-a-dependency'/,
  );
  assert.match(report(result.stdout), /Checks: 0 passed, 1 failed\.\n$/);
});

test("a declaration importing a file that package.json files leaves out of the tarball fails checks, caught by an implementation that typechecks the working tree instead of the packed package", (t) => {
  const root = typedRepo(
    t,
    { files: ["index.d.ts"] },
    {
      "index.d.ts":
        'import type { Claims } from "./claims.js";\nexport declare const claims: Claims;\n',
      "claims.d.ts": "export interface Claims { sub: string }\n",
    },
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout,
    /@fixture\/typed\/index\.d\.ts\(1,\d+\): error TS2307: Cannot find module '\.\/claims\.js'/,
  );
});

test("a declaration importing an optional peer passes checks, caught by an implementation that installs the tarball without its optional peers", (t) => {
  const root = typedRepo(
    t,
    {
      peerDependencies: { yaml: "^2.0.0" },
      peerDependenciesMeta: { yaml: { optional: true } },
    },
    {
      "index.d.ts":
        'import type { Document } from "yaml";\nexport declare const document: Document;\n',
    },
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
});

test("typedPackages lists a typed workspace member beside a private root and skips an untyped and a private member, caught by an implementation that reads only the root package", (t) => {
  const root = testRepo(t);
  put(root, "package.json", JSON.stringify({ name: "root", private: true }));
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  const members = {
    typed: { name: "@fixture/typed", exports: { ".": { types: "./a.d.ts" } } },
    untyped: { name: "@fixture/untyped", main: "index.js" },
    hidden: { name: "@fixture/hidden", private: true, types: "a.d.ts" },
  };
  for (const [directory, manifest] of Object.entries(members))
    put(root, `packages/${directory}/package.json`, JSON.stringify(manifest));
  assert.deepEqual(typedPackages(root), [
    { directory: "packages/typed", name: "@fixture/typed" },
  ]);
});

for (const packageManager of ["pnpm@10.2.0", "npm@11.0.0"])
  test(`a ${packageManager} package whose prepack writes its declaration and whose prepare fails passes checks, caught by an implementation that lets pack run lifecycle scripts, which pnpm pack runs through cmd.exe on Windows, or that skips prepack`, (t) => {
    const root = typedRepo(
      t,
      {
        packageManager,
        scripts: {
          prepack: `node -e "require('fs').writeFileSync('index.d.ts','export declare const count: number;')"`,
          prepare: "exit 1",
        },
      },
      {},
    );
    const result = checks(root);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
  });

test("a declaration using the compiler API of a typescript peer passes checks, caught by an implementation that installs the latest typescript over the peer's range", (t) => {
  const root = typedRepo(
    t,
    { peerDependencies: { typescript: "^5.0.0" } },
    {
      "index.d.ts":
        'import type { SourceFile } from "typescript";\nexport declare function parse(text: string): SourceFile;\n',
    },
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
});

test("a workspace package using a type its unpublished sibling adds passes checks, caught by an implementation that installs the sibling from the registry", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "root",
      private: true,
      packageManager: "pnpm@10.2.0",
    }),
  );
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  put(
    root,
    "packages/claims/package.json",
    JSON.stringify({
      name: "@fixture-unpublished/claims",
      version: "1.0.0",
      types: "index.d.ts",
    }),
  );
  put(
    root,
    "packages/claims/index.d.ts",
    "export interface Claims { sub: string }\n",
  );
  put(
    root,
    "packages/auth/package.json",
    JSON.stringify({
      name: "@fixture-unpublished/auth",
      version: "1.0.0",
      types: "index.d.ts",
      dependencies: { "@fixture-unpublished/claims": "workspace:^" },
    }),
  );
  put(
    root,
    "packages/auth/index.d.ts",
    'import type { Claims } from "@fixture-unpublished/claims";\nexport declare const claims: Claims;\n',
  );
  const install = shimInvocation("pnpm", ["install", "--silent"]);
  execFileSync(install.command, install.args, {
    cwd: root,
    shell: install.shell,
  });
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
});

test("workspace packages that depend on each other pass checks, caught by an implementation that lets a sibling pull the checked package from the registry", (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "root",
      private: true,
      packageManager: "pnpm@10.2.0",
    }),
  );
  put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  for (const [own, other] of [
    ["first", "second"],
    ["second", "first"],
  ]) {
    put(
      root,
      `packages/${own}/package.json`,
      JSON.stringify({
        name: `@fixture-unpublished/${own}`,
        version: "1.0.0",
        types: "index.d.ts",
        dependencies: { [`@fixture-unpublished/${other}`]: "workspace:*" },
      }),
    );
    put(
      root,
      `packages/${own}/index.d.ts`,
      `export interface ${own === "first" ? "First" : "Second"} { id: string }\n`,
    );
  }
  const install = shimInvocation("pnpm", ["install", "--silent"]);
  execFileSync(install.command, install.args, {
    cwd: root,
    shell: install.shell,
  });
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(report(result.stdout), "Checks: 1 passed, 0 failed.\n");
});

test("the scratch project of published:types holds minimumReleaseAge and excludes @antelopejs/*, caught by an implementation that writes neither, which pnpm refuses a release published today with ERR_PNPM_NO_MATURE_MATCHING_VERSION", (t) => {
  const root = typedRepo(
    t,
    {},
    { "index.d.ts": "export declare const claims: string;\n" },
  );
  const tools = mkdtempSync(join(tmpdir(), "fake-pnpm-"));
  t.after(() => rmSync(tools, { recursive: true, force: true }));
  writeTool(
    tools,
    "pnpm",
    `
const { readFileSync, existsSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { delimiter } = require("node:path");
const args = process.argv.slice(2);
if (args[0] === "install" && existsSync("pnpm-workspace.yaml")) {
  const workspace = readFileSync("pnpm-workspace.yaml", "utf8");
  if (!/^minimumReleaseAge: 1440$/m.test(workspace) || !/^ +- "?@antelopejs\\/\\*"?$/m.test(workspace)) {
    console.error("ERR_PNPM_NO_MATURE_MATCHING_VERSION");
    process.exit(1);
  }
}
const path = process.env.PATH.split(delimiter).filter((entry) => entry !== ${JSON.stringify(tools)}).join(delimiter);
const result = spawnSync("pnpm", args, { stdio: "inherit", env: { ...process.env, PATH: path }, shell: process.platform === "win32" });
process.exit(result.status ?? 1);
`,
  );
  const result = bin(root, "checks", ["--registry", "--no-services"], {
    PATH: `${tools}${delimiter}${process.env.PATH}`,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("the scratch project of an npm repository holds releases for a day and excludes @antelopejs/*, caught by an implementation that writes the hold for pnpm only", (t) => {
  const root = typedRepo(
    t,
    { packageManager: "npm@11.0.0" },
    { "index.d.ts": "export declare const claims: string;\n" },
  );
  const tools = mkdtempSync(join(tmpdir(), "fake-npm-"));
  t.after(() => rmSync(tools, { recursive: true, force: true }));
  writeTool(
    tools,
    "npm",
    `
const { readFileSync, existsSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { delimiter } = require("node:path");
const args = process.argv.slice(2);
const held = existsSync(".npmrc") && readFileSync(".npmrc", "utf8") === "min-release-age=1\\nmin-release-age-exclude[]=@antelopejs/*\\n";
if (args[0] === "install" && !held) {
  console.error("no hold on fresh releases");
  process.exit(1);
}
const path = process.env.PATH.split(delimiter).filter((entry) => entry !== ${JSON.stringify(tools)}).join(delimiter);
const result = spawnSync("npm", args, { stdio: "inherit", env: { ...process.env, PATH: path }, shell: process.platform === "win32" });
process.exit(result.status ?? 1);
`,
  );
  const result = bin(root, "checks", ["--registry", "--no-services"], {
    PATH: `${tools}${delimiter}${process.env.PATH}`,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
