import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  gtr,
  minVersion,
  prerelease,
  Range,
  satisfies,
  valid,
  validRange,
} from "semver";

import {
  cappedReplacement,
  checkDependencyRanges,
  declaredSpec,
  declaresAntelopePackage,
  describeViolation,
  type InterfaceRange,
  interfaceRanges,
  localVersions,
  type PackageManifest,
  type PreviewPin,
  previewPins,
  type RangeViolation,
  releasedSpec,
  withCatalogRanges,
} from "./dependency-ranges.ts";
import {
  type MovedRange,
  moveSourceVersions,
} from "./config-source-versions.ts";
import { type Catalogs, workspaceCatalogs } from "./catalogs.ts";
import { trackedNamed } from "./files.ts";
import { type FrozenLockRoot, frozenLockRoots } from "./frozen-lockfiles.ts";
import { packageManager, serializeManifest } from "./package.ts";
import { DMS_PACKAGES } from "./docs-modules.ts";
import {
  type ImplementingRelease,
  implementingRelease,
  packument,
  publishedVersion,
} from "./registry.ts";
import { PROJECT_CONFIG } from "./module-peers.ts";
import { runPnpm } from "./run-pnpm.ts";
import { tracked, type TrackedManifest } from "./tracked-manifests.ts";

/** The manifests whose ranges moved, a note per moved range, and why the lockfile could not follow. */
export interface RangeMoves {
  paths: string[];
  notes: string[];
  errors: string[];
}

function movedNote(path: string, violation: RangeViolation): string {
  const { field, name, spec, expected, local } = violation;
  const why =
    local === undefined
      ? "the same releases in the form Renovate bumps"
      : "the range of the version this repository holds";
  const verb = local === undefined ? "rewrote" : "moved";
  return `${path}: ${verb} ${field}["${name}"] from "${spec}" to "${expected}", ${why}.`;
}

/** An exact pin on a preview `next` whose release the registry now lists, and the tilde to use in its place. */
export interface ShippedPreview extends PreviewPin {
  path: string;
  /** `spec` as a finding names it, with the `catalog:` spec whose entry gives it. */
  declared: string;
}

function shippedNote({
  path,
  field,
  name,
  spec,
  release,
  expected,
}: ShippedPreview): string {
  return `${path}: rewrote ${field}["${name}"] from the preview "${spec}" to "${expected}", since ${release} is released.`;
}

/**
 * Each exact `-next` preview pin in a tracked manifest on an `@antelopejs/*` package outside this repository whose
 * release the registry lists as published, or a later patch of it: the pin was left behind after the stable release
 * shipped. `catalogs`, when given, resolves a `catalog:` spec to the pin its entry holds, which sync cannot rewrite in
 * the manifest. A package the registry cannot be read for is skipped, so an outage reports nothing.
 */
export async function shippedPreviews(
  root: string,
  catalogs: Catalogs = new Map(),
): Promise<ShippedPreview[]> {
  const manifests = tracked(root);
  const versions = localVersions(manifests.map(({ manifest }) => manifest));
  const pins = manifests.flatMap(({ path, manifest }) =>
    previewPins(withCatalogRanges(manifest, catalogs), versions).map((pin) => ({
      path,
      declared: declaredText(manifest, pin),
      ...pin,
    })),
  );
  const names = [...new Set(pins.map(({ name }) => name))];
  const published = new Map(
    await Promise.all(
      names.map(async (name) => {
        const read = await packument(name);
        return [name, read ? [...read.releases.keys()] : []] as const;
      }),
    ),
  );
  return pins.filter(({ name, release }) =>
    (published.get(name) ?? []).some((version) => releases(version, release)),
  );
}

/** Whether `version` is a stable release of the same minor as `release` and not before it. */
function releases(version: string, release: string): boolean {
  return (
    valid(version) !== null &&
    prerelease(version) === null &&
    satisfies(version, `~${release}`)
  );
}

/** How a finding names the resolved range `found` of `manifest`, which declares it itself or through a catalog. */
function declaredText(
  manifest: PackageManifest,
  found: InterfaceRange,
): string {
  const { field, name, spec } = found;
  const declared = new Map(Object.entries(manifest[field] ?? {})).get(name);
  return declaredSpec(declared ?? spec, spec);
}

/** The folders below the root that pnpm installs from their own lockfile and that hold a manifest of `moved`: a manifest counts for the deepest such folder around it. */
function nestedLockRoots(
  root: string,
  moved: ReadonlyMap<string, { before: string; after: string }>,
): FrozenLockRoot[] {
  const deepestFirst = frozenLockRoots(root).toSorted(
    (a, b) => b.folder.length - a.folder.length,
  );
  const owners = new Set(
    [...moved.keys()].map((path) =>
      deepestFirst.find(({ folder }) => within(folder, path)),
    ),
  );
  return deepestFirst.filter(
    (found) => found.folder !== "." && owners.has(found),
  );
}

/** A function that puts the file at `path` back as it is now, absent when there is none. */
function snapshot(path: string): () => void {
  const before = existsSync(path) ? readFileSync(path) : undefined;
  return () => {
    if (before === undefined) rmSync(path, { force: true });
    else writeFileSync(path, before);
  };
}

/** Relocks the root, then each nested lockfile that holds a moved manifest. Returns the relock failure, after which the moved manifests and every lockfile are back as they were so the next sync moves them again. */
function writeAndRelock(
  root: string,
  manifests: readonly TrackedManifest[],
  moved: ReadonlyMap<string, { before: string; after: string }>,
): string | undefined {
  const rootManifest = manifests.find(({ path }) => path === "package.json");
  const manager = packageManager(rootManifest?.manifest ?? {});
  if (manager !== "pnpm")
    return `${manager} is not pnpm, so sync cannot relock them.`;
  const lockRoots = [
    { folder: ".", workspace: true },
    ...nestedLockRoots(root, moved),
  ];
  const restores = [
    ...moved.keys(),
    ...lockRoots.map(({ folder }) => join(folder, "pnpm-lock.yaml")),
  ].map((path) => snapshot(join(root, path)));
  for (const [path, { after }] of moved) writeFileSync(join(root, path), after);
  for (const { folder, workspace } of lockRoots) {
    const failure = runPnpm(join(root, folder), [
      "install",
      "--lockfile-only",
      ...(workspace ? [] : ["--ignore-workspace"]),
    ]);
    if (failure === undefined) continue;
    for (const restore of restores) restore();
    return failure;
  }
  return undefined;
}

/** Whether `path` sits in `folder`, where `.` holds every path. */
export function within(folder: string, path: string): boolean {
  return folder === "." || path.startsWith(`${folder}/`);
}

/**
 * Adds to `moved` each tracked `antelope.config.ts` under a moved manifest whose package source names a package at
 * the range that manifest moved, set to the range it moved to: a playground loads the release its module is built
 * against, and a check such as `check-dms-versions` fails when the two ranges differ. The deepest manifest decides.
 */
function followInConfigs(
  root: string,
  ranges: ReadonlyMap<string, MovedRange[]>,
  moved: Map<string, { before: string; after: string }>,
  moves: RangeMoves,
): void {
  const owners = [...ranges.keys()].toSorted((a, b) => b.length - a.length);
  for (const path of trackedNamed(root, PROJECT_CONFIG)) {
    const before = readFileSync(join(root, path), "utf8");
    const after = owners
      .filter((owner) => within(owner, path))
      .reduce(
        (text, owner) => moveSourceVersions(text, ranges.get(owner) ?? []),
        before,
      );
    if (after === before) continue;
    moved.set(path, { before, after });
    moves.paths.push(path);
    moves.notes.push(
      `${path}: moved the version of its package sources to the range their manifest moved to.`,
    );
  }
}

/**
 * Moves each tracked manifest's range on a package that sits in this
 * repository to the range `checkDependencyRanges` expects, and rewrites a
 * range on any package that admits exactly the releases of its tilde, such as
 * `>=0.4.0 <0.5.0`, to that tilde, since Renovate can only widen the compound
 * form. It then relocks the root and each nested lockfile that holds a moved
 * manifest, or leaves every file as it was when a relock fails. A minor release of a package in this repository otherwise leaves its
 * dependents' ranges below the new version and fails the
 * `dependency:ranges` check on the release commit. It runs
 * before the rest of sync, which then plans the docs-compat READMEs from the
 * moved ranges and the new lockfile. `check` reports the moves without
 * writing. A package source in an `antelope.config.ts` under a moved manifest
 * that names the range it moved from follows it, so the check that holds the
 * two equal still passes.
 */
export function moveDependencyRanges(
  root: string,
  check: boolean,
  shipped: readonly ShippedPreview[] = [],
): RangeMoves {
  const manifests = tracked(root);
  const versions = localVersions(manifests.map(({ manifest }) => manifest));
  const catalogs = workspaceCatalogs(root);
  const moves: RangeMoves = { paths: [], notes: [], errors: [] };
  const moved = new Map<string, { before: string; after: string }>();
  const ranges = new Map<string, MovedRange[]>();
  for (const { path, text, manifest } of manifests) {
    const fixes = checkDependencyRanges(manifest, versions, catalogs).filter(
      (violation) =>
        violation.expected !== undefined &&
        violation.resolved === undefined &&
        (violation.local !== undefined || violation.sameReleases === true),
    );
    const stale = shipped.filter((pin) => pin.path === path);
    if (!fixes.length && !stale.length) continue;
    const folder = dirname(path);
    for (const { field, name, spec, expected } of [...fixes, ...stale]) {
      const dependencies = manifest[field];
      if (dependencies && expected) dependencies[name] = expected;
      if (expected)
        ranges.set(folder, [
          ...(ranges.get(folder) ?? []),
          { name, before: spec, after: expected },
        ]);
    }
    moved.set(path, { before: text, after: serializeManifest(manifest, text) });
    moves.paths.push(path);
    moves.notes.push(
      ...fixes.map((fix) => movedNote(path, fix)),
      ...stale.map((pin) => shippedNote(pin)),
    );
  }
  if (ranges.size) followInConfigs(root, ranges, moved, moves);
  if (check || !moved.size) return moves;
  const failure = writeAndRelock(root, manifests, moved);
  if (failure !== undefined)
    moves.errors.push(
      `Left the dependency ranges in ${moves.paths.join(", ")} unmoved: the lockfile could not follow them. ${failure}`,
    );
  return moves;
}

/** Whether a tracked manifest declares an `@antelopejs/*` package, so `checkRepositoryRanges` has a range to read. */
export function hasDependencyRanges(root: string): boolean {
  return tracked(root).some(({ manifest }) =>
    declaresAntelopePackage(manifest),
  );
}

/** A capped `@antelopejs/interface-*` range on a package outside this repository, which the newest release on the registry must not outgrow. */
interface PublishedRange extends InterfaceRange {
  path: string;
  /** `spec` as a finding names it, with the `catalog:` spec whose entry gives it. */
  declared: string;
}

/** Why a published range cannot start beside a release, and the range to use instead. */
interface StaleFinding {
  reason: string;
  expected: string;
}

function belowNewest(
  spec: string,
  version: string | undefined,
): StaleFinding | undefined {
  if (
    version === undefined ||
    valid(version) === null ||
    prerelease(version) !== null ||
    !gtr(version, spec)
  )
    return undefined;
  const expected = cappedReplacement(spec, version);
  return expected === undefined
    ? undefined
    : {
        reason: `which stops below ${version}, its newest published version`,
        expected,
      };
}

/** The lowest release `range` admits, without the prerelease suffix a floor such as `^0.10.0-rc.1` carries. */
function stableFloor(range: string): string | undefined {
  const floor = minVersion(range);
  return floor === null
    ? undefined
    : `${floor.major}.${floor.minor}.${floor.patch}`;
}

/** Whether one release admitted by `a` is also admitted by `b`, counting releases only, as an install resolves them. */
function sharesRelease(a: string, b: string): boolean {
  return new Range(a).set.some((left) =>
    new Range(b).set.some((right) => {
      const both = [...left, ...right].join(" ");
      const floor = stableFloor(both);
      return floor !== undefined && satisfies(floor, both);
    }),
  );
}

/** A stable DMS release that implements an interface, and the range it declares on that interface. */
interface Implementation {
  release: ImplementingRelease;
  range: string;
}

/** The implementation of `name` in each of `releases` that is not a prerelease and declares a range semver reads. */
function implementations(
  name: string,
  releases: readonly ImplementingRelease[],
): Implementation[] {
  return releases.flatMap((release) => {
    const range = release.implements.get(name);
    return range === undefined ||
      prerelease(release.version) !== null ||
      validRange(range) === null
      ? []
      : [{ release, range }];
  });
}

function outsideImplemented(
  spec: string,
  { release, range }: Implementation,
): StaleFinding | undefined {
  if (sharesRelease(spec, range)) return undefined;
  const floor = stableFloor(range);
  const expected =
    floor === undefined ? undefined : cappedReplacement(spec, floor);
  return expected === undefined
    ? undefined
    : {
        reason: `which excludes "${range}", the range ${release.name} ${release.version}, its newest release, implements it on`,
        expected,
      };
}

/** The newest release of each DMS package outside this repository that could be read, and whether every published one could. */
async function dmsReleases(
  local: ReadonlySet<string>,
): Promise<{ releases: ImplementingRelease[]; complete: boolean }> {
  const reads = await Promise.all(
    DMS_PACKAGES.filter((name) => !local.has(name)).map(implementingRelease),
  );
  return {
    releases: reads.filter(
      (read) => read !== undefined && read !== "unpublished",
    ),
    complete: !reads.includes(undefined),
  };
}

/**
 * One line per range among `ranges` that shares no release with the range the newest release of a DMS package outside
 * `local` implements its interface on, since a project loads the interface version that release is built against. An
 * interface no such release implements is held instead to the `latest` dist-tag of its package: one line when every
 * release the range admits sits below it, and only when every published DMS release could be read, since an unread one
 * may implement it. An exact pin on a preview is judged as the capped range on its release, the range the release train
 * publishes in its place. A line that gives the fix an earlier one gave is skipped. A package whose release cannot be read,
 * or whose `latest` is a prerelease, is skipped, so a registry outage leaves only the cap rule deciding the step.
 */
async function staleRanges(
  ranges: readonly PublishedRange[],
  local: ReadonlySet<string>,
): Promise<string[]> {
  if (!ranges.length) return [];
  const names = [...new Set(ranges.map(({ name }) => name))];
  const [newest, { releases, complete }] = await Promise.all([
    Promise.all(
      names.map(async (name) => [name, await publishedVersion(name)] as const),
    ).then((entries) => new Map(entries)),
    dmsReleases(local),
  ]);
  return ranges.flatMap(({ path, field, name, spec, declared }) => {
    const released = releasedSpec(spec);
    if (validRange(released) === null) return [];
    const implemented = implementations(name, releases);
    const findings = (
      implemented.length
        ? implemented.map((implementation) =>
            outsideImplemented(released, implementation),
          )
        : complete
          ? [belowNewest(released, newest.get(name))]
          : []
    ).filter((finding) => finding !== undefined);
    return findings
      .filter(
        ({ expected }, index) =>
          findings.findIndex((finding) => finding.expected === expected) ===
          index,
      )
      .map(
        ({ reason, expected }) =>
          `${path}: ${field}["${name}"] is ${declared}, ${reason}, and @antelopejs/core loads one copy of each interface; use "${expected}"\n`,
      );
  });
}

/**
 * Each `@antelopejs/*` range in a tracked manifest that does not stop below the next minor, and each capped
 * `@antelopejs/interface-*` range on a package outside this repository that the newest DMS release implementing it, or
 * else its newest published release, does not admit, one line each; empty when every range passes.
 */
export async function checkRepositoryRanges(root: string): Promise<string> {
  const catalogs = workspaceCatalogs(root);
  const stale = (await shippedPreviews(root, catalogs)).map(
    ({ path, field, name, declared, release, expected }) =>
      `${path}: ${field}["${name}"] is the preview ${declared}, but ${release} is released; use "${expected}"\n`,
  );
  const manifests = tracked(root);
  const versions = localVersions(manifests.map(({ manifest }) => manifest));
  const capped: string[] = [];
  const published: PublishedRange[] = [];
  for (const { path, manifest } of manifests) {
    const violations = checkDependencyRanges(manifest, versions, catalogs);
    capped.push(
      ...violations.map(
        (violation) => `${path}: ${describeViolation(violation)}\n`,
      ),
    );
    published.push(
      ...interfaceRanges(withCatalogRanges(manifest, catalogs))
        .filter(
          ({ field, name }) =>
            !versions.has(name) &&
            !violations.some(
              (violation) =>
                violation.field === field && violation.name === name,
            ),
        )
        .map((range) => ({
          path,
          declared: declaredText(manifest, range),
          ...range,
        })),
    );
  }
  const local = new Set(
    manifests.flatMap(({ manifest: { name } }) => (name ? [name] : [])),
  );
  return [...capped, ...stale, ...(await staleRanges(published, local))].join(
    "",
  );
}
