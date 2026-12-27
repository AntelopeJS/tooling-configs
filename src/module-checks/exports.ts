import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

import { parseManifest, type ExportTarget } from "../guardrails/package.ts";
import { runCommand } from "../guardrails/run-command.ts";
import { isText } from "../oxc/guardrails/self-package.ts";

/** Whether `text` is `pattern`, whose every `*` stands for the same non-empty text, as Node fills an `exports` map. */
function matchesPattern(text: string, pattern: string): boolean {
  if (!pattern.includes("*")) return text === pattern;
  const [first = "", ...rest] = pattern
    .split("*")
    .map((part) => part.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`));
  return new RegExp(`^${first}(.+)${rest.join(String.raw`\1`)}$`, "su").test(
    text,
  );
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

/** The packages `npm pack --json` lists: an array, or from npm 12 an object by package name. */
type PackList = Record<string, { files: { path: string }[] }>;

/** The files npm puts in the tarball of the package at `directory`, as an `exports` map writes them. */
async function publishedFiles(directory: string): Promise<Set<string>> {
  const { status, stdout, output } = await runCommand(
    "npm",
    ["pack", "--dry-run", "--json", "--ignore-scripts"],
    { cwd: directory },
  );
  if (status !== 0)
    throw new Error(
      `npm pack cannot list the files of ${directory}: ${output}`,
    );
  const packages: PackList = JSON.parse(stdout);
  return new Set(
    Object.values(packages).flatMap(({ files }) =>
      files.map(({ path }) => `./${path}`),
    ),
  );
}

/** Why no consumer finds `file`, an `exports` target, among the `published` files, undefined when one does. */
function missingReason(
  directory: string,
  file: string,
  published: ReadonlySet<string>,
): string | undefined {
  if (file.includes("*"))
    return [...published].some((path) => matchesPattern(path, file))
      ? undefined
      : "matches no published file";
  if (published.has(file)) return undefined;
  return existsSync(join(directory, file))
    ? "the package does not publish"
    : "does not exist";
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

/**
 * Compares the `exports` map of the built package at `directory` with its `dist` and the files npm publishes, and returns each
 * mismatch. A subpath mapped to `null` is hidden on purpose. A directory index needs an entry of its own name unless a
 * literal entry names it or a pattern whose target ends in `/index.js` matches it.
 */
export async function checkExports(directory: string): Promise<string[]> {
  const { name = "", exports } = parseManifest(
    readFileSync(join(directory, "package.json"), "utf8"),
  );
  const modules = builtModules(directory);
  const published = await publishedFiles(directory);
  const entries = subpathsOf(exports);
  const hidden = entries.flatMap(([key, target]) =>
    target === null ? [key] : [],
  );
  const literal = entries.filter(
    ([key, target]) => !key.includes("*") && target !== null,
  );
  const targets = entries.flatMap(([, target]) => filesOf(target));
  const isHidden = (subpath: string): boolean =>
    hidden.some((pattern) => matchesPattern(subpath, pattern));
  const indexTargets = entries.flatMap(([key, target]) =>
    filesOf(target).filter(
      (file) => !key.includes("*") || file.endsWith("/index.js"),
    ),
  );

  const missingIndexes = modules
    .filter(
      (module) =>
        module.endsWith("/index.js") &&
        !indexTargets.some((file) => matchesPattern(module, file)),
    )
    .map(subpathOf)
    .filter(
      (subpath) =>
        !literal.some(([key]) => key === subpath) && !isHidden(subpath),
    )
    .map(
      (subpath) =>
        `exports has no "${subpath}" entry: a "./*" pattern never matches the index of a directory`,
    );
  const missingFiles = entries.flatMap(([key, target]) =>
    filesOf(target).flatMap((file) => {
      const reason = missingReason(directory, file, published);
      return reason === undefined
        ? []
        : [`exports["${key}"] names ${file}, which ${reason}`];
    }),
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
        !targets.some((file) => matchesPattern(module, file)) &&
        !isHidden(subpathOf(module)),
    )
    .map((module) => `no exports entry reaches ${module}`);
  return [...missingIndexes, ...missingFiles, ...unloadable, ...unreachable];
}
