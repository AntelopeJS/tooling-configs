import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  allowedByGlob,
  createAddedPolicy,
  describeAllowance,
  fillStars,
  recordVerdict,
  type AddedPolicy,
  type PublishedEntry,
} from "./added-entries.ts";
import ts from "../typescript6.ts";

import { autoImportDiff } from "./auto-imports.ts";
import { bundleDeclarations, generatorEntry } from "./declaration-bundle.ts";
import { collateDeclarations, labelHunks } from "./declaration-groups.ts";
import { normalizeBundle } from "./declaration-order.ts";
import {
  compareRevisions,
  DIRECTORY_LINK,
  revisionCounts,
} from "./revisions.ts";
import { runtimeDiff } from "./runtime-diff.ts";
import { hiddenSubpath } from "./published-entries.ts";
import { testEntryNotice } from "./test-entries.ts";
import {
  emitDeclarations,
  isTestSource,
  packagesAt,
  unpublishedAt,
  isExportPath,
  type ExportTarget,
  type ProofManifest,
} from "./typescript.ts";

interface PublishedTarget {
  entry: string;
  target: string;
  subpath: string;
}

interface BundledPackage {
  count: number;
  published: PublishedEntry[];
  skipped: string[];
}

interface PackagePaths {
  root: string;
  name: string;
  directory: string;
  output: string;
  scratch: string;
}

function entrySegment(value: string): string {
  return encodeURIComponent(value)
    .replaceAll(".", "%2E")
    .replaceAll("*", "%2A");
}

function entryPattern(value: string): string {
  return value.split("*").map(entrySegment).join("*");
}

function exportTargets(
  target: ExportTarget | undefined,
  entry = "exports/root",
  subpath = ".",
): PublishedTarget[] {
  if (isExportPath(target)) return [{ entry, target, subpath }];
  if (target == null) return [];
  if (Array.isArray(target))
    return target.flatMap((value, index) =>
      exportTargets(value, `${entry}/fallback/${index}`, subpath),
    );
  if (target.types !== undefined)
    return exportTargets(target.types, entry, subpath);
  return Object.entries(target).flatMap(([key, value]) => {
    const name = key.startsWith(".")
      ? key === "."
        ? "exports/root"
        : `exports/subpath/${entryPattern(key.slice(2))}`
      : `${entry}/condition/${entrySegment(key)}`;
    const published = key.startsWith(".") ? key.slice(2) || "." : subpath;
    return exportTargets(value, name, published);
  });
}

function declarationTarget(target: string): string {
  return target.replace(
    /(?<!\.d)\.(mjs|cjs|js|mts|cts|tsx?|jsx)$/u,
    (extension) => {
      if (extension === ".mjs" || extension === ".mts") return ".d.mts";
      if (extension === ".cjs" || extension === ".cts") return ".d.cts";
      return ".d.ts";
    },
  );
}

function entryPatterns(manifest: ProofManifest): PublishedTarget[] {
  const targets = exportTargets(manifest.exports);
  for (const key of ["main", "types", "typings"] as const) {
    const target = manifest[key];
    if (target !== undefined)
      targets.push({ entry: key, target, subpath: key });
  }
  for (const [version, mappings] of Object.entries(
    manifest.typesVersions ?? {},
  ))
    for (const [entry, paths] of Object.entries(mappings))
      for (const [index, target] of paths.entries())
        targets.push({
          entry: `typesVersions/${entrySegment(version)}/${entryPattern(entry)}/${index}`,
          target,
          subpath: entry,
        });
  return targets
    .map((published) => ({
      ...published,
      target: declarationTarget(published.target),
    }))
    .filter(
      ({ target }) => /\.d\.[cm]?ts$/u.test(target) || target.includes("*"),
    );
}

/** Export stars are substitutions rather than path globs and can span directory separators. */
function targetPattern(target: string): RegExp {
  return new RegExp(
    `^${target
      .split("*")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
      .join("(.*)")}$`,
    "u",
  );
}

/** A published target outside the build output is no compiler emit; the package's own declaration at that path stands for it. */
function authoredDeclaration(
  directory: string,
  target: string,
  path: string,
  scratch: string,
): string | undefined {
  const source = resolve(directory, target);
  if (!path.startsWith("../") || path.includes("*") || !existsSync(source))
    return undefined;
  const file = `.published/${relative(directory, source).split("\\").join("/")}`;
  mkdirSync(dirname(join(scratch, file)), { recursive: true });
  copyFileSync(source, join(scratch, file));
  return file;
}

function declarationStem(path: string): string {
  return path.replace(/\.d\.[cm]?ts$/u, "");
}

/** A path below its top-level directory; a top-level file is its own inner path. */
function innerPath(path: string): string {
  const [first, ...rest] = path.split("/");
  return rest.length ? rest.join("/") : first;
}

/** A package whose tsconfig sets no `outDir` publishes what a bundler lays out: `dist/a/b.d.mts` for `src/a/b.ts`, a path no compiler emit takes. The emit lays each module out below `rootDir`, else the package directory; the one emitted declaration of a module in the package whose path below its top-level directory is the target's, whatever its declaration extension, stands for it; none or several leave the target unmatched. */
function bundledDeclaration(
  path: string,
  files: readonly string[],
  options: ts.CompilerOptions,
  directory: string,
): string[] {
  if (options.outDir !== undefined || path.includes("*") || !path.includes("/"))
    return [];
  const root = options.rootDir ?? directory;
  const stem = declarationStem(innerPath(path));
  const found = files.filter((file) => {
    const source = relative(directory, resolve(root, file)).replaceAll(
      "\\",
      "/",
    );
    return (
      !source.startsWith("../") && declarationStem(innerPath(source)) === stem
    );
  });
  return found.length === 1 ? found : [];
}

function publishedEntries(
  directory: string,
  manifest: ProofManifest,
  emitted: ReturnType<typeof emitDeclarations>,
  scratch: string,
) {
  const outputRoot = resolve(directory, emitted.options.outDir ?? ".");
  const files = [...emitted.files, ...emitted.withheld].map((file) =>
    relative(scratch, file).split("\\").join("/"),
  );
  const entries: { entry: string; file: string; subpath: string }[] = [];
  const skipped: string[] = [];
  for (const { entry, target, subpath } of entryPatterns(manifest)) {
    if (isTestSource(outputRoot, resolve(directory, target))) {
      skipped.push(target);
      continue;
    }
    const path = relative(outputRoot, resolve(directory, target))
      .split("\\")
      .join("/");
    const pattern = targetPattern(path);
    const found = files.filter((file) => pattern.test(file));
    if (!found.length) {
      const authored = authoredDeclaration(directory, target, path, scratch);
      if (authored !== undefined) found.push(authored);
      else
        found.push(
          ...bundledDeclaration(path, files, emitted.options, directory),
        );
    }
    if (!found.length && !path.includes("*"))
      throw new Error(
        `${directory}: published target ${target} has no emitted declaration.`,
      );
    const matches = found.filter(
      (file) => !isTestSource(outputRoot, join(outputRoot, file)),
    );
    if (matches.length < found.length) skipped.push(target);
    for (const file of matches) {
      const captures = pattern.exec(file)?.slice(1) ?? [];
      const name = entry.includes("*")
        ? fillStars(entry, captures, entrySegment)
        : `${entry}${captures.length ? `/file/${entrySegment(file)}` : ""}`;
      const published = subpath.includes("*")
        ? fillStars(subpath, captures)
        : captures.length
          ? `${subpath}/${captures[0]}`
          : subpath;
      if (
        entry.startsWith("exports/") &&
        hiddenSubpath(manifest.exports, published)
      )
        continue;
      entries.push({ entry: `${name}.d.ts`, file, subpath: published });
    }
  }
  return {
    entries: entries.sort((a, b) => a.entry.localeCompare(b.entry)),
    skipped,
  };
}

function bundleDependencies(directory: string, scratch: string): void {
  let current = directory;
  while (!existsSync(join(current, "node_modules"))) {
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
  symlinkSync(
    join(current, "node_modules"),
    join(scratch, "node_modules"),
    DIRECTORY_LINK,
  );
}

/** The emit mirrors its source root into `scratch`, so each `paths` target under that root is pointed at the emitted declarations rather than the worktree's sources, which lie outside the bundle's `rootDir`. */
function emittedPaths(
  emitted: ReturnType<typeof emitDeclarations>,
  scratch: string,
): Record<string, string[]> | undefined {
  const [module] = emitted.modules;
  if (emitted.paths === undefined || module === undefined) return undefined;
  const [file, source] = module;
  const depth = relative(scratch, dirname(file))
    .split(sep)
    .filter(Boolean).length;
  let sourceRoot = dirname(source);
  for (let level = 0; level < depth; level += 1)
    sourceRoot = dirname(sourceRoot);
  return Object.fromEntries(
    Object.entries(emitted.paths).map(([key, targets]) => [
      key,
      targets.map((target) => {
        const inner = relative(sourceRoot, target);
        return inner.startsWith(`..${sep}`) || isAbsolute(inner)
          ? target
          : join(scratch, inner);
      }),
    ]),
  );
}

/** The published entries, failing first on the declaration errors of the modules they reach, so a module whose declaration TypeScript withheld is reported by its own diagnostic. */
function publishedDeclarationEntries(
  { directory, scratch }: PackagePaths,
  manifest: ProofManifest,
  emitted: ReturnType<typeof emitDeclarations>,
) {
  const published = publishedEntries(directory, manifest, emitted, scratch);
  const errors = emitted.declarationErrors(
    published.entries.map(
      ({ file }) =>
        emitted.modules.get(resolve(scratch, file)) ??
        join(directory, file.replace(/^\.published\//u, "")),
    ),
  );
  if (errors) throw new Error(errors);
  return published;
}

function bundlePackage(
  paths: PackagePaths,
  manifest: ProofManifest,
  policy?: AddedPolicy,
): BundledPackage {
  const { directory, output, scratch } = paths;
  const emitted = emitDeclarations(
    directory,
    scratch,
    entryPatterns(manifest).map(({ target }) => resolve(directory, target)),
  );
  const { entries, skipped } = publishedDeclarationEntries(
    paths,
    manifest,
    emitted,
  );
  if (!entries.length) return { count: 0, published: [], skipped };
  bundleDependencies(directory, scratch);
  writeFileSync(
    join(scratch, "package.json"),
    readFileSync(join(directory, "package.json")),
  );
  const config = join(scratch, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      extends: join(directory, "tsconfig.json"),
      compilerOptions: {
        ...emitted.defaults,
        composite: false,
        incremental: false,
        noEmit: false,
        emitDeclarationOnly: true,
        rootDir: scratch,
        paths: emittedPaths(emitted, scratch),
      },
      files: entries.map(({ file }) => join(scratch, file)),
      include: [],
    }),
  );
  const bundles = bundleDeclarations(
    scratch,
    entries.map(({ file }) => ({
      filePath: generatorEntry(join(scratch, file)),
      output: { exportReferencedTypes: false, noBanner: true },
      libraries: { inlinedLibraries: [] },
    })),
    { preferredConfigPath: config },
  );
  for (const [index, { entry }] of entries.entries()) {
    const path = join(output, entry);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, normalizeBundle(ts, bundles[index]));
  }
  if (policy !== undefined)
    for (const { file, subpath } of entries) {
      if (!allowedByGlob(policy, subpath)) continue;
      const emittedFile = join(scratch, file);
      const module = emitted.modules.get(resolve(emittedFile)) ?? emittedFile;
      recordVerdict(policy, ts, {
        directory: paths.name,
        subpath,
        module,
        label: relative(paths.root, module).split("\\").join("/"),
      });
    }
  return {
    count: entries.length,
    published: entries.map(({ entry, subpath }) => ({
      path: `${paths.name === "." ? "_root" : paths.name}/${entry}`,
      directory: paths.name,
      subpath,
    })),
    skipped,
  };
}

function declarationDiff(
  root: string,
  baseRef: string,
  policy: AddedPolicy | undefined,
) {
  const errors = new Set<string>();
  const failedPackages = new Set<string>();
  const unpublished = new Map<string, string>();
  const skippedTests = new Set<string>();
  const result = compareRevisions(
    root,
    baseRef,
    "API",
    (worktree, output, scratch) => {
      const packages = packagesAt(worktree, true);
      for (const { directory, reason } of unpublishedAt(worktree))
        unpublished.set(directory, reason);
      const published: PublishedEntry[] = [];
      let entries = 0;
      for (const { directory, manifest } of packages) {
        const key = directory === "." ? "_root" : directory;
        try {
          const bundled = bundlePackage(
            {
              root: worktree,
              name: directory,
              directory: join(worktree, directory),
              output: join(output, key),
              scratch: join(scratch, key),
            },
            manifest,
            policy,
          );
          entries += bundled.count;
          for (const target of bundled.skipped)
            skippedTests.add(testEntryNotice("API", directory, target));
          published.push(...bundled.published);
        } catch (error) {
          failedPackages.add(directory);
          errors.add(
            `Execution error: ${directory}${manifest.name === undefined ? "" : ` (${manifest.name})`}: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      }
      for (const directory of failedPackages)
        for (const side of ["base", "head"])
          rmSync(
            join(
              dirname(output),
              side,
              directory === "." ? "_root" : directory,
            ),
            { recursive: true, force: true },
          );
      return {
        packages: packages.map(({ directory }) => directory),
        entries,
        published,
      };
    },
    {
      policy,
      collate: (output) => collateDeclarations(ts, output),
      annotate: labelHunks,
    },
  );
  return {
    different: result.different || errors.size > 0,
    output:
      (errors.size > 0 && !result.different
        ? result.output.replace(
            /^API:[^\n]*\n/u,
            "API: comparison incomplete due to execution errors.\n",
          )
        : result.output) +
      [...unpublished]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([directory, reason]) => `API: skipped ${directory}, ${reason}.\n`)
        .join("") +
      [...skippedTests].sort().join("") +
      [...errors].join(""),
  };
}

/** The globs `antelopejs-api-diff` matches published subpaths against. */
export interface ApiDiffOptions {
  /** Added entries whose subpath matches pass when their module is `@internal`. */
  allowAdded?: readonly string[];
  /** Entries whose subpath matches are not loaded by the runtime half, which reports each one it leaves out. */
  skipRuntime?: readonly string[];
}

/** Compares declarations, built runtime exports and the auto-import surface of DMS frontend modules. */
export function apiDiff(
  root: string,
  baseRef: string,
  { allowAdded = [], skipRuntime = [] }: ApiDiffOptions = {},
) {
  const policy = allowAdded.length ? createAddedPolicy(allowAdded) : undefined;
  const results: { different: boolean; output: string }[] = [];
  const errors: string[] = [];
  for (const compare of [
    () => declarationDiff(root, baseRef, policy),
    () => runtimeDiff(root, baseRef, policy, skipRuntime),
    () => autoImportDiff(root, baseRef),
  ]) {
    try {
      const result = compare();
      if (result !== undefined) results.push(result);
    } catch (error) {
      errors.push(
        `Execution error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
  }
  return {
    different:
      errors.length > 0 ||
      results.some((result) => result.different) ||
      (policy?.problems.size ?? 0) > 0,
    output:
      results.map((result) => result.output).join("") +
      (policy === undefined ? "" : describeAllowance(policy)) +
      errors.join("") +
      revisionCounts(root, baseRef),
  };
}
