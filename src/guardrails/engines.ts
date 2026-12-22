import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { gt, minVersion, subset, validRange } from "semver";

import { parseManifest, serializeManifest } from "./package.ts";
import { tracked } from "./dependency-ranges-sync.ts";

/** The lowest Node.js version a `engines.node` range admits, none when it is missing or not a range. */
function nodeFloor(range: string | undefined) {
  if (range === undefined || validRange(range) === null) return undefined;
  return minVersion(range) ?? undefined;
}

/** The Node.js releases an AntelopeJS package may support. */
const NODE_RANGE = ">=24";

/** The `engines.node` sync gives a package that declares `range`: `range` itself when it admits no Node.js below {@link NODE_RANGE}, that range otherwise. */
export function supportedNode(range: string | undefined): string {
  return range !== undefined &&
    validRange(range) !== null &&
    subset(range, NODE_RANGE)
    ? range
    : NODE_RANGE;
}

/** The keys of an AntelopeJS package.json that oxfmt sorts after `engines`. */
const AFTER_ENGINES = ["volta", "packageManager", "pnpm", "antelopeJs"];

/** The manifest text with its `engines.node` at {@link supportedNode}, or `current` itself when it already is. A new `engines` goes where oxfmt sorts it, so a formatted manifest stays formatted. */
export function supportedNodeManifest(current: string): string {
  const manifest = parseManifest(current);
  const node = supportedNode(manifest.engines?.node);
  if (node === manifest.engines?.node) return current;
  const engines = { ...manifest.engines, node };
  if (manifest.engines)
    return serializeManifest({ ...manifest, engines }, current);
  const entries = Object.entries(manifest);
  const next = entries.findIndex(([key]) => AFTER_ENGINES.includes(key));
  entries.splice(next === -1 ? entries.length : next, 0, ["engines", engines]);
  return serializeManifest(Object.fromEntries(entries), current);
}

/** The manifest of `name` as installed for the manifest at `folder`: the nearest `node_modules` above it that holds the package. */
function installedEngines(root: string, folder: string, name: string) {
  for (let dir = folder; ; dir = dirname(dir)) {
    const path = join(root, dir, "node_modules", name, "package.json");
    if (existsSync(path)) {
      try {
        return parseManifest(readFileSync(path, "utf8")).engines?.node;
      } catch {
        return undefined;
      }
    }
    if (dir === "." || dir === "") return undefined;
  }
}

/**
 * One line per runtime dependency of a published tracked manifest whose installed `engines.node` floor is above the
 * manifest's own `engines.node` floor, naming both: the package then ships a release that breaks on the Node.js versions
 * it declares. A private manifest, one without `engines.node`, and a dependency that is not installed or declares no
 * `engines.node` are skipped. Empty when every dependency's floor is within the package's.
 */
export function checkEngines(root: string): string {
  return tracked(root)
    .flatMap(({ path, manifest }) => {
      const own = manifest.engines?.node;
      const ownFloor = nodeFloor(own);
      if (manifest.private === true || ownFloor === undefined) return [];
      return Object.keys(manifest.dependencies ?? {}).flatMap((name) => {
        const theirs = installedEngines(root, dirname(path), name);
        const floor = nodeFloor(theirs);
        return floor !== undefined && gt(floor, ownFloor)
          ? [
              `${path}: dependencies["${name}"] needs Node.js ${theirs} (floor ${floor.version}), above this package's engines.node "${own}" (floor ${ownFloor.version}); raise engines.node to admit only Node.js ${floor.version} and up, or keep the older release of ${name}.\n`,
            ]
          : [];
      });
    })
    .join("");
}

/** Whether a tracked manifest declares both `engines.node` and runtime dependencies, so `checkEngines` has a floor to compare. */
export function hasEngines(root: string): boolean {
  return tracked(root).some(
    ({ manifest }) =>
      manifest.engines?.node !== undefined &&
      Object.keys(manifest.dependencies ?? {}).length > 0,
  );
}
