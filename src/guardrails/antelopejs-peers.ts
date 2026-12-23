import { join } from "node:path";
import { validRange } from "semver";
import type { YAMLMap } from "yaml";

import { Unreadable, keys, mapping, scalar } from "./lockfile-reading.ts";
import { admits, resolvedVersion } from "./module-peers.ts";
import {
  DEV_FIELDS,
  RUNTIME_FIELDS,
  edges,
  lockfileDocuments,
  packageKey,
  pnpmLockfiles,
  reached,
  withoutPeers,
} from "./singleton-packages.ts";

const ANTELOPEJS = /^@antelopejs\//u;

/** Where a failure is named: the lockfile, and the importer when it is not the root one. */
const where = (file: string, importer: string): string =>
  importer === "." ? file : `${file} importer "${importer}"`;

function importerReport(
  file: string,
  document: YAMLMap,
  importer: string,
): string {
  const packages = mapping(document, "packages");
  const snapshots = mapping(document, "snapshots");
  const root = mapping(mapping(document, "importers"), importer) ?? document;
  const direct = edges(root, [...RUNTIME_FIELDS, ...DEV_FIELDS]);
  const failures = [...reached(snapshots, direct)].flatMap((key) => {
    const declaring = packageKey(key);
    if (declaring === undefined || !ANTELOPEJS.test(declaring.name)) return [];
    const by = `${declaring.name}@${declaring.version}`;
    const ranges = mapping(mapping(packages, by), "peerDependencies");
    return edges(mapping(snapshots, key), RUNTIME_FIELDS).flatMap(
      ([peer, reference]) => {
        const range = scalar(ranges, peer);
        const at = resolvedVersion(packages, peer, withoutPeers(reference));
        return range === undefined ||
          at === undefined ||
          validRange(range) === null ||
          admits(range, at, false)
          ? []
          : [
              `${where(file, importer)} locks "${peer}" at ${at}, outside "${range}", the range ${by} declares in peerDependencies. Declare ${peer} at a version in that range in package.json, or move ${declaring.name} to a release that lists ${at}.\n`,
            ];
      },
    );
  });
  return [...new Set(failures)].join("");
}

/**
 * Fails when a `pnpm-lock.yaml` of the repository resolves a peer of an `@antelopejs/*` package outside the range the
 * package's lockfile entry records under `peerDependencies`, whether or not an importer declares the package or the peer:
 * pnpm installs it with a warning, and npm refuses the same tree with ERESOLVE. A peer that is a workspace package is left
 * alone, since the lockfile does not record its version. Ranges are read as `lockfile:module-peers` reads them. Reads the
 * lockfiles only: it spawns no package manager, writes no file and fetches nothing. Returns what failed, empty when every
 * such peer is inside its range.
 */
export function checkAntelopejsPeers(root: string): string {
  return pnpmLockfiles(root)
    .map((file) => {
      try {
        return lockfileDocuments(join(root, file))
          .flatMap((document) => {
            const importers = mapping(document, "importers");
            return (importers ? keys(importers) : ["."]).map((importer) =>
              importerReport(file, document, importer),
            );
          })
          .join("");
      } catch (error) {
        if (error instanceof Unreadable)
          return `${file}: could not read it as a lockfile version this check knows.\n`;
        throw error;
      }
    })
    .join("");
}
