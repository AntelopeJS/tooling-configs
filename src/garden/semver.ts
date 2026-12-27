import { satisfies, validRange } from "semver";

/** Whether an npm range admits a release, as npm decides it: a prerelease only where the range names one, a partial version such as `^1` or `~0.4` as its whole span, and a hyphen range inclusive. A range npm cannot read, such as a tag or `workspace:*`, admits everything. */
export function admits(range: string, release: string): boolean {
  return validRange(range) === null || satisfies(release, range);
}
