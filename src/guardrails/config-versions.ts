import { dirname, matchesGlob } from "node:path";
import { intersects, validRange } from "semver";

import { resolvedRange, workspaceCatalogs } from "./catalogs.ts";
import { within } from "./dependency-ranges-sync.ts";
import { FIXTURE_PATTERNS, trackedNamed } from "./files.ts";
import { isGitCheckout } from "./git-identity.ts";
import { configModules, PROJECT_CONFIG } from "./module-peers.ts";
import { tracked } from "./tracked-manifests.ts";

/** The fields that declare a range, those that install a release before the peers a dependent installs. */
const DECLARING_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** Each tracked `antelope.config.ts` outside a fixtures folder; none outside a git checkout. */
export function projectConfigs(root: string): string[] {
  if (!isGitCheckout(root)) return [];
  return trackedNamed(root, PROJECT_CONFIG).filter(
    (path) => !FIXTURE_PATTERNS.some((pattern) => matchesGlob(path, pattern)),
  );
}

/**
 * One line per package source of a tracked `antelope.config.ts` whose version shares no release with the range the
 * nearest `package.json` at or above the config that declares the package gives it: the project then runs a release the
 * module is not built against. A preview counts as a release of its place in the order, so `1.8.16-next.2` is in `~1.8.15`. A dist-tag, a package no such manifest declares, a range of another protocol, such as
 * `workspace:`, and a source {@link configModules} cannot read are skipped.
 */
export function checkConfigVersions(root: string): string {
  const catalogs = workspaceCatalogs(root);
  const declarations = tracked(root)
    .toSorted((a, b) => b.path.length - a.path.length)
    .flatMap(({ path, manifest }) =>
      DECLARING_FIELDS.flatMap((field) =>
        Object.entries(manifest[field] ?? {}).map(([name, spec]) => ({
          path,
          field,
          name,
          spec,
        })),
      ),
    );
  let failure = "";
  for (const config of projectConfigs(root))
    for (const { name, pick } of configModules(root, config).modules) {
      const declared = declarations.find(
        (declaration) =>
          declaration.name === name &&
          within(dirname(declaration.path), config),
      );
      if (declared === undefined) continue;
      const range = resolvedRange(catalogs, name, declared.spec);
      if (
        range === undefined ||
        validRange(range) === null ||
        validRange(pick) === null ||
        intersects(pick, range, { includePrerelease: true })
      )
        continue;
      failure += `${config}: "${pick}" loads "${name}" outside "${range}", the range ${declared.path} declares in ${declared.field}. Set the source to a version in that range.\n`;
    }
  return failure;
}
