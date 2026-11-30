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
 * The front end is absent too: {@link DEFAULT_PROJECT} only reaches `src/`, so
 * `frontend-vue/` is outside the analysis unless a repository opts it in
 * through Knip's `workspaces`, which an ignore here would then override.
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

const DEFAULT_IGNORE = ["dist/**", "playground/**", ".antelope/**"];

/**
 * `typecheck` is a script in the front end's own manifest, outside the analysed
 * project, and every front end's CI runs it.
 *
 * The AntelopeJS CLIs are deliberately absent: a repository that invokes `ajs`
 * or `ajs-dms` declares the package providing it, so Knip resolves them and an
 * ignore would only hide a missing dependency.
 */
const DEFAULT_IGNORE_BINARIES = ["typecheck"];

/**
 * The AntelopeJS runtime loads modules by name, from the antelope config rather
 * than through an import, so nothing in the source points at them and Knip reads
 * every one as dead weight.
 */
const DEFAULT_IGNORE_DEPENDENCIES = ["@antelopejs/.*"];

export function antelopeKnipConfig(
  options: AntelopeKnipOptions = {},
): KnipConfiguration {
  return {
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
}
