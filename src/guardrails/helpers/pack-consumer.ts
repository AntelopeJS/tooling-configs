import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

import { satisfies } from "semver";

import pack from "../../../package.json" with { type: "json" };
import type { PackageManager } from "../package.ts";

const TYPESCRIPT7_RANGE =
  pack.optionalDependencies["@typescript/typescript-linux-x64"];

/** The TypeScript versions a project pins: the 5.9 line most repositories still run, and a 6.0 patch older than the newest. */
const PINS = ["5.9.3", "6.0.2"];

/** The install command of each manager; yarn gets a cache of its own, because yarn 1 serves a `file:` tarball it cached in an earlier run in place of the one under test. */
export function installs(scratch: string): Record<PackageManager, string[]> {
  return {
    npm: ["install", "--no-audit", "--no-fund"],
    pnpm: ["install"],
    yarn: [
      "install",
      "--non-interactive",
      "--cache-folder",
      join(scratch, "yarn-cache"),
    ],
    bun: ["install"],
  };
}

/** Runs a command and returns its status and output, without the `npm warn` lines npm prints when pnpm exports `npm_config_*` variables it does not know. */
export function run(cwd: string, command: string, args: string[]) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  const output = `${result.error?.message ?? ""}${result.stdout}${result.stderr}`;
  return {
    status: result.status,
    output: output
      .split(/\r?\n/u)
      .filter((line) => !/^npm warn /iu.test(line))
      .join("\n"),
  };
}

/** Writes a package at `directory` that pins `typescript`, declares the pack from `tarball`, and adds the `forced` versions: npm's `overrides` or yarn's `resolutions`. */
export function consumer(
  directory: string,
  tarball: string,
  typescript: string,
  forced: {
    overrides?: Record<string, string | Record<string, string>>;
    resolutions?: Record<string, string>;
  } = {},
): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({
      name: `typescript-${directory.split(/[\\/]/u).at(-1)}`,
      private: true,
      devDependencies: {
        typescript: typescript,
        "@antelopejs/tooling-configs": `file:${tarball}`,
      },
      ...forced,
    }),
  );
}

/** The command that runs a bin the project installs: `npx`, except for bun on Windows, whose `.exe` and `.bunx` shims npx does not find. */
function binRunner(manager: string): [string, ...string[]] {
  return manager === "bun" && process.platform === "win32"
    ? ["bun", "run"]
    : ["npx", "--no-install"];
}

/** The version of the `typescript` the installed pack's own modules import, from the nearest `node_modules` that holds the pack, as a workspace may hoist it; Node runs without a shell, which on Windows would split the script. */
function packTypeScript(directory: string): string {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { createRequire } from "node:module"; import { existsSync, realpathSync } from "node:fs"; import { dirname, join } from "node:path"; let folder = process.cwd(); while (!existsSync(join(folder, "node_modules/@antelopejs/tooling-configs"))) folder = dirname(folder); const pack = realpathSync(join(folder, "node_modules/@antelopejs/tooling-configs/package.json")); process.stdout.write(createRequire(pack)("typescript/package.json").version);',
    ],
    { cwd: directory, encoding: "utf8" },
  );
  return result.stdout + result.stderr;
}

/** Asserts that `tsc` in `directory` is the pinned `typescript`, `antelopejs-tsc` the pack's TypeScript 7 and the pack's own modules import TypeScript 6. */
export function assertCompilers(
  directory: string,
  manager: string,
  typescript: string,
): void {
  const [runner, ...options] = binRunner(manager);
  const tsc = run(directory, runner, [...options, "tsc", "--version"]);
  assert.equal(tsc.output.trim(), `Version ${typescript}`, tsc.output);
  const native = run(directory, runner, [
    ...options,
    "antelopejs-tsc",
    "--version",
  ]);
  const version = native.output.trim().replace(/^Version /u, "");
  assert.ok(
    satisfies(version, TYPESCRIPT7_RANGE),
    `${native.output} is not ${TYPESCRIPT7_RANGE}`,
  );
  assert.match(packTypeScript(directory), /^6\./);
}

/** Installs the pack from `tarball` with `manager` beside each pinned TypeScript, one subtest per pin, and asserts the compilers each project gets. */
export async function assertKeepsTypeScript(
  t: TestContext,
  tarball: string,
  manager: PackageManager,
): Promise<void> {
  const scratch = dirname(tarball);
  for (const typescript of PINS)
    await t.test(`${manager}, typescript ${typescript}`, () => {
      const project = join(scratch, `${manager}-${typescript}`);
      consumer(project, tarball, typescript);
      const installed = run(project, manager, installs(scratch)[manager]);
      assert.equal(installed.status, 0, installed.output);
      assertCompilers(project, manager, typescript);
    });
}
