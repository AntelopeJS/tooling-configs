/**
 * An `@antelopejs/*` package ships breaking changes in minor releases, on 0.x
 * and from 1.0 alike, so a range open past the next minor of its floor lets an
 * install resolve a breaking release its dependent was never built against.
 * Every range on one is a tilde, `~0.4.0` on 0.x and `~1.2.0` from 1.0, which
 * stops below that minor. Renovate bumps a tilde to the next minor but can
 * only widen a compound range such as `>=0.4.0 <0.5.0`, so the compound form
 * and a caret fail even where they admit the same releases. A narrower range,
 * such as an exact pin on a release, fails too: `@antelopejs/core` keeps one
 * copy of each interface and refuses to start a module whose range that copy
 * falls outside, so a pin breaks startup at the next patch release. An exact
 * pin on a preview `next` publishes, `X.Y.Z-next.<count>.g<sha>`, passes: the
 * release train turns it into the tilde on `X.Y.Z` at release. A
 * `workspace:^` on a 0.x sibling passes too: pnpm publishes it as a caret
 * that stops below the next minor, and on 0.0.x pins the patch released
 * beside the dependent.
 *
 * @packageDocumentation
 */

import { CATALOG, resolvedRange, type Catalogs } from "./catalogs.ts";

const ANTELOPEJS_SCOPE = "@antelopejs/";

const INTERFACE_PREFIX = `${ANTELOPEJS_SCOPE}interface-`;

/** A linked folder is the copy the dependent builds against, not a release it resolves. */
const LINK_SPEC_PREFIXES = ["file:", "link:"];

/** pnpm replaces a `workspace:` spec with a range on the sibling's version when it publishes the package. */
const WORKSPACE_PREFIX = "workspace:";

/** The `workspace:` spec that publishes as a tilde, on 0.x and from 1.0 alike. */
const TILDE_WORKSPACE_SPEC = "workspace:~";

/** The `workspace:` spec that publishes as a caret, which on 0.x stops below the next minor and on 0.0.x pins the patch. */
const CARET_WORKSPACE_SPEC = "workspace:^";

const CHECKED_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

type Field = (typeof CHECKED_FIELDS)[number];

type Version = readonly [major: number, minor: number, patch: number];

/** The releases a spec admits: from `floor` up to, and not including, `ceiling`. */
interface Bounds {
  floor: Version;
  ceiling: Version;
}

export type PackageManifest = {
  name?: string;
  version?: string;
  private?: boolean;
} & { [field in Field]?: Record<string, string> };

export interface RangeViolation {
  field: Field;
  name: string;
  spec: string;
  /** The version of `name` that sits in the same repository, which the range must admit. */
  local?: string;
  /** The spec to use instead, when a floor can be read from `spec` or `local`. */
  expected?: string;
  /** Set when `spec` admits exactly the releases `expected` does, so the rewrite narrows nothing. */
  sameReleases?: true;
  /** The range a `catalog:` spec resolves to, which the check judges in its place; the fix goes in the catalog. */
  resolved?: string;
}

const VERSION = String.raw`v?(\d+)\.(\d+)\.(\d+)`;

const LEADING_VERSION = new RegExp(String.raw`^(?:>=|[~^=])?\s*${VERSION}`);

const nextMinor = ([major, minor]: Version): Version => [major, minor + 1, 0];

const TILDE = new RegExp(String.raw`^~${VERSION}$`);

/** The first release a caret excludes: the next major from 1.0, the next minor on 0.x, the next patch on 0.0.x. */
function caretCeiling([major, minor, patch]: Version): Version {
  if (major > 0) return [major + 1, 0, 0];
  return minor > 0 ? [0, minor + 1, 0] : [0, 0, patch + 1];
}

/** Each range syntax this check reads, matched whole, with the ceiling it puts on the floor its first three groups hold. */
const RANGE_SYNTAXES: readonly {
  pattern: RegExp;
  ceiling: (floor: Version, match: RegExpExecArray) => Version;
}[] = [
  {
    pattern: new RegExp(
      String.raw`^>=\s*${VERSION}\s+<\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$`,
    ),
    ceiling: (_floor, match) => [
      Number(match[4]),
      Number(match[5] ?? 0),
      Number(match[6] ?? 0),
    ],
  },
  { pattern: TILDE, ceiling: nextMinor },
  { pattern: new RegExp(String.raw`^\^${VERSION}$`), ceiling: caretCeiling },
  {
    pattern: new RegExp(String.raw`^=?${VERSION}$`),
    ceiling: ([major, minor, patch]) => [major, minor, patch + 1],
  },
];

const toVersion = (match: RegExpExecArray): Version => [
  Number(match[1]),
  Number(match[2]),
  Number(match[3]),
];

function readBounds(spec: string): Bounds | undefined {
  for (const { pattern, ceiling } of RANGE_SYNTAXES) {
    const match = pattern.exec(spec);
    if (!match) continue;
    const floor = toVersion(match);
    return { floor, ceiling: ceiling(floor, match) };
  }
  return undefined;
}

/** The lowest release `spec` names, read from its start even when the rest is a shape this check does not read. */
export function readFloor(spec: string): Version | undefined {
  const match = LEADING_VERSION.exec(spec.trim());
  return match ? toVersion(match) : undefined;
}

const formatVersion = ([major, minor, patch]: Version): string =>
  `${major}.${minor}.${patch}`;

function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The range to declare for releases from `floor`: a tilde, on 0.x and from 1.0 alike. */
function tildeRange(floor: Version): string {
  return `~${formatVersion(floor)}`;
}

/** A preview `next` publishes ahead of release `X.Y.Z`: `X.Y.Z-next.<commit count>.g<short sha>`. */
const PREVIEW = /^(\d+)\.(\d+)\.(\d+)-next\.\d+\.g[0-9a-f]+$/u;

/**
 * The release `version` previews, as `[major, minor, patch]`, when it is a preview `next` publishes; `undefined` for
 * any other version or range. A repository tests another one's unreleased change by pinning its preview exactly, and the
 * release train turns that pin into the tilde on the release at release time.
 */
function previewRelease(version: string): Version | undefined {
  const match = PREVIEW.exec(version.trim());
  return match ? toVersion(match) : undefined;
}

/** Whether `version` is a preview `next` publishes, such as `0.5.2-next.926.gdaa3203`. */
export function isPreview(version: string): boolean {
  return previewRelease(version) !== undefined;
}

/** `spec` as the release train publishes it: the tilde on the release an exact preview pin previews, else `spec`. */
export function releasedSpec(spec: string): string {
  const release = previewRelease(spec);
  return release ? tildeRange(release) : spec;
}

/** An exact pin on a preview `next` of a package outside the repository, and the tilde the release train publishes in its place. */
export interface PreviewPin {
  field: Field;
  name: string;
  spec: string;
  /** The release the pin previews, `X.Y.Z`. */
  release: string;
  /** The tilde on `release`. */
  expected: string;
}

/**
 * The exact preview pins of `manifest` on an `@antelopejs/*` package that does not sit in the repository, `local`
 * holding the ones that do. A linked folder and a `workspace:` spec are not pins.
 */
export function previewPins(
  manifest: PackageManifest,
  local: ReadonlyMap<string, string> = new Map(),
): PreviewPin[] {
  return CHECKED_FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {}).flatMap(([name, spec]) => {
      const release = name.startsWith(ANTELOPEJS_SCOPE)
        ? previewRelease(spec)
        : undefined;
      return release === undefined || local.has(name)
        ? []
        : [
            {
              field,
              name,
              spec,
              release: formatVersion(release),
              expected: tildeRange(release),
            },
          ];
    }),
  );
}

/** Whether `bounds` stop at the next minor of their floor and admit `local`, when one is given. */
function isCapped(
  bounds: Bounds | undefined,
  local: Version | undefined,
): boolean {
  if (!bounds) return false;
  const { floor, ceiling } = bounds;
  if (compareVersions(ceiling, nextMinor(floor)) !== 0) return false;
  return (
    local === undefined ||
    (compareVersions(local, floor) >= 0 && compareVersions(local, ceiling) < 0)
  );
}

/**
 * The range to use in place of `spec` on the minor of `newest`, or `undefined` when `spec` already stops below the
 * next minor of its floor and admits `newest`.
 */
export function cappedReplacement(
  spec: string,
  newest: string,
): string | undefined {
  const version = readFloor(newest);
  if (version === undefined || isCapped(readBounds(spec.trim()), version))
    return undefined;
  return tildeRange(version);
}

function isLinkSpec(spec: string): boolean {
  return LINK_SPEC_PREFIXES.some((prefix) => spec.startsWith(prefix));
}

/** The spec pnpm publishes in place of the `workspace:` spec `spec` on a sibling at `local`, without its prerelease or build suffix. */
function publishedSpec(spec: string, local: Version): string {
  const range = spec.slice(WORKSPACE_PREFIX.length);
  const version = formatVersion(local);
  if (range === "*") return version;
  if (range === "^" || range === "~") return `${range}${version}`;
  return range;
}

/** Whether `bounds` admit `version`, when both are known. */
function admits(
  bounds: Bounds | undefined,
  version: Version | undefined,
): boolean {
  return (
    bounds !== undefined &&
    version !== undefined &&
    compareVersions(version, bounds.floor) >= 0 &&
    compareVersions(version, bounds.ceiling) < 0
  );
}

/** The tilde to rewrite a non-workspace spec to, or `undefined` for a range that admits `local` but spans more than its minor, which only a person may narrow. */
function rewrite(
  spec: string,
  bounds: Bounds | undefined,
  capped: boolean,
  local: Version | undefined,
): string | undefined {
  if (!capped && admits(bounds, local)) return undefined;
  const floor =
    (capped ? bounds?.floor : local) ?? bounds?.floor ?? readFloor(spec);
  return floor && tildeRange(floor);
}

/** The tilde on a sibling at a prerelease, its suffix kept so the range admits it, or `undefined` for a release. */
function prereleaseTilde(local: string | undefined): string | undefined {
  const version = local?.trim().split("+")[0];
  return version && /^\d+\.\d+\.\d+-./.test(version)
    ? `~${version}`
    : undefined;
}

/**
 * The violation of one `@antelopejs/*` entry, if any. A `workspace:` spec is
 * judged as pnpm publishes it, and skipped in a private manifest, which is
 * never published, or when the sibling's version is not known. An exact pin
 * on a preview of a package outside the repository passes: the release train
 * publishes it as a tilde. A `workspace:^` on a 0.x sibling passes, since its
 * caret stops below the next minor and on 0.0.x pins the patch the dependent
 * is released with; Renovate never bumps a `workspace:` spec. A range on a
 * sibling at a prerelease must be the tilde on that prerelease, suffix kept,
 * since a tilde on its release does not admit it. Otherwise only
 * a tilde on the minor of its floor passes, so
 * `sameReleases` marks a compound range or a caret that `expected` replaces
 * without changing which releases it admits.
 */
function checkEntry(
  manifest: PackageManifest,
  field: Field,
  [name, spec]: [string, string],
  local: string | undefined,
): RangeViolation | undefined {
  if (local === undefined && isPreview(spec)) return undefined;
  const workspace = spec.startsWith(WORKSPACE_PREFIX);
  const localVersion = local === undefined ? undefined : readFloor(local);
  let published = spec;
  if (workspace) {
    if (manifest.private === true || localVersion === undefined)
      return undefined;
    published = publishedSpec(spec, localVersion);
  }
  const prerelease = workspace ? undefined : prereleaseTilde(local);
  if (prerelease !== undefined)
    return spec.trim() === prerelease
      ? undefined
      : { field, name, spec, local, expected: prerelease };
  const bounds = readBounds(published.trim());
  const capped = isCapped(bounds, localVersion);
  if (capped && TILDE.test(published.trim())) return undefined;
  if (
    spec === CARET_WORKSPACE_SPEC &&
    bounds &&
    compareVersions(bounds.ceiling, nextMinor(bounds.floor)) <= 0
  )
    return undefined;
  const expected = workspace
    ? TILDE_WORKSPACE_SPEC
    : rewrite(published, bounds, capped, localVersion);
  const sameReleases = !workspace && capped;
  return {
    field,
    name,
    spec,
    ...(local !== undefined && { local }),
    ...(expected && { expected }),
    ...(sameReleases && { sameReleases }),
  };
}

/** Whether `manifest` declares an `@antelopejs/*` package in a field this check reads. */
export function declaresAntelopePackage(manifest: PackageManifest): boolean {
  return CHECKED_FIELDS.some((field) =>
    Object.keys(manifest[field] ?? {}).some((name) =>
      name.startsWith(ANTELOPEJS_SCOPE),
    ),
  );
}

/**
 * The version of each named package among `manifests`, the packages that sit
 * in the same repository. A name tracked at two versions, such as a test
 * fixture that copies a real package's name, has no one local version and is
 * left out.
 */
export function localVersions(
  manifests: Iterable<PackageManifest>,
): Map<string, string> {
  const versions = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const { name, version } of manifests) {
    if (!name || !version) continue;
    const seen = versions.get(name);
    if (seen !== undefined && seen !== version) ambiguous.add(name);
    versions.set(name, version);
  }
  for (const name of ambiguous) versions.delete(name);
  return versions;
}

/**
 * The `@antelopejs/*` ranges of `manifest` that are not a tilde on the minor of
 * their floor. `localVersions` holds the versions of the packages that sit
 * in the same repository: a range on one of them must also admit that
 * version, which then decides the minor to stop below. `catalogs`, when
 * given, holds the workspace catalogs: a `catalog:` spec is judged as the
 * range its entry gives, and skipped when it has none.
 */
export function checkDependencyRanges(
  manifest: PackageManifest,
  localVersions: ReadonlyMap<string, string> = new Map(),
  catalogs?: Catalogs,
): RangeViolation[] {
  const violations: RangeViolation[] = [];
  for (const field of CHECKED_FIELDS) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (!name.startsWith(ANTELOPEJS_SCOPE) || isLinkSpec(spec)) continue;
      const resolved =
        catalogs && spec.startsWith(CATALOG)
          ? resolvedRange(catalogs, name, spec)
          : spec;
      const violation =
        resolved === undefined
          ? undefined
          : checkEntry(
              manifest,
              field,
              [name, resolved],
              localVersions.get(name),
            );
      if (violation)
        violations.push(
          resolved === spec ? violation : { ...violation, spec, resolved },
        );
    }
  }
  return violations;
}

/** `manifest` with each `catalog:` spec of an `@antelopejs/*` package replaced by the range its entry gives; one with no entry stays. */
export function withCatalogRanges(
  manifest: PackageManifest,
  catalogs: Catalogs,
): PackageManifest {
  const resolved = { ...manifest };
  for (const field of CHECKED_FIELDS)
    if (manifest[field] !== undefined)
      resolved[field] = Object.fromEntries(
        Object.entries(manifest[field]).map(([name, spec]) => [
          name,
          name.startsWith(ANTELOPEJS_SCOPE) && spec.startsWith(CATALOG)
            ? (resolvedRange(catalogs, name, spec) ?? spec)
            : spec,
        ]),
      );
  return resolved;
}

/** How a finding names a declared `spec`: with the range its catalog entry gives when `resolved` is another text. */
export function declaredSpec(spec: string, resolved: string): string {
  return resolved === spec
    ? `"${spec}"`
    : `"${spec}", whose catalog entry is "${resolved}"`;
}

/** An `@antelopejs/interface-*` range a manifest declares in a field this check reads. */
export interface InterfaceRange {
  field: Field;
  name: string;
  spec: string;
}

/**
 * The `@antelopejs/interface-*` ranges of `manifest` that resolve from the registry: neither a linked folder nor a
 * `workspace:` sibling.
 */
export function interfaceRanges(manifest: PackageManifest): InterfaceRange[] {
  return CHECKED_FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(
        ([name, spec]) =>
          name.startsWith(INTERFACE_PREFIX) &&
          !isLinkSpec(spec) &&
          !spec.startsWith(WORKSPACE_PREFIX),
      )
      .map(([name, spec]) => ({ field, name, spec })),
  );
}

export function describeViolation(violation: RangeViolation): string {
  const { field, name, spec, local, expected, resolved = spec } = violation;
  const declared = declaredSpec(spec, resolved);
  const holds =
    local === undefined
      ? ""
      : ` and admit ${local}, the version in this repository`;
  const fix = expected ? `use "${expected}"` : "declare it as ~<floor>";
  return `${field}["${name}"] is ${declared}: AntelopeJS packages ship breaking changes in minor releases and Renovate bumps only a tilde, so it must be a tilde on the minor of its floor${holds} or pin a preview exactly, such as "0.5.2-next.926.gdaa3203"; ${fix}`;
}
