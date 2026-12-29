import assert from "node:assert/strict";
import type { TestContext } from "node:test";

import { parseManifest } from "../package.ts";
import { bin, put, read, testRepo } from "./test-repo.ts";

/** The release age sync writes, so pnpm installs no release published less than a day ago except AntelopeJS's own. */
export const RELEASE_AGE = {
  minimumReleaseAge: 1440,
  minimumReleaseAgeExclude: ["@antelopejs/*"],
};

export const RELEASE_AGE_YAML =
  'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@antelopejs/*"\n';

export function pinnedRepo(
  t: TestContext,
  packageManager: string | undefined,
): string {
  const root = testRepo(t);
  const manifest = parseManifest(read(root, "package.json"));
  put(
    root,
    "package.json",
    `${JSON.stringify({ ...manifest, packageManager }, null, 2)}\n`,
  );
  return root;
}

export function synced(root: string, args: string[] = []): void {
  const result = bin(root, "sync", args);
  assert.equal(result.status, 0, result.stderr + result.stdout);
}

export function syncedClean(root: string, args: string[] = []): void {
  synced(root, args);
  const check = bin(root, "sync", [...args, "--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
}
