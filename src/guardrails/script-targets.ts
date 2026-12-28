import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { minimatch } from "minimatch";

import { workspaceDirectories } from "./docs-compat.ts";
import { parseManifest } from "./package.ts";
import type { Target } from "./script-steps.ts";

const UNRESOLVED_SELECTOR = /^!|\.\.\.|\^|\[|\$/u;

/** The repository a script walk starts from. */
export interface Workspace {
  root: string;
  packages?: { directory: string; path: string; name: string | undefined }[];
}

/** The scripts of the package at `directory`, none when it has no `package.json`. */
export function scriptsIn(directory: string): Map<string, string> {
  const file = join(directory, "package.json");
  if (!existsSync(file)) return new Map();
  const { scripts = {} } = parseManifest(readFileSync(file, "utf8"));
  return new Map(Object.entries(scripts));
}

function workspacePackages(workspace: Workspace) {
  workspace.packages ??= workspaceDirectories(workspace.root).map((path) => {
    const directory = join(workspace.root, path);
    const { name } = parseManifest(
      readFileSync(join(directory, "package.json"), "utf8"),
    );
    return { directory, path, name };
  });
  return workspace.packages;
}

/** The workspace packages a `--filter` or `--workspace` selector matches by name or by path, `undefined` for one this does not model. */
function selected(workspace: Workspace, from: string, selector: string) {
  if (UNRESOLVED_SELECTOR.test(selector)) return undefined;
  const path = relative(
    workspace.root,
    resolve(from, selector.replace(/^\{|\}$/gu, "")),
  );
  const matches = workspacePackages(workspace)
    .filter(
      (item) =>
        (item.name !== undefined && minimatch(item.name, selector)) ||
        minimatch(item.path, path),
    )
    .map((item) => item.directory);
  return matches.length ? matches : undefined;
}

function targetDirectories(workspace: Workspace, from: string, target: Target) {
  if (target.kind === "all")
    return workspacePackages(workspace).map((item) => item.directory);
  if (target.kind === "select")
    return selected(workspace, from, target.selector);
  const directory = resolve(from, target.path);
  return target.path.includes("$") ||
    !existsSync(join(directory, "package.json"))
    ? undefined
    : [directory];
}

/** The package directories a script step runs in, `undefined` when a target cannot be resolved. A selector narrows a recursive run, so `-r --filter a` runs in `a` alone. */
export function stepDirectories(
  workspace: Workspace,
  from: string,
  targets: readonly Target[],
): string[] | undefined {
  if (targets.length === 0) return [from];
  const narrowed = targets.some(({ kind }) => kind === "select");
  const directories = new Set<string>();
  for (const target of targets) {
    if (narrowed && target.kind === "all") continue;
    const found = targetDirectories(workspace, from, target);
    if (found === undefined) return undefined;
    for (const directory of found) directories.add(directory);
  }
  return [...directories];
}
