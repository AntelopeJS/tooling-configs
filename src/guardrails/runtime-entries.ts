import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { fillStars } from "./added-entries.ts";
import { hiddenSubpath } from "./published-entries.ts";
import {
  isExportPath,
  isTestSource,
  outputRoot,
  type ExportTarget,
  type ProofManifest,
} from "./typescript.ts";

/** A file a wildcard export matches is a runtime entry only when Node loads it as JavaScript; declarations, build info and templates it also publishes are data. */
const JS_MODULE = /\.[cm]?js$/u;

/** A stylesheet a literal export publishes: a bundler loads it, Node cannot. */
const STYLESHEET = /\.(?:css|scss|sass|less|styl)$/u;

interface RuntimeTarget {
  entry: string;
  target: string;
  subpath: string;
}

function runtimeTargets(
  target: ExportTarget | undefined,
  entry = "exports",
  subpath = ".",
): RuntimeTarget[] {
  if (target == null) return [];
  if (Array.isArray(target))
    return target.flatMap((value, index) =>
      runtimeTargets(value, `${entry}/${index}`, subpath),
    );
  if (isExportPath(target)) return [{ entry, target, subpath }];
  return Object.entries(target).flatMap(([key, value]) => {
    if (key === "types") return [];
    if (["browser", "deno", "react-native"].includes(key))
      throw new Error(`${entry}/${key}: unsupported runtime environment.`);
    return runtimeTargets(
      value,
      `${entry}/${key}`,
      key.startsWith(".") ? key.slice(2) || "." : subpath,
    );
  });
}

/** The regular files below `directory`, outside any `node_modules`, whose files Node never resolves as a package's own subpath, following a directory link unless it leads back to a directory the walk is already inside, so a dependency linked back to its own package cannot loop the walk. */
function filesUnder(
  directory: string,
  ancestors: ReadonlySet<string> = new Set(),
): string[] {
  const real = realpathSync(directory);
  if (ancestors.has(real)) return [];
  const inside = new Set(ancestors).add(real);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.name === "node_modules") return [];
    if (
      entry.isDirectory() ||
      (entry.isSymbolicLink() &&
        existsSync(path) &&
        statSync(path).isDirectory())
    )
      return filesUnder(path, inside);
    return entry.isFile() ? [path] : [];
  });
}

/** The file Node loads for a `main` of `path`: the file itself, else with `.js`, `.json` or `.node`, else the `index.js` of the folder; `path` when none exists. */
function mainFile(path: string): string {
  return (
    [
      path,
      `${path}.js`,
      `${path}.json`,
      `${path}.node`,
      join(path, "index.js"),
    ].find((file) => existsSync(file) && statSync(file).isFile()) ?? path
  );
}

export interface BuiltEntries {
  entries: { entry: string; file: string; subpath: string }[];
  skipped: string[];
}

export function builtEntries(
  directory: string,
  manifest: ProofManifest,
): BuiltEntries {
  const targets = runtimeTargets(manifest.exports);
  if (manifest.main)
    targets.push({ entry: "main", target: manifest.main, subpath: "main" });
  if (!targets.length)
    throw new Error(`${directory}: no published runtime entry.`);
  const output = outputRoot(directory);
  const skipped: string[] = [];
  const entries = targets
    .filter(({ target }) => !target.endsWith(".json"))
    .filter(({ target }) => {
      if (!isTestSource(output, resolve(directory, target))) return true;
      skipped.push(target);
      return false;
    })
    .flatMap(({ entry, target, subpath }) => {
      if (!target.includes("*")) {
        const file =
          entry === "main"
            ? mainFile(resolve(directory, target))
            : resolve(directory, target);
        if (!existsSync(file))
          throw new Error(
            `${directory}: missing built runtime entry ${target}.`,
          );
        return STYLESHEET.test(file) || file.endsWith(".json")
          ? []
          : [{ entry, file, subpath }];
      }
      const scanned = resolve(
        directory,
        target.slice(0, target.lastIndexOf("/", target.indexOf("*")) + 1),
      );
      const pattern = new RegExp(
        `^${resolve(directory, target)
          .split("*")
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
          .join("(.*)")}$`,
        "u",
      );
      if (!existsSync(scanned))
        throw new Error(`${directory}: missing build output for ${target}.`);
      const found = filesUnder(scanned).filter((file) => pattern.test(file));
      if (!found.length)
        throw new Error(`${directory}: missing built runtime entry ${target}.`);
      const modules = found.filter((file) => JS_MODULE.test(file));
      const matches = modules.filter((file) => !isTestSource(output, file));
      if (matches.length < modules.length) skipped.push(target);
      return matches.sort().flatMap((file) => {
        const capture = (pattern.exec(file)?.[1] ?? relative(directory, file))
          .split(sep)
          .join("/");
        const published = fillStars(subpath, [capture]);
        if (
          entry.startsWith("exports/") &&
          hiddenSubpath(manifest.exports, published)
        )
          return [];
        return [
          { entry: entry.replaceAll("*", capture), file, subpath: published },
        ];
      });
    });
  return { entries, skipped };
}
