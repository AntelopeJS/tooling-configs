import assert from "node:assert/strict";
import {
  type ChildProcess,
  execFileSync,
  spawn,
  spawnSync,
} from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { tempDir } from "../../helpers/temp-dir.ts";
import { ANTELOPE_STYLE } from "../../oxc/fmt.ts";
import { CHECKS_SKIP_ENV } from "../checks.ts";
import { CHECKS_CONCURRENCY_ENV } from "../step-concurrency.ts";

export const PACKAGE_ROOT = fileURLToPath(
  new URL("../../../", import.meta.url),
);

/** Holds a `gh` that fails as a signed-out one does, first on the tests' PATH. The real one would ask GitHub about each fixture and, on Windows, outlive sync's timeout, which stops only cmd.exe, and hold the fixture's folder open. */
const SIGNED_OUT_GH = join(PACKAGE_ROOT, "src/guardrails/fixtures/signed-out");

process.env.PATH = [SIGNED_OUT_GH, process.env.PATH ?? ""].join(delimiter);

export function put(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Marks `root` as the template source: the folder of a writing skill the pack syncs, which a scaffold lacks. */
export function markTemplateSource(root: string): void {
  mkdirSync(join(root, ".agents/skills/unslop"), { recursive: true });
}

export function git(root: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function commit(root: string, message = "Fixture"): void {
  git(root, ["add", "."]);
  git(root, [
    "-c",
    "user.name=Guardrails test",
    "-c",
    "user.email=guardrails@example.invalid",
    "commit",
    "-qm",
    message,
  ]);
}

export function testRepo(t: TestContext, checksWorkflow = true): string {
  const root = tempDir(t, "antelope-guardrails-");
  execFileSync("git", ["init", "-q"], { cwd: root });
  put(root, ".gitignore", "node_modules\n");
  if (checksWorkflow)
    put(
      root,
      ".github/workflows/ci.yml",
      "jobs:\n  checks:\n    steps:\n      - run: pnpm run checks\n",
    );
  put(
    root,
    "package.json",
    '{\n  "name": "guardrails-test",\n  "type": "module",\n  "packageManager": "npm@11.0.0"\n}\n',
  );
  commit(root);
  return root;
}

/** A {@link testRepo} with `antelopejs-sync` already run and committed. */
export function syncedRepo(t: TestContext, checksWorkflow = true): string {
  const root = testRepo(t, checksWorkflow);
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  commit(root);
  return root;
}

export function linkOxlint(root: string): void {
  const require = createRequire(import.meta.url);
  mkdirSync(join(root, "node_modules"), { recursive: true });
  symlinkSync(
    dirname(require.resolve("oxlint/package.json")),
    join(root, "node_modules/oxlint"),
    "dir",
  );
}

/** An `oxlint.config.ts` on the shared preset, with its plugin specifiers redirected to the unbuilt source, so a directive in the repository is live exactly when the preset reports its rule. */
export function usePreset(root: string, typeAware = false): void {
  const source = (path: string) =>
    JSON.stringify(join(PACKAGE_ROOT, "src/oxc", path));
  const lintModule = JSON.stringify(
    pathToFileURL(join(PACKAGE_ROOT, "src/oxc/lint.ts")).href,
  );
  put(
    root,
    "oxlint.config.ts",
    [
      `import { antelopePreset } from ${lintModule};`,
      "const preset = antelopePreset();",
      "for (const layer of preset.extends)",
      "  if (layer.jsPlugins)",
      "    layer.jsPlugins = layer.jsPlugins.map((plugin) => ({",
      "      ...plugin,",
      `      specifier: plugin.name === "anti-slop" ? ${source("anti-slop/index.ts")} : ${source("guardrails/index.ts")},`,
      "    }));",
      `export default { extends: [preset], options: { typeAware: ${typeAware} } };`,
      "",
    ].join("\n"),
  );
}

/** The environment {@link bin} gives a bin: the caller's, without its pull request and checks settings, plus `env`. */
function binEnv(env: Record<string, string | undefined>) {
  const {
    GITHUB_BASE_REF: _base,
    GITHUB_EVENT_PATH: _event,
    GITHUB_HEAD_REF: _head,
    [CHECKS_SKIP_ENV]: _skip,
    [CHECKS_CONCURRENCY_ENV]: _concurrency,
    ...inherited
  } = process.env;
  return {
    ...inherited,
    CI: "1",
    npm_config_manage_package_manager_versions: "false",
    ...env,
  };
}

/** The package.json script steps `antelopejs-checks` runs in a fixture repository. */
export const SCRIPT_STEPS = [
  "typecheck",
  "lint",
  "format:check",
  "knip",
  "test",
  "size",
  "suppressions",
  "sync:check",
] as const;

/** A scripts object where every step in {@link SCRIPT_STEPS} exits 0, overridden by `overrides`. */
export function passingScripts(overrides: Record<string, string> = {}) {
  return {
    ...Object.fromEntries(
      SCRIPT_STEPS.map((name) => [name, 'node -e "process.exit(0)"']),
    ),
    ...overrides,
  };
}

/** Skips the checks that run a script of the fixture's `package.json`, for a test of a check that reads its files. */
export const SKIP_SCRIPTS = {
  [CHECKS_SKIP_ENV]: SCRIPT_STEPS.join(","),
};

/** Runs a bin from source as CI would, without the caller's pull request base and head, checks skip or checks concurrency, plus `env`, where an `undefined` value unsets the inherited variable. The pnpm the bin spawns runs as itself whatever version a fixture's `packageManager` pins, so it never fetches that version from the registry a test points it at. */
export function bin(
  root: string,
  name: string,
  args: string[] = [],
  env: Record<string, string | undefined> = {},
) {
  return spawnSync(
    process.execPath,
    [join(PACKAGE_ROOT, "src/bin", `${name}.ts`), ...args],
    { cwd: root, encoding: "utf8", env: binEnv(env) },
  );
}

/** Runs a bin as {@link bin} does without blocking the event loop, so a server the test runs can answer it. When `onPoll` is given, runs it every 50 ms until it returns `true` or the child closes. */
export function binAsync(
  root: string,
  name: string,
  args: string[] = [],
  env: Record<string, string | undefined> = {},
  onPoll?: (child: ChildProcess) => boolean | void,
): Promise<{ status: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [join(PACKAGE_ROOT, "src/bin", `${name}.ts`), ...args],
      { cwd: root, env: binEnv(env) },
    );
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    const timer = onPoll
      ? setInterval(() => {
          if (onPoll(child)) clearInterval(timer);
        }, 50)
      : undefined;
    const stop = () => {
      if (timer) clearInterval(timer);
    };
    child.on("error", (error) => {
      stop();
      reject(error);
    });
    child.on("close", (status) => {
      stop();
      resolve({ status, stdout });
    });
  });
}

/** The output of a checks run without its `gate <name>: ...` lines: the reports and totals the other assertions read. */
export function report(stdout: string): string {
  return stdout.replace(/^gate .*\n/gmu, "");
}

export function read(root: string, path: string): string {
  return readFileSync(join(root, path), "utf8");
}

export const API_BUILD_SCRIPT =
  "tsc --noEmit false --composite false --declarationMap false";

/** Makes `root`, an `apiRepo`, a repository whose `typescript`, and the `tsc` its build script runs from a POSIX shell or, on Windows, from cmd.exe, are the pack's `alias`: `typescript5`, TypeScript 5.9, or `typescript7`, TypeScript 7 without a compiler API. Every other package is the pack's own; without this call an `apiRepo` installs TypeScript 6's API as `typescript` beside TypeScript 7's `tsc`. */
export function onTypeScript(
  root: string,
  alias: "typescript5" | "typescript7",
): void {
  const modules = join(root, "node_modules");
  const pack = join(PACKAGE_ROOT, "node_modules");
  rmSync(modules);
  mkdirSync(join(modules, ".bin"), { recursive: true });
  for (const entry of readdirSync(pack))
    if (entry !== ".bin" && entry !== "typescript")
      symlinkSync(join(pack, entry), join(modules, entry), "dir");
  for (const bin of readdirSync(join(pack, ".bin")))
    if (!/^tsc(\.(cmd|ps1))?$/iu.test(bin))
      symlinkSync(join(pack, ".bin", bin), join(modules, ".bin", bin));
  symlinkSync(join(pack, alias), join(modules, "typescript"), "dir");
  const tsc = join(pack, alias, "bin/tsc");
  writeFileSync(
    join(modules, ".bin/tsc"),
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(tsc)} "$@"\n`,
    { mode: 0o755 },
  );
  if (process.platform === "win32")
    writeFileSync(
      join(modules, ".bin/tsc.cmd"),
      `@"${process.execPath}" "${tsc}" %*\r\n`,
    );
}

export function linkNodeModules(root: string): void {
  symlinkSync(
    join(PACKAGE_ROOT, "node_modules"),
    join(root, "node_modules"),
    "dir",
  );
}

/** A repository publishing a compiled `src` through `dist` with a build script, for the proof commands. Its `lib` leaves out the DOM types, which every run would parse again. */
export function apiRepo(t: TestContext): string {
  const root = testRepo(t);
  linkNodeModules(root);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "public-api",
      type: "module",
      scripts: { build: API_BUILD_SCRIPT },
      exports: {
        ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      },
    }),
  );
  put(
    root,
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        target: "ES2020",
        lib: ["ES2020"],
        module: "NodeNext",
        moduleResolution: "NodeNext",
        rootDir: "src",
        outDir: "dist",
        types: [],
        strict: true,
        noEmit: true,
        declarationMap: true,
        composite: true,
        skipDefaultLibCheck: true,
      },
      include: ["src/**/*"],
      exclude: ["src/**/*.test.ts"],
    }),
  );
  return root;
}

/** `oxfmt --check` with the house style over `files` of the fixture repository. */
export function formatCheck(root: string, files: string[]) {
  put(root, "house-style.json", JSON.stringify(ANTELOPE_STYLE));
  return spawnSync(
    process.execPath,
    [
      join(PACKAGE_ROOT, "node_modules/oxfmt/bin/oxfmt"),
      "--config",
      "house-style.json",
      "--check",
      ...files,
    ],
    { cwd: root, encoding: "utf8" },
  );
}

/** The report of api-diff on `root`, committed as it stands, which must fail. */
export function declarationFailure(root: string): string {
  commit(root);
  const result = bin(root, "api-diff", ["HEAD"]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  return result.stdout;
}

/** A repository whose `package.json` holds `name` and `sync:check` and whose `README.md` holds `readme`. */
export function repoWithReadme(
  t: TestContext,
  readme: string,
  name = "dms-example",
): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    `${JSON.stringify(
      {
        name,
        scripts: { "sync:check": "antelopejs-sync --check" },
        version: "1.0.0",
        packageManager: "npm@11.0.0",
      },
      null,
      2,
    )}\n`,
  );
  put(root, "README.md", readme);
  return root;
}
