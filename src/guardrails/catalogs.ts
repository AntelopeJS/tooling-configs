import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  type Document,
  type Node,
} from "yaml";

/** The protocol of a spec that takes its range from a catalog of the workspace. */
export const CATALOG = "catalog:";

/** Each catalog the workspace declares, by name, with the range it gives each package; `catalog` is the one named `default`. */
export type Catalogs = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** The scalar keys of the mapping `node` holds, each with its value node, following YAML aliases and `<<` merge keys; a key the mapping sets itself comes after the merged one it overrides. */
function mapPairs(
  document: Document,
  node: Node | null,
  seen: ReadonlySet<Node> = new Set(),
): [string, unknown][] {
  const map = isAlias(node) ? node.resolve(document) : node;
  if (!isMap(map) || seen.has(map)) return [];
  const within = new Set([...seen, map]);
  const merged: [string, unknown][] = [];
  const own: [string, unknown][] = [];
  for (const { key, value } of map.items) {
    if (!isScalar(key)) continue;
    if (key.value !== "<<") {
      own.push([
        String(key.value),
        isAlias(value) ? value.resolve(document) : value,
      ]);
      continue;
    }
    const merge = isAlias(value) ? value.resolve(document) : value;
    const sources = isSeq(merge) ? [...merge.items].reverse() : [merge];
    for (const source of sources)
      if (isNode(source)) merged.push(...mapPairs(document, source, within));
  }
  return [...merged, ...own];
}

/** The scalar keys of the mapping at `path`, each with its value node. */
function mapEntries(document: Document, path: string[]): [string, unknown][] {
  let pairs = mapPairs(document, document.contents);
  for (const key of path) {
    const value = new Map(pairs).get(key);
    pairs = isNode(value) ? mapPairs(document, value) : [];
  }
  return pairs;
}

/** The package names of the catalog at `path`, each with its range. */
function catalogEntries(
  document: Document,
  path: string[],
): [string, string][] {
  return mapEntries(document, path).flatMap(([name, value]) =>
    isScalar(value) ? [[name, String(value.value)]] : [],
  );
}

/** The document that declares the workspace's catalogs and the paths in it that hold `catalog` and `catalogs`: pnpm's `pnpm-workspace.yaml`, else Bun's root package.json, under `workspaces` or at its top level. */
interface CatalogSource {
  document: Document;
  prefixes: string[][];
}

function catalogSource(root: string): CatalogSource {
  const pnpm = join(root, "pnpm-workspace.yaml");
  if (existsSync(pnpm))
    return {
      document: parseDocument(readFileSync(pnpm, "utf8")),
      prefixes: [[]],
    };
  const manifest = join(root, "package.json");
  return {
    document: parseDocument(
      existsSync(manifest) ? readFileSync(manifest, "utf8") : "{}",
    ),
    prefixes: [["workspaces"], []],
  };
}

/** The catalogs of the workspace at `root`. */
export function workspaceCatalogs(root: string): Catalogs {
  const { document, prefixes } = catalogSource(root);
  const catalogs = new Map<string, ReadonlyMap<string, string>>();
  const add = (name: string, path: string[]) =>
    catalogs.set(
      name,
      new Map([
        ...(catalogs.get(name) ?? []),
        ...catalogEntries(document, path),
      ]),
    );
  for (const prefix of prefixes) {
    add("default", [...prefix, "catalog"]);
    for (const [name] of mapEntries(document, [...prefix, "catalogs"]))
      add(name, [...prefix, "catalogs", name]);
  }
  return catalogs;
}

/** The range `spec` installs `name` at: `spec` itself, its catalog entry for a `catalog:` spec, or undefined for another protocol or a path. */
export function resolvedRange(
  catalogs: Catalogs,
  name: string,
  spec: string,
): string | undefined {
  if (spec.startsWith(CATALOG))
    return catalogs.get(spec.slice(CATALOG.length) || "default")?.get(name);
  return /[:/]/.test(spec) ? undefined : spec;
}
