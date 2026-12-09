import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { parse } from "yaml";

import { child, object, parseJson, type JsonObject } from "../garden/json.ts";

import {
  checkoutSettings,
  demoEnvironment,
  packageOverrides,
  parseCaptureArgs,
  patchCheckout,
  DEMO_NOW,
  workspaceWithOverrides,
} from "./demo.ts";

function repo(t: test.TestContext, manifests: JsonObject): string {
  const root = mkdtempSync(join(tmpdir(), "capture-demo-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "package.json"), JSON.stringify(manifest));
  }
  return root;
}

test("the demo runs on the fixed instant, in UTC, without simulators", () => {
  assert.equal(DEMO_NOW, "2026-06-15T09:00:00Z");
  const env = demoEnvironment({
    databaseUrl: "postgres://postgres@127.0.0.1:49153/docs",
    mongoUrl: "mongodb://127.0.0.1:27017",
    database: "docs",
    port: 3101,
  });
  assert.equal(env.HELIO_NOW, DEMO_NOW);
  assert.equal(env.HELIO_SIMULATORS, "off");
  assert.equal(env.TZ, "UTC");
  assert.equal(env.DATABASE_URL, "postgres://postgres@127.0.0.1:49153/docs");
  assert.equal(env.MONGODB_URL, "mongodb://127.0.0.1:27017");
  assert.equal(env.MONGODB_DATABASE, "docs");
  assert.equal(env.PORT, "3101");
  assert.equal(env.DMS_CLIENT_BASE_URL, "http://localhost:3101");
});

test("packageOverrides points every published package of the repository at its folder", (t) => {
  const root = repo(t, {
    ".": { name: "root-workspace", private: true },
    "packages/dms": { name: "@antelopejs/dms" },
    "packages/interface-dms": { name: "@antelopejs/interface-dms" },
    "packages/playground": { name: "@antelopejs/playground", private: true },
  });
  assert.deepEqual(packageOverrides(root), {
    "@antelopejs/dms": `file:${join(root, "packages/dms")}`,
    "@antelopejs/interface-dms": `file:${join(root, "packages/interface-dms")}`,
  });
});

test("a single-package repository overrides its own package", (t) => {
  const root = repo(t, { ".": { name: "@antelopejs/mollie" } });
  assert.deepEqual(packageOverrides(root), {
    "@antelopejs/mollie": `file:${root}`,
  });
});

test("parseCaptureArgs defaults to the main branch of the demo and every scene", () => {
  assert.deepEqual(parseCaptureArgs([]), {
    check: false,
    scene: undefined,
    demoRef: "main",
  });
  assert.deepEqual(
    parseCaptureArgs([
      "--check",
      "--scene",
      "sales",
      "--demo-ref",
      "campaign/integration",
    ]),
    {
      check: true,
      scene: "sales",
      demoRef: "campaign/integration",
    },
  );
  assert.throws(
    () => parseCaptureArgs(["--scenes", "a"]),
    /Usage: antelopejs-capture/,
  );
});

test("workspaceWithOverrides adds the overrides and the build allowances next to the existing workspace settings", () => {
  const text = workspaceWithOverrides(
    "packages:\n  - frontend-vue\noverrides:\n  left-pad: 1.3.0\n",
    { "@antelopejs/dms": "file:/repo/packages/dms" },
    ["esbuild"],
  );
  assert.deepEqual(parse(text), {
    packages: ["frontend-vue"],
    overrides: {
      "left-pad": "1.3.0",
      "@antelopejs/dms": "file:/repo/packages/dms",
    },
    onlyBuiltDependencies: ["esbuild"],
  });
});

test("workspaceWithOverrides starts a workspace file when the demo has none", () => {
  assert.deepEqual(parse(workspaceWithOverrides("", { a: "file:/a" }, [])), {
    overrides: { a: "file:/a" },
  });
});

test("checkoutSettings keeps the demo's own overrides in the workspace file, where pnpm 10.6 and later read them", (t) => {
  const root = repo(t, { ".": { name: "@antelopejs/mollie" } });
  const settings = checkoutSettings(
    {
      overrides: {
        "@antelopejs/interface-data-api": "file:.campaign/tgz/a.tgz",
      },
      onlyBuiltDependencies: ["sharp"],
    },
    "packages:\n  - frontend-vue\n",
    root,
  );
  const expected = {
    "@antelopejs/interface-data-api": "file:.campaign/tgz/a.tgz",
    "@antelopejs/mollie": `file:${root}`,
  };
  assert.deepEqual(parse(settings.workspace), {
    packages: ["frontend-vue"],
    overrides: expected,
    onlyBuiltDependencies: ["sharp"],
  });
  assert.deepEqual(settings.pnpm, {
    overrides: expected,
    onlyBuiltDependencies: ["sharp"],
  });
});

test("checkoutSettings lets the repository's own package win over a demo override of the same name", (t) => {
  const root = repo(t, { ".": { name: "@antelopejs/mollie" } });
  const settings = checkoutSettings(
    { overrides: { "@antelopejs/mollie": "0.1.0" } },
    "",
    root,
  );
  assert.deepEqual(parse(settings.workspace), {
    overrides: { "@antelopejs/mollie": `file:${root}` },
  });
  assert.deepEqual(settings.pnpm, {
    overrides: { "@antelopejs/mollie": `file:${root}` },
  });
});

test("checkoutSettings works for a demo without a pnpm field or a workspace file", (t) => {
  const root = repo(t, { ".": { name: "@antelopejs/mollie" } });
  const settings = checkoutSettings({}, "", root);
  assert.deepEqual(parse(settings.workspace), {
    overrides: { "@antelopejs/mollie": `file:${root}` },
  });
});

const DEMO_MODULES = `{
  "template-dms-demo": { source: { type: "local", path: "." } },
  dms: {
    source: { type: "package", package: "@antelopejs/dms", version: "0.26.0" },
    config: { homepage: "/home" },
  },
  api: { source: { type: "package", package: "@antelopejs/api", version: "1.7.13" } },
}`;

/** A checkout of the demo whose `antelope.config.ts` default-exports `config`, patched for the packages of `root`. */
function patchedDemo(
  t: test.TestContext,
  root: string,
  config: string,
): string {
  const demo = mkdtempSync(join(tmpdir(), "capture-checkout-"));
  t.after(() => rmSync(demo, { recursive: true, force: true }));
  writeFileSync(
    join(demo, "package.json"),
    JSON.stringify({ name: "template-dms-demo", type: "module" }),
  );
  writeFileSync(
    join(demo, "antelope.config.ts"),
    `export default ${config};\n`,
  );
  patchCheckout(demo, root);
  return demo;
}

const READ_CONFIG =
  "import(process.argv[1]).then(async ({ default: config }) => process.stdout.write(JSON.stringify(config instanceof Function ? await config({ env: 'default' }) : config)))";

/** The config @antelopejs/core reads from the checkout's `antelope.config.ts`: its default export, called with the environment when it is a function. */
function loadedConfig(demo: string): JsonObject {
  const printed = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      READ_CONFIG,
      pathToFileURL(join(demo, "antelope.config.ts")).href,
    ],
    { encoding: "utf8" },
  );
  return object(parseJson(printed), "antelope.config.ts");
}

test("a patched checkout runs the repository's published packages from their folders, not from the registry", (t) => {
  const root = repo(t, {
    ".": { name: "dms-workspace", private: true },
    "packages/dms": { name: "@antelopejs/dms" },
  });
  const demo = patchedDemo(
    t,
    root,
    `{ name: "demo", modules: ${DEMO_MODULES} }`,
  );
  assert.deepEqual(loadedConfig(demo), {
    name: "demo",
    modules: {
      "template-dms-demo": { source: { type: "local", path: "." } },
      dms: {
        source: { type: "local", path: join(root, "packages/dms") },
        config: { homepage: "/home" },
      },
      api: {
        source: {
          type: "package",
          package: "@antelopejs/api",
          version: "1.7.13",
        },
      },
    },
  });
});

test("a patched checkout passes the environment to a demo config that is a function", (t) => {
  const root = repo(t, { ".": { name: "@antelopejs/api" } });
  const demo = patchedDemo(
    t,
    root,
    `async ({ env }) => ({ name: env, modules: ${DEMO_MODULES} })`,
  );
  const config = loadedConfig(demo);
  assert.equal(config.name, "default");
  assert.deepEqual(child(child(config, "modules"), "api"), {
    source: { type: "local", path: root },
  });
});

test("workspaceWithOverrides refuses build allowances that are not a list", () => {
  assert.throws(
    () =>
      workspaceWithOverrides(
        "onlyBuiltDependencies: sharp\n",
        { a: "file:/a" },
        [],
      ),
    /onlyBuiltDependencies/,
  );
});
