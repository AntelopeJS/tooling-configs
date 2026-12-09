import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { KnipConfiguration } from "knip";

/**
 * Knip finds files, exports and dependencies nothing reaches any more. Its
 * defaults assume a conventional entry point, which an AntelopeJS module does
 * not have: the runtime loads `src/index.ts` and every interface subpath, and
 * `ajs module test` runs the compiled test tree rather than a test runner Knip
 * knows about. Without those declared, Knip reports the whole test suite as
 * dead code.
 */
export interface AntelopeKnipOptions {
  /** Extra entry points, appended to the AntelopeJS defaults. */
  entry?: string[];
  /** Extra project files to analyse, appended to the AntelopeJS defaults. */
  project?: string[];
  /** Dependencies Knip cannot see (loaded by the runtime, a CLI, or a config). */
  ignoreDependencies?: string[];
  /** Paths to leave out entirely. */
  ignore?: string[];
  /** Binaries Knip cannot resolve, appended to the AntelopeJS defaults. */
  ignoreBinaries?: string[];
}

/**
 * `src/index.ts` is deliberately absent: Knip derives the module entry from
 * package.json before any ignore applies, mapping `main`/`bin`
 * (`dist/index.js`) back onto `src/index.{ts,...}`, so `dist/**` in
 * {@link DEFAULT_IGNORE} does not hide it. Listing it here is reported as a
 * redundant pattern instead.
 *
 * The front end is absent too: it is a workspace of its own, see
 * {@link FRONTEND_ENTRY}.
 *
 * - `src/interfaces/**`: the public API, imported through the package's `exports` subpaths.
 * - `src/test/**`: the test tree run by `ajs module test`, which Knip has no plugin for.
 *   The whole directory, because the runner loads the harness and its fixtures; no test imports them.
 * - `antelope.test.ts`: the `ajs module test` harness manifest, when a module keeps one at its root.
 */
const DEFAULT_ENTRY = [
  "src/interfaces/**/*.ts",
  "src/test/**",
  "antelope.test.ts",
  "scripts/**/*.{ts,mts,mjs}",
];

const DEFAULT_PROJECT = ["src/**/*.ts", "scripts/**/*.{ts,mts,mjs}"];

const DEFAULT_IGNORE = [
  "dist/**",
  "playground/**",
  "e2e/playground/**",
  ".antelope/**",
];

const FRONTEND_DIR = "frontend-vue";

/** The package whose own `frontend-vue/` is the DMS front end, not a module's. */
const DMS_CORE_PACKAGE = "@antelopejs/dms";

const FRONTEND_BUILD = "dms.frontend.build.ts";

/**
 * The files of a DMS module's front end that the DMS loads itself, and its
 * tests. Every other file counts as used only when one of these reaches it:
 * the `import.meta.glob` of `dms.frontend.ts` reaches `app/components/**`.
 */
const FRONTEND_ENTRY = [
  "dms.frontend.ts",
  FRONTEND_BUILD,
  "dms.email.ts",
  "dms.server.ts",
  "{,layers/*/}app/app.config.ts",
  "{,layers/*/}app/config/shortcuts-registry.{ts,js}",
];

/**
 * The front end's tests and their Vitest config, as entries of Knip's Vitest
 * plugin with no config for it to load. Knip loads a config through the
 * `paths` of the front end's tsconfig, which extends the generated
 * `.dms-types/tsconfig.json`: those resolve `@vitejs/plugin-vue` to its
 * declaration file, and a fresh checkout has no `.dms-types` at all.
 */
const FRONTEND_VITEST = {
  config: [],
  entry: ["**/vitest.config.ts", "**/tests/**"],
};

/**
 * The folders `ajs dms prepare-types` generates, `.dms-types` and the
 * `.dms-types.next` and `.dms-types.previous` it stages and keeps: a module
 * that git-ignores only `.dms-types` would otherwise see every staged file
 * reported as unused.
 */
const FRONTEND_IGNORE = [".dms-types*/**"];

/** The aliases the DMS loader resolves when it builds the front end, such as `#dms/frontend-module` and `#dms-ui/*`. */
const DMS_ALIASES = /^#dms(?:-[a-z]+)?\//;

/**
 * The DMS supplies `@nuxt/ui` to a front end, as the runtime supplies the
 * `@antelopejs/*` modules: `.dms-types/tsconfig.json` maps it through `paths`
 * to the DMS's own patched copy, and the build erases its type-only imports.
 */
const FRONTEND_IGNORE_DEPENDENCIES = ["@nuxt/ui"];

/** `build.registerAutoImports([...])` in a front end's build file. */
const AUTO_IMPORTS_CALL = /registerAutoImports\(\s*\[([^\]]*)\]/g;

const STRING_LITERAL = /(["'`])([^"'`]+)\1/g;

/**
 * The directories the front end's build file auto-imports, as entry globs:
 * the DMS imports their files into every component without an import Knip
 * can follow.
 */
function autoImportEntries(): string[] {
  const path = join(FRONTEND_DIR, FRONTEND_BUILD);
  if (!existsSync(path)) return [];
  const source = readFileSync(path, "utf8");
  return [...source.matchAll(AUTO_IMPORTS_CALL)].flatMap(([, list = ""]) =>
    [...list.matchAll(STRING_LITERAL)].map(
      ([, , directory]) => `${directory}/**`,
    ),
  );
}

/**
 * `typecheck` is a script in the front end's own manifest, and every front
 * end's CI runs it.
 *
 * The AntelopeJS CLIs are deliberately absent: a repository that invokes `ajs`
 * or `ajs-dms` declares the package providing it, so Knip resolves them and an
 * ignore would only hide a missing dependency.
 */
const DEFAULT_IGNORE_BINARIES = ["typecheck"];

/**
 * The AntelopeJS runtime loads modules by name, from the antelope config rather
 * than through an import, so nothing in the source points at them and Knip reads
 * every one as dead weight. Knip applies the root's ignores to every workspace,
 * the front end included.
 */
const DEFAULT_IGNORE_DEPENDENCIES = ["@antelopejs/.*"];

function isDmsCore(): boolean {
  try {
    const { name } = JSON.parse(readFileSync("package.json", "utf8"));
    return name === DMS_CORE_PACKAGE;
  } catch {
    return false;
  }
}

/**
 * The Knip config of the AntelopeJS module in the current directory. When a
 * `frontend-vue/` folder sits beside its package.json, the module's config
 * moves to the `.` workspace, since Knip reads a top-level `entry` and
 * `project` as unused once `workspaces` is set, and `frontend-vue` becomes a
 * workspace whose entry points are {@link FRONTEND_ENTRY}. Its Vite plugin is
 * on, since Knip follows `import.meta.glob` only through it and the DMS builds
 * the front end with Vite whether or not its manifest lists it. The
 * `@antelopejs/dms` package keeps the root config alone: its `frontend-vue/` is
 * the DMS itself, a layer tree no module front end resembles.
 */
export function antelopeKnipConfig(
  options: AntelopeKnipOptions = {},
): KnipConfiguration {
  const root = {
    entry: [...DEFAULT_ENTRY, ...(options.entry ?? [])],
    project: [...DEFAULT_PROJECT, ...(options.project ?? [])],
    ignore: [...DEFAULT_IGNORE, ...(options.ignore ?? [])],
    ignoreDependencies: [
      ...DEFAULT_IGNORE_DEPENDENCIES,
      ...(options.ignoreDependencies ?? []),
    ],
    ignoreBinaries: [
      ...DEFAULT_IGNORE_BINARIES,
      ...(options.ignoreBinaries ?? []),
    ],
  };
  if (!existsSync(FRONTEND_DIR) || isDmsCore()) return root;
  return {
    workspaces: {
      ".": root,
      [FRONTEND_DIR]: {
        entry: [...FRONTEND_ENTRY, ...autoImportEntries()],
        ignore: FRONTEND_IGNORE,
        ignoreDependencies: FRONTEND_IGNORE_DEPENDENCIES,
        ignoreUnresolved: [DMS_ALIASES],
        vite: true,
        vitest: FRONTEND_VITEST,
      },
    },
  };
}
