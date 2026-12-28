import { satisfies, validRange } from "semver";

/** Whether an npm range admits a release, as npm decides it: a prerelease only where the range names one, a partial version such as `^1` or `~0.4` as its whole span, and a hyphen range inclusive. A range npm cannot read, such as a tag or `workspace:*`, admits everything. */
export function admits(range: string, release: string): boolean {
  return validRange(range) === null || satisfies(release, range);
}

/** Whether a version in use, such as a `packageManager` pin, falls in a range by precedence alone: `10.18.0-rc.0` is past `>=10.17.0`, though npm would not install it for that range. */
export function covers(range: string, version: string): boolean {
  return satisfies(version, range, { includePrerelease: true });
}
