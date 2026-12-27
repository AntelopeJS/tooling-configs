import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { satisfies } from "semver";

import { workspaceDirectories } from "../guardrails/docs-compat.ts";
import { parseManifest } from "../guardrails/package.ts";

/** A caret or tilde range on a full version, such as `^0.7.0` or `~1.4.0`. */
const RANGE = /^[~^]\d+\.\d+\.\d+$/u;

const RELEASE = /^\d+\.\d+\.\d+$/u;

function markdownFiles(path: string): string[] {
  if (!existsSync(path)) return [];
  if (path.endsWith(".md")) return [path];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted();
}

/** The README, docs and skills of the workspace root and of each of its packages. */
function documents(root: string): string[] {
  return ["", ...workspaceDirectories(root)].flatMap((member) =>
    ["README.md", "docs", "skills"].flatMap((name) =>
      markdownFiles(join(root, member, name)),
    ),
  );
}

/** A config example that installs `name`: `package: "<name>", version: "<spec>"`, its keys quoted or not. */
function exampleOf(name: string): RegExp {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`);
  return new RegExp(
    String.raw`(?<source>["']?package["']?\s*:\s*"${escaped}"\s*,\s*["']?version["']?\s*:\s*")(?<spec>[^"]*)"`,
    "gu",
  );
}

/**
 * Compares the version each config example of the package at `directory` names,
 * in the documents of the workspace at `root`, with the version of that
 * package. Returns each example whose version is not a caret or tilde range
 * that admits it, or one failure when there is no example. A caret range on a
 * `0.x` version stops at the next minor: `^0.6.0` never installs 0.7. With
 * `write`, rewrites those examples to `~<version>` instead, the range
 * `readme:version` asks for.
 */
export function checkDocsVersion(
  root: string,
  directory: string,
  write = false,
): string[] {
  const { name, version } = parseManifest(
    readFileSync(join(directory, "package.json"), "utf8"),
  );
  if (name === undefined || version === undefined)
    throw new Error(`${directory}/package.json has no name or no version`);
  if (!RELEASE.test(version))
    throw new Error(`${name}: ${version} is not a major.minor.patch version`);
  const isCurrent = (spec: string): boolean =>
    RANGE.test(spec) && satisfies(version, spec);
  const example = exampleOf(name);
  const failures: string[] = [];
  let examples = 0;
  for (const file of documents(root)) {
    const text = readFileSync(file, "utf8");
    const synced = text.replace(
      example,
      (whole, source: string, spec: string, offset: number) => {
        examples += 1;
        if (isCurrent(spec)) return whole;
        if (!write)
          failures.push(
            `${relative(root, file).replaceAll("\\", "/")}:${text.slice(0, offset).split("\n").length}: version "${spec}" is not a caret or tilde range that installs ${version}; write "~${version}"`,
          );
        return `${source}~${version}"`;
      },
    );
    if (write && synced !== text) writeFileSync(file, synced);
  }
  if (examples === 0)
    failures.push(
      `no config example of ${name} in the READMEs, docs or skills of ${root}, so this check read nothing`,
    );
  return failures;
}
