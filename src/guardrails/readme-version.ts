import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { prerelease, validRange } from "semver";

import { cappedReplacement } from "./dependency-ranges.ts";
import { workspaceDirectories } from "./docs-compat.ts";
import { parseManifest } from "./package.ts";
import { packument, registry } from "./registry.ts";

/** An object literal holding no other, such as a config example's `source: { package, version }`. */
const FLAT_OBJECT = /\{[^{}]*\}/g;

const ANTELOPEJS_SCOPE = "@antelopejs/";

/** A package of the repository, keyed by its `name`: its `version` and the `package.json`, relative to the root, that declares it. */
interface OwnPackage {
  version: string;
  manifest: string;
}

/** A `version` range a README's config example gives an `@antelopejs/*` package, with the repository's own copy when it has one. */
interface ReadmeExample {
  readme: string;
  line: number;
  name: string;
  range: string;
  owner: OwnPackage | undefined;
}

/**
 * What a README range of a package is checked against: the version of a package of the repository, or the `latest`
 * dist-tag and the stable releases the registry lists for any other.
 */
type Reference =
  | ({ kind: "own" } & OwnPackage)
  | { kind: "published"; latest: string; releases: readonly string[] };

function stringField(body: string, key: string): RegExpExecArray | null {
  return new RegExp(
    String.raw`(?<![\w$-])["']?${key}["']?\s*:\s*["']([^"'\n]+)["']`,
  ).exec(body);
}

function relative(directory: string, file: string): string {
  return directory ? `${directory}/${file}` : file;
}

/** The repository root and its workspace package directories, relative to `root`, the root as `""`. */
function packageDirectories(root: string): string[] {
  return ["", ...workspaceDirectories(root)];
}

function ownPackages(root: string): Map<string, OwnPackage> {
  const packages = new Map<string, OwnPackage>();
  for (const directory of packageDirectories(root)) {
    const manifest = relative(directory, "package.json");
    const { name, version } = parseManifest(
      readFileSync(join(root, manifest), "utf8"),
    );
    if (name && version) packages.set(name, { version, manifest });
  }
  return packages;
}

function examplesIn(
  readme: string,
  text: string,
  packages: Map<string, OwnPackage>,
): ReadmeExample[] {
  return [...text.matchAll(FLAT_OBJECT)].flatMap((object) => {
    const name = stringField(object[0], "package")?.[1];
    const field = stringField(object[0], "version");
    const range = field?.[1];
    if (!name?.startsWith(ANTELOPEJS_SCOPE) || !field || range === undefined)
      return [];
    const line = text.slice(0, object.index + field.index).split("\n").length;
    return [{ readme, line, name, range, owner: packages.get(name) }];
  });
}

/** The config examples in the `README.md` of the root and of each workspace package that give an `@antelopejs/*` package a `version`. */
export function readmeExamples(root: string): ReadmeExample[] {
  const readmes = packageDirectories(root)
    .map((directory) => relative(directory, "README.md"))
    .filter((readme) => existsSync(join(root, readme)));
  if (!readmes.length) return [];
  const packages = ownPackages(root);
  return readmes.flatMap((readme) =>
    examplesIn(readme, readFileSync(join(root, readme), "utf8"), packages),
  );
}

async function published(name: string): Promise<Reference | undefined> {
  const read = await packument(name);
  const latest = read?.tags.get("latest");
  if (read === undefined || latest === undefined) return undefined;
  const releases = [...read.releases.keys()].filter(
    (version) => prerelease(version) === null,
  );
  return { kind: "published", latest, releases };
}

async function references(
  examples: readonly ReadmeExample[],
): Promise<Map<string, Reference | undefined>> {
  const names = [...new Set(examples.map(({ name }) => name))];
  const entries = await Promise.all(
    names.map(async (name): Promise<[string, Reference | undefined]> => {
      const owner = examples.find((example) => example.name === name)?.owner;
      return [name, owner ? { kind: "own", ...owner } : await published(name)];
    }),
  );
  return new Map(entries);
}

function describe(
  { readme, line, name, range }: ReadmeExample,
  reference: Reference | undefined,
): string {
  const example = `${readme}:${line} gives ${name} the version range "${range}"`;
  if (reference === undefined)
    return `${example}, but its published versions could not be read from ${registry()}.\n`;
  if (reference.kind === "own") {
    const expected = cappedReplacement(range, reference.version);
    if (expected === undefined) return "";
    return `${example}, which does not stop below the next minor of ${reference.version}, the version in ${reference.manifest}. Use "${expected}".\n`;
  }
  const expected = cappedReplacement(range, reference.latest);
  if (
    expected === undefined ||
    reference.releases.some(
      (release) => cappedReplacement(range, release) === undefined,
    )
  )
    return "";
  return `${example}, which does not stop below the next minor of a published release it admits. Use "${expected}", on its newest published version.\n`;
}

/**
 * Fails for each README config example whose `@antelopejs/*` `version` range does not stop below the next minor of a
 * version it admits, naming the README line and the range to use. For a package of the repository that version is the
 * one in its `package.json`. For any other it is any stable release the registry lists, so a newer release of a
 * dependency leaves a README that names an older minor passing, and the range to use is the tilde on its `latest`
 * dist-tag. A value that is not a range, such as a dist-tag, passes.
 */
export async function checkReadmeVersion(root: string): Promise<string> {
  const examples = readmeExamples(root).filter(
    ({ range }) => validRange(range) !== null,
  );
  const reference = await references(examples);
  return examples
    .map((example) => describe(example, reference.get(example.name)))
    .join("");
}
