import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "../typescript6.ts";

import { matchingScripts, stepsOf, type Step } from "./script-steps.ts";
import {
  scriptsIn,
  stepDirectories,
  type Workspace,
} from "./script-targets.ts";

const BUILD = "build";

interface Walk extends Workspace {
  seen: Set<string>;
}

function configFile(directory: string, project: string): string {
  const path = resolve(directory, project);
  return existsSync(path) && statSync(path).isDirectory()
    ? join(path, "tsconfig.json")
    : path;
}

/** Whether a `tsc` command line writes output: `-b`, or a run whose command line or tsconfig chain leaves `noEmit` unset. */
function tscWrites(directory: string, args: readonly string[]): boolean {
  if (/^--?b(?:uild)?$/iu.test(args[0] ?? "")) return true;
  const { options } = ts.parseCommandLine([...args]);
  if (options.noEmit !== undefined) return !options.noEmit;
  const file = configFile(directory, options.project ?? ".");
  if (!existsSync(file)) return true;
  const parsed = ts.getParsedCommandLineOfConfigFile(
    file,
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
  );
  return parsed?.options.noEmit !== true;
}

/** Whether one step, run from `directory`, writes: a `tsc` that emits, or a script that reaches one or a `build`. */
function stepWrites(
  walk: Walk,
  directory: string,
  step: Exclude<Step, { kind: "cd" }>,
): boolean {
  if (step.kind === "test") return false;
  const directories = stepDirectories(walk, directory, step.targets);
  if (directories === undefined) return true;
  if (step.kind === "tsc")
    return directories.some((target) => tscWrites(target, step.args));
  return directories.some((target) =>
    matchingScripts(step.names, scriptsIn(target).keys()).some((script) =>
      scriptWrites(walk, target, script),
    ),
  );
}

/** Whether a script or the `pre` and `post` hooks the package manager runs around it write, its lines run from where each `cd` left them. */
function scriptWrites(walk: Walk, directory: string, name: string): boolean {
  const key = `${directory}\0${name}`;
  const text = scriptsIn(directory).get(name);
  if (text === undefined || walk.seen.has(key)) return false;
  walk.seen.add(key);
  if (name === BUILD) return true;
  if (
    scriptWrites(walk, directory, `pre${name}`) ||
    scriptWrites(walk, directory, `post${name}`)
  )
    return true;
  let current = directory;
  for (const step of stepsOf(text)) {
    if (step.kind === "cd") {
      if (step.path.includes("$") || step.path.startsWith("~")) return true;
      current = resolve(current, step.path);
    } else if (stepWrites(walk, current, step)) return true;
  }
  return false;
}

/**
 * Whether the `typecheck` script of the package at `root` can write files other steps read: it reaches a `build`
 * script or a `tsc` run that emits, in this package or a workspace package it points the package manager at. A
 * target it cannot resolve, such as a `--dir` read from a variable or a dependency `--filter`, counts as writing, and
 * so does a workspace whose manifests cannot be read.
 */
export function typecheckWrites(root: string): boolean {
  try {
    return scriptWrites({ root, seen: new Set() }, root, "typecheck");
  } catch {
    return true;
  }
}
