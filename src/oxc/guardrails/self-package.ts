import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

import { isObject, type JsonValue } from "../../garden/json.ts";

interface Manifest {
  name: string;
  exports: JsonValue | undefined;
  /** Names declared in `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies`. */
  dependencyNames: string[];
  /** Names declared in `optionalDependencies`, which an install may skip. */
  optionalDependencyNames: string[];
  /** Whether `antelopeJs.test` is set, which makes `ajs module test` run the tests and bind package names through its own module resolver instead of `node_modules`. */
  testedByAjs: boolean;
}

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

/** Whether a JSON value is a string. */
export function isText(value: JsonValue | undefined): value is string {
  return typeof value === "string";
}

function readManifest(directory: string): Manifest | undefined {
  let parsed: JsonValue;
  try {
    parsed = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (!isObject(parsed) || !isText(parsed.name)) return undefined;
  const { antelopeJs } = parsed;
  const dependencyNames = DEPENDENCY_FIELDS.flatMap((field) => {
    const group = parsed[field];
    return isObject(group) ? Object.keys(group) : [];
  });
  return {
    name: parsed.name,
    exports: parsed.exports,
    dependencyNames,
    optionalDependencyNames: isObject(parsed.optionalDependencies)
      ? Object.keys(parsed.optionalDependencies)
      : [],
    testedByAjs: isObject(antelopeJs) && isText(antelopeJs.test),
  };
}

/** The nearest enclosing package that has a name, with the directory holding its manifest. */
export function enclosingPackage(
  file: string,
): { directory: string; manifest: Manifest } | undefined {
  let directory = dirname(file);
  for (;;) {
    const manifest = readManifest(directory);
    if (manifest !== undefined) return { directory, manifest };
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

/** The subpath of `specifier` inside package `name` (`.` for the root), or undefined when it names another package. */
export function selfSubpath(
  name: string,
  specifier: string,
): string | undefined {
  if (specifier === name) return ".";
  return specifier.startsWith(`${name}/`)
    ? `./${specifier.slice(name.length + 1)}`
    : undefined;
}

function exportKeys(exportsField: JsonValue): string[] {
  if (!isObject(exportsField)) return ["."];
  const keys = Object.keys(exportsField);
  return keys.some((key) => key.startsWith(".")) ? keys : ["."];
}

/** Whether `text` is `pattern`, whose every `*` stands for the same non-empty text, as Node fills an `exports` map. */
export function matchesPattern(text: string, pattern: string): boolean {
  if (!pattern.includes("*")) return text === pattern;
  const [first = "", ...rest] = pattern
    .split("*")
    .map((part) => part.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`));
  return new RegExp(`^${first}(.+)${rest.join(String.raw`\1`)}$`, "su").test(
    text,
  );
}

/** Whether the package `exports` map publishes `subpath`, so Node can resolve a self-import to it. */
export function exportsCover(
  exportsField: JsonValue | undefined,
  subpath: string,
): boolean {
  if (exportsField === undefined || exportsField === null) return false;
  return exportKeys(exportsField).some((key) => matchesPattern(subpath, key));
}

/** Whether `node_modules/<name>` is a link back to the package itself, as a workspace self-link makes it. */
export function isSelfLinked(directory: string, name: string): boolean {
  const installed = join(directory, "node_modules", ...name.split("/"));
  try {
    return (
      lstatSync(installed).isSymbolicLink() &&
      realpathSync.native(installed) === realpathSync.native(directory)
    );
  } catch {
    return false;
  }
}
