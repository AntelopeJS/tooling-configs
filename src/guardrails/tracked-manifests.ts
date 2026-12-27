import { readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";

import { FIXTURE_PATTERNS, trackedManifests } from "./files.ts";
import { type Manifest, parseManifest } from "./package.ts";

/** A `package.json` git tracks: its path, its text and what it declares. */
export interface TrackedManifest {
  path: string;
  text: string;
  manifest: Manifest;
}

/** Each tracked manifest outside a fixtures folder that parses: test data, JSON or not, is not a package this repository releases. */
export function tracked(root: string): TrackedManifest[] {
  return trackedManifests(root).flatMap((path) => {
    if (FIXTURE_PATTERNS.some((pattern) => matchesGlob(path, pattern)))
      return [];
    try {
      const text = readFileSync(join(root, path), "utf8");
      return [{ path, text, manifest: parseManifest(text) }];
    } catch {
      return [];
    }
  });
}
