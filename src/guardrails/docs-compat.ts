import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  parseAllDocuments,
  parseDocument,
  type Document,
} from "yaml";

import { publishedRange } from "../../actions/docs/published-range.mjs";
import {
  CATALOG,
  resolvedRange,
  workspaceCatalogs,
  type Catalogs,
} from "./catalogs.ts";
import { placeFrameworkModulesBlock } from "./docs-framework-modules.ts";
import { placeModulesBlock } from "./docs-modules.ts";
import { supportedNode } from "./engines.ts";
import { tableLines } from "./markdown-table.ts";
import {
  parseManifest,
  type Manifest,
  type PackageManager,
} from "./package.ts";

export const DOCS_COMPAT_START = "<!-- antelopejs-docs-compat:start -->";
export const DOCS_COMPAT_END = "<!-- antelopejs-docs-compat:end -->";

const DOCS_NODE_START = "<!-- antelopejs-docs-node:start -->";
const DOCS_NODE_END = "<!-- antelopejs-docs-node:end -->";

const LOCKFILE = "pnpm-lock.yaml";
const REQUIREMENTS_HEADING = /^##\s+Requirements\s*$/i;
const SCOPE = "@antelopejs/";
const UNRESOLVED = "—";
const LEGACY_MARKER = /^<!--\s*docs-compat:\s*\.\/package\.json#\w+\s*-->\s*$/;
const COMPATIBILITY_HEADING = /^##\s+Compatibility\s*$/i;
const RESOLVED_SECTIONS = [
  "dependencies",
  "optionalDependencies",
  "devDependencies",
] as const;

/** One `@antelopejs/*` dependency of a package: its declared range and the version the lockfile resolves. */
export interface CompatRow {
  name: string;
  supported: string;
  tested: string | undefined;
}

/** The generated block, rows sorted by package name, formatted as oxfmt leaves it. */
export function compatBlock(rows: readonly CompatRow[]): string {
  const sorted = [...rows].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return [
    DOCS_COMPAT_START,
    "",
    ...tableLines([
      ["Package", "Supported", "Tested with"],
      ...sorted.map(({ name, supported, tested }) => [
        `\`${name}\``,
        `\`${supported.replaceAll("|", "\\|")}\``,
        tested === undefined ? UNRESOLVED : `\`${tested}\``,
      ]),
    ]),
    "",
    DOCS_COMPAT_END,
    "",
  ].join("\n");
}

function legacySpanEnd(lines: readonly string[], marker: number): number {
  let index = marker + 1;
  while (index < lines.length && !lines[index].trim()) index++;
  while (index < lines.length && lines[index].trimStart().startsWith("|"))
    index++;
  while (index < lines.length && !lines[index].trim()) index++;
  return index;
}

function replaceLegacyTables(
  lines: readonly string[],
  block: string,
): string[] | undefined {
  const placed: string[] = [];
  let replaced = false;
  for (let index = 0; index < lines.length;) {
    if (!LEGACY_MARKER.test(lines[index])) {
      placed.push(lines[index]);
      index++;
      continue;
    }
    if (!replaced) placed.push(...block.split("\n"));
    replaced = true;
    index = legacySpanEnd(lines, index);
  }
  return replaced ? placed : undefined;
}

function finalNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** The README with the block in place: replacing the markers, a legacy `docs-compat` table, or under `## Compatibility`. */
export function placeCompatBlock(
  current: string | undefined,
  block: string,
): string {
  const text = current ?? "";
  const start = text.indexOf(DOCS_COMPAT_START);
  const end = text.indexOf(DOCS_COMPAT_END);
  if ((start === -1) !== (end === -1) || end < start)
    throw new Error(
      "incomplete antelopejs-docs-compat markers. Repair or delete them, then rerun antelopejs-sync.",
    );
  if (start !== -1)
    return `${text.slice(0, start)}${block}${text.slice(end + DOCS_COMPAT_END.length).replace(/^\r?\n/, "")}`;
  const lines = text.split("\n");
  const legacy = replaceLegacyTables(lines, block);
  if (legacy) return finalNewline(legacy.join("\n"));
  const heading = lines.findIndex((line) => COMPATIBILITY_HEADING.test(line));
  if (heading !== -1) {
    let rest = heading + 1;
    while (rest < lines.length && !lines[rest].trim()) rest++;
    return finalNewline(
      [
        ...lines.slice(0, heading + 1),
        "",
        ...block.split("\n"),
        ...lines.slice(rest),
      ].join("\n"),
    );
  }
  const before = text.trimEnd();
  return `${before}${before ? "\n\n" : ""}## Compatibility\n\n${block}`;
}

/** The README without the block, markers included, once a package has no `@antelopejs/*` dependency left to list. */
function removeCompatBlock(current: string): string {
  const start = current.indexOf(DOCS_COMPAT_START);
  const end = current.indexOf(DOCS_COMPAT_END);
  if (start === -1 || end < start) return current;
  return `${current.slice(0, start)}${current.slice(end + DOCS_COMPAT_END.length).replace(/^\r?\n/, "")}`;
}

/** The generated Node prerequisite block for an `engines.node` range, formatted as oxfmt leaves it. */
function nodeBlock(range: string): string {
  return `${DOCS_NODE_START}\n\nThis package requires Node.js \`${range}\`.\n${DOCS_NODE_END}\n`;
}

/** The README with the Node block in place: between its markers, under `## Requirements`, or in a new `## Requirements` section at the end. */
function placeNodeBlock(current: string, block: string): string {
  const start = current.indexOf(DOCS_NODE_START);
  const end = current.indexOf(DOCS_NODE_END);
  if ((start === -1) !== (end === -1) || end < start)
    throw new Error(
      "incomplete antelopejs-docs-node markers. Repair or delete them, then rerun antelopejs-sync.",
    );
  if (start !== -1)
    return `${current.slice(0, start)}${block}${current.slice(end + DOCS_NODE_END.length).replace(/^\r?\n/, "")}`;
  const lines = current.split("\n");
  const heading = lines.findIndex((line) => REQUIREMENTS_HEADING.test(line));
  if (heading !== -1) {
    let rest = heading + 1;
    while (rest < lines.length && !lines[rest].trim()) rest++;
    return finalNewline(
      [
        ...lines.slice(0, heading + 1),
        "",
        ...block.trimEnd().split("\n"),
        ...(rest < lines.length ? ["", ...lines.slice(rest)] : []),
      ].join("\n"),
    );
  }
  return `${current.trimEnd()}\n\n## Requirements\n\n${block}`;
}

/** What sync writes for the documentation: each qualifying package's README and the caller's `docs-files` lines. */
export interface DocsPlan {
  readmes: { path: string; current: string | undefined; content: string }[];
  docsFiles: string[];
  errors: string[];
  /** Whether a path relative to the repository root exists, for keeping hand-listed `docs-files` entries. */
  exists: (path: string) => boolean;
}

function relative(directory: string, name: string): string {
  return directory ? `${directory}/${name}` : name;
}

function isDirectory(root: string, path: string): boolean {
  return (
    statSync(join(root, path), { throwIfNoEntry: false })?.isDirectory() ===
    true
  );
}

function subdirectories(root: string, directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== "node_modules" &&
        !entry.name.startsWith("."),
    )
    .map((entry) => relative(directory, entry.name));
}

function descendants(root: string, directory: string): string[] {
  return subdirectories(root, directory).flatMap((child) => [
    child,
    ...descendants(root, child),
  ]);
}

/** The patterns a brace expression stands for, innermost braces first, so a brace may span a `/`. */
function braces(pattern: string): string[] {
  const match = /\{([^{}]*,[^{}]*)\}/.exec(pattern);
  if (!match) return [pattern];
  return match[1]
    .split(",")
    .flatMap((option) =>
      braces(
        `${pattern.slice(0, match.index)}${option}${pattern.slice(match.index + match[0].length)}`,
      ),
    );
}

function expand(root: string, pattern: string): string[] {
  let directories = [""];
  for (const segment of pattern.split("/")) {
    if (segment === "**")
      directories = directories.flatMap((directory) => [
        directory,
        ...descendants(root, directory),
      ]);
    else if (/[*?[\]()]/.test(segment))
      directories = directories.flatMap((directory) =>
        subdirectories(root, directory).filter((child) =>
          matchesGlob(child.slice(child.lastIndexOf("/") + 1), segment),
        ),
      );
    else
      directories = directories
        .map((directory) => relative(directory, segment))
        .filter((directory) => isDirectory(root, directory));
  }
  return directories;
}

/** Whether an exclusion pattern names `directory`; `dir/**` names `dir` too, as pnpm reads it. */
function excludes(pattern: string, directory: string): boolean {
  return (
    matchesGlob(directory, pattern) ||
    (pattern.endsWith("/**") && matchesGlob(directory, pattern.slice(0, -3)))
  );
}

function normalizePattern(pattern: string): string {
  return pattern
    .replace(/^(?:\.\/)+/, "")
    .replace(/\/+$/, "")
    .replace(/^\.$/, "");
}

function scalarItems(document: Document, path: string[]): string[] {
  const found = document.getIn(path, true);
  const node = isAlias(found) ? found.resolve(document) : found;
  return isSeq(node)
    ? node.items.flatMap((entry) => {
        const item = isAlias(entry) ? entry.resolve(document) : entry;
        return isScalar(item) ? [String(item.value)] : [];
      })
    : [];
}

/** pnpm-workspace.yaml `packages`, else package.json `workspaces` as an array or as `{ packages }`; JSON parses as YAML. */
export function workspacePatterns(root: string): string[] {
  const pnpm = join(root, "pnpm-workspace.yaml");
  if (existsSync(pnpm))
    return scalarItems(parseDocument(readFileSync(pnpm, "utf8")), ["packages"]);
  const manifest = parseDocument(
    readFileSync(join(root, "package.json"), "utf8"),
  );
  return scalarItems(
    manifest,
    isMap(manifest.get("workspaces", true))
      ? ["workspaces", "packages"]
      : ["workspaces"],
  );
}

/** The workspace package directories, relative to `root` and sorted, that `pnpm-workspace.yaml` or package.json `workspaces` list. */
export function workspaceDirectories(root: string): string[] {
  const patterns = workspacePatterns(root);
  const expanded = patterns.flatMap(braces);
  const excluded = expanded
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => normalizePattern(pattern.slice(1)));
  const found = new Set<string>();
  for (const pattern of expanded.filter((item) => !item.startsWith("!"))) {
    const normalized = normalizePattern(pattern);
    for (const directory of normalized ? expand(root, normalized) : [""])
      if (
        directory &&
        !excluded.some((exclusion) => excludes(exclusion, directory)) &&
        existsSync(join(root, directory, "package.json"))
      )
        found.add(directory);
  }
  return [...found].sort();
}

/** The range pnpm pack writes for each `@antelopejs/*` dependency of `manifest`, a `catalog:` spec as its catalog entry. */
function declaredRanges(
  manifest: Manifest,
  versions: ReadonlyMap<string, string>,
  catalogs: Catalogs,
  unresolved: string[],
): Map<string, string> {
  const ranges = new Map<string, string>();
  for (const field of [
    manifest.optionalDependencies,
    manifest.dependencies,
    manifest.peerDependencies,
  ])
    for (const [name, range] of Object.entries(field ?? {}))
      if (name.startsWith(SCOPE)) {
        const declared = range.startsWith(CATALOG)
          ? resolvedRange(catalogs, name, range)
          : range;
        const published =
          declared && publishedRange(declared, versions.get(name));
        if (published === undefined) unresolved.push(`${name}@${range}`);
        else ranges.set(name, published);
      }
  return ranges;
}

function readManifest(root: string, directory: string): Manifest {
  return parseManifest(
    readFileSync(join(root, directory, "package.json"), "utf8"),
  );
}

/** The version a `link:` path, relative to the linking package's directory, names in the linked package's `package.json`. */
function linkedVersion(
  root: string,
  directory: string,
  link: string,
): string | undefined {
  const path = join(root, directory, link, "package.json");
  return existsSync(path)
    ? parseManifest(readFileSync(path, "utf8")).version
    : undefined;
}

/** The version the lockfile resolves for a dependency; a `link:` resolves to the linked workspace package's version. */
function resolvedVersion(
  root: string,
  { document, importer, directory }: Lock,
  name: string,
): string | undefined {
  for (const section of RESOLVED_SECTIONS) {
    const entry = document.getIn(["importers", importer, section, name], true);
    const version = isMap(entry) ? entry.get("version", true) : entry;
    if (!isScalar(version)) continue;
    const resolved = String(version.value).split("(")[0];
    return resolved.startsWith("link:")
      ? linkedVersion(root, directory, resolved.slice("link:".length))
      : resolved;
  }
  return undefined;
}

/** A parsed pnpm lockfile, the importer that holds one package's dependencies in it, and that package's directory relative to the root. */
interface Lock {
  document: Document;
  importer: string;
  directory: string;
}

const UNSHARED_NPMRC =
  /^\s*shared-workspace-lockfile\s*=\s*false\s*(?:[#;].*)?$/m;

/** Whether the workspace keeps one root lockfile, or `shared-workspace-lockfile=false` gives each package its own. */
function sharesLockfile(root: string): boolean {
  const npmrc = join(root, ".npmrc");
  if (existsSync(npmrc) && UNSHARED_NPMRC.test(readFileSync(npmrc, "utf8")))
    return false;
  const workspace = join(root, "pnpm-workspace.yaml");
  return !(
    existsSync(workspace) &&
    parseDocument(readFileSync(workspace, "utf8")).get(
      "sharedWorkspaceLockfile",
    ) === false
  );
}

/** The lockfile path of a package, relative to the root. A shared lockfile is the root's, indexed by the package directory. */
function lockPath(shared: boolean, directory: string): string {
  return shared ? LOCKFILE : relative(directory, LOCKFILE);
}

/** The project document of a lockfile, its last: pnpm 11 writes its config dependencies as a document before it. */
function readLock(
  root: string,
  shared: boolean,
  directory: string,
  documents: Map<string, Document | undefined>,
): Lock | undefined {
  const path = join(root, lockPath(shared, directory));
  if (!documents.has(path) && existsSync(path))
    documents.set(path, parseAllDocuments(readFileSync(path, "utf8")).at(-1));
  const document = documents.get(path);
  return (
    document && {
      document,
      importer: shared ? directory || "." : ".",
      directory,
    }
  );
}

interface PlannedPackage {
  directory: string;
  name: string | undefined;
  published: boolean;
  node: string;
  ranges: ReadonlyMap<string, string>;
}

/** Adds one package's `docs-files` lines and, when it needs one, its README with the generated blocks. */
function planPackage(
  root: string,
  plan: DocsPlan,
  lock: Lock | undefined,
  standard: boolean,
  { directory, name, ranges, published, node }: PlannedPackage,
): void {
  const readme = relative(directory, "README.md");
  const docs = relative(directory, "docs");
  if (!published) return;
  if (ranges.size > 0 || existsSync(join(root, readme)))
    plan.docsFiles.push(readme);
  if (isDirectory(root, docs)) plan.docsFiles.push(docs);
  const current = existsSync(join(root, readme))
    ? readFileSync(join(root, readme), "utf8")
    : undefined;
  if (ranges.size === 0 && current === undefined) return;
  const rows = [...ranges].map(([name, supported]) => ({
    name,
    supported,
    tested: lock && resolvedVersion(root, lock, name),
  }));
  try {
    const withRequirements =
      standard && current !== undefined
        ? placeNodeBlock(current, nodeBlock(node))
        : current;
    plan.readmes.push({
      path: readme,
      current,
      content: placeFrameworkModulesBlock(
        placeModulesBlock(
          rows.length > 0
            ? placeCompatBlock(withRequirements, compatBlock(rows))
            : removeCompatBlock(withRequirements ?? ""),
        ),
        name,
      ),
    });
  } catch (error) {
    plan.errors.push(
      `${readme}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Plans the docs-compat block of the root and of every workspace package that is not private and declares an
 * `@antelopejs/*` peer, runtime or optional dependency, and the `docs-files` lines covering the root and every workspace
 * package that is not private.
 * Tested with comes from pnpm-lock.yaml, each package's own when `shared-workspace-lockfile=false`, and is the linked package's version for a `link:` dependency; other package managers get a dash.
 */
export function planDocs(root: string, manager: PackageManager): DocsPlan {
  const rootManifest = readManifest(root, "");
  const directories = ["", ...workspaceDirectories(root)];
  const manifests = directories.map((directory) =>
    directory ? readManifest(root, directory) : rootManifest,
  );
  const versions = new Map<string, string>();
  for (const { name, version } of manifests)
    if (name && version) versions.set(name, version);
  const catalogs = workspaceCatalogs(root);
  const unresolved: string[] = [];
  const packages = directories.map((directory, index) => {
    const manifest = manifests[index];
    return {
      directory,
      name: manifest.name,
      published: !directory || !manifest.private,
      node: supportedNode(manifest.engines?.node),
      ranges: manifest.private
        ? new Map<string, string>()
        : declaredRanges(manifest, versions, catalogs, unresolved),
    };
  });
  const qualifying = packages.filter(({ ranges }) => ranges.size > 0);
  const plan: DocsPlan = {
    readmes: [],
    docsFiles: [],
    errors: [],
    exists: (path) => existsSync(join(root, path)),
  };
  for (const spec of new Set(unresolved))
    plan.errors.push(
      `${spec} names no workspace package version, so the docs-compat block cannot show the range pnpm pack writes.`,
    );
  const shared = sharesLockfile(root);
  const documents = new Map<string, Document | undefined>();
  const locks = new Map(
    qualifying.map(({ directory }) => [
      directory,
      manager === "pnpm"
        ? readLock(root, shared, directory, documents)
        : undefined,
    ]),
  );
  const missing =
    manager === "pnpm"
      ? qualifying.filter(({ directory }) => !locks.get(directory))
      : [];
  if (missing.length) {
    for (const path of new Set(
      missing.map(({ directory }) => lockPath(shared, directory)),
    ))
      plan.errors.push(
        `${path} is missing, and the docs-compat block reads Tested with from it: run pnpm install, then rerun antelopejs-sync.`,
      );
    return plan;
  }
  const standard = rootManifest.antelopeJs?.docs?.standard === true;
  for (const item of packages)
    planPackage(root, plan, locks.get(item.directory), standard, item);
  return plan;
}
