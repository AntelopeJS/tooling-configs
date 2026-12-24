import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

import { parseManifest, type ExportTarget } from "../guardrails/package.ts";
import { isText } from "../oxc/guardrails/self-package.ts";

/** Whether `text` is `pattern`, whose one `*` stands for any text, as in an `exports` map. */
function matchesPattern(text: string, pattern: string): boolean {
  const [prefix = "", suffix] = pattern.split("*");
  return suffix === undefined
    ? text === pattern
    : text.length > prefix.length + suffix.length &&
        text.startsWith(prefix) &&
        text.endsWith(suffix);
}

/** Every file a conditional export names, under any condition. */
function filesOf(target: ExportTarget): string[] {
  if (target === null) return [];
  if (isText(target)) return [target];
  return Object.values(target).flatMap(filesOf);
}

/** The `exports` field as a map of subpaths, which its short forms leave out. */
function subpathsOf(
  target: ExportTarget | undefined,
): [string, ExportTarget][] {
  if (target === undefined) return [];
  if (target === null || isText(target) || Array.isArray(target))
    return [[".", target]];
  const entries = Object.entries(target);
  return entries.some(([key]) => key.startsWith("."))
    ? entries
    : [[".", target]];
}

/** The built modules of `directory`, as an `exports` map writes them: `./dist/a/index.js`. */
function builtModules(directory: string): string[] {
  const dist = join(directory, "dist");
  if (!existsSync(dist))
    throw new Error(`${dist} is missing: build the package before this check.`);
  return readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .map((file) => `./${file.replaceAll("\\", "/")}`)
    .toSorted();
}

/** The subpath a consumer expects for a built module: `./a` for `./dist/a.js` and for `./dist/a/index.js`. */
function subpathOf(module: string): string {
  const path = module.replace(/^\.\/dist\//u, "").replace(/\.js$/u, "");
  return path === "index" ? "." : `./${path.replace(/\/index$/u, "")}`;
}

/** Why Node cannot load `specifier` from the package at `directory`, undefined when it can. */
function loadError(directory: string, specifier: string): string | undefined {
  try {
    createRequire(join(directory, "package.json")).resolve(specifier);
    return undefined;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return "code" in error ? String(error.code) : error.message;
  }
}

/** Compares the `exports` map of the built package at `directory` with its `dist`, and returns each mismatch. A subpath mapped to `null` is hidden on purpose. */
export function checkExports(directory: string): string[] {
  const { name = "", exports } = parseManifest(
    readFileSync(join(directory, "package.json"), "utf8"),
  );
  const modules = builtModules(directory);
  const entries = subpathsOf(exports);
  const hidden = entries.flatMap(([key, target]) =>
    target === null ? [key] : [],
  );
  const literal = entries.filter(
    ([key, target]) => !key.includes("*") && target !== null,
  );
  const published = entries.flatMap(([, target]) => filesOf(target));
  const isHidden = (subpath: string): boolean =>
    hidden.some((pattern) => matchesPattern(subpath, pattern));

  const missingIndexes = modules
    .filter((module) => module.endsWith("/index.js"))
    .map(subpathOf)
    .filter(
      (subpath) =>
        !literal.some(([key]) => key === subpath) && !isHidden(subpath),
    )
    .map(
      (subpath) =>
        `exports has no "${subpath}" entry: a "./*" pattern never matches the index of a directory`,
    );
  const missingFiles = literal.flatMap(([key, target]) =>
    filesOf(target)
      .filter(
        (file) => !file.includes("*") && !existsSync(join(directory, file)),
      )
      .map((file) => `exports["${key}"] names ${file}, which does not exist`),
  );
  const unloadable = literal
    .filter(([key]) => key !== "./package.json")
    .flatMap(([key]) => {
      const reason = loadError(directory, `${name}${key.slice(1)}`);
      return reason === undefined
        ? []
        : [`exports["${key}"] does not resolve: ${reason}`];
    });
  const unreachable = modules
    .filter(
      (module) =>
        !published.some((file) => matchesPattern(module, file)) &&
        !isHidden(subpathOf(module)),
    )
    .map((module) => `no exports entry reaches ${module}`);
  return [...missingIndexes, ...missingFiles, ...unloadable, ...unreachable];
}
