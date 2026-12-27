import { existsSync, readFileSync } from "node:fs";
import { dirname, join, matchesGlob, posix } from "node:path";

import { type Document, isScalar, isSeq, parseDocument } from "yaml";

import { FIXTURE_PATTERNS, trackedManifests } from "./files.ts";
import { type Manifest, parseManifest } from "./package.ts";
import type { Quote } from "./prettier-quote.ts";

/** Adds each of `entries` the `packages` list of `document` lacks, in order, after `"."` in a list whose key is empty. Returns whether it changed `document`. */
export function listPackages(
  document: Document,
  entries: string[] | undefined,
  quote: Quote,
): boolean {
  if (entries === undefined || !document.has("packages")) return false;
  const empty = document.get("packages") == null;
  if (empty) document.set("packages", document.createNode([]));
  const listed = document.get("packages");
  if (!isSeq(listed)) throw new Error("packages must be a list.");
  const missing = (empty ? [".", ...entries] : entries).filter(
    (entry) =>
      !listed.items.some((item) => isScalar(item) && item.value === entry),
  );
  if (!missing.length) return false;
  listed.flow = false;
  for (const entry of missing) {
    const node = document.createNode(entry);
    node.type = quote === "'" ? "QUOTE_SINGLE" : "QUOTE_DOUBLE";
    listed.add(node);
  }
  return true;
}

/** A sibling package an install root's `package.json` links with `workspace:`: its folder relative to the install root, and the spec. */
export interface WorkspaceLink {
  folder: string;
  spec: string;
}

const WORKSPACE_SPEC = "workspace:";

/** Each package the `package.json` of the install root `folder` links with a `workspace:` spec and the repository tracks outside its test fixtures, by the folder its `package.json` sits in. */
export function workspaceLinks(root: string, folder: string): WorkspaceLink[] {
  const file = join(root, folder, "package.json");
  if (!existsSync(file)) return [];
  let manifest: Manifest;
  try {
    manifest = parseManifest(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  const specs = new Map<string, string>();
  for (const group of [
    manifest.dependencies,
    manifest.devDependencies,
    manifest.peerDependencies,
    manifest.optionalDependencies,
  ])
    for (const [name, spec] of Object.entries(group ?? {}))
      if (spec.startsWith(WORKSPACE_SPEC) && name !== manifest.name)
        specs.set(name, spec);
  if (!specs.size) return [];
  const links = new Map<string, WorkspaceLink>();
  for (const path of trackedManifests(root)) {
    const sibling = dirname(path);
    if (
      sibling === folder ||
      path.split("/").includes("node_modules") ||
      FIXTURE_PATTERNS.some((pattern) => matchesGlob(path, pattern))
    )
      continue;
    let name: string | undefined;
    try {
      name = parseManifest(readFileSync(join(root, path), "utf8")).name;
    } catch {
      continue;
    }
    const spec = name === undefined ? undefined : specs.get(name);
    if (name !== undefined && spec !== undefined)
      links.set(name, { folder: posix.relative(folder, sibling) || ".", spec });
  }
  return [...links.values()].sort((a, b) => (a.folder < b.folder ? -1 : 1));
}

/** The `packages` of the install root `folder`'s file `current` that miss a link of `links`, as notes that name the fix. */
export function unlistedLinks(
  path: string,
  folder: string,
  current: string | undefined,
  links: WorkspaceLink[],
): string[] {
  const listed = current === undefined ? [] : packagesOf(current);
  return links
    .filter(({ folder: sibling }) => !listed.includes(sibling))
    .map(
      ({ folder: sibling, spec }) =>
        `${path}: packages lacks ${sibling}, which ${posix.join(folder, "package.json")} links with ${spec}; run antelopejs-sync, then pnpm --dir ${folder} install --lockfile-only`,
    );
}

/** The `packages` entries of the YAML `text`, empty when it lists none or is not valid YAML. */
function packagesOf(text: string): string[] {
  const document = parseDocument(text);
  const listed = document.errors.length ? undefined : document.get("packages");
  return isSeq(listed)
    ? listed.items.flatMap((item) =>
        isScalar(item) ? [String(item.value)] : [],
      )
    : [];
}
