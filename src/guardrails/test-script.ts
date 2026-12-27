import { resolve } from "node:path";

import { commandSteps, matchingScripts, type Step } from "./script-steps.ts";
import {
  scriptsIn,
  stepDirectories,
  type Workspace,
} from "./script-targets.ts";

/** Programs that run no test: printing, a no-op, a shell condition, file housekeeping, or a compiler. */
const NO_TEST = new Set([
  "echo",
  "printf",
  "true",
  ":",
  "exit",
  "[",
  "rimraf",
  "rm",
  "mkdir",
  "cp",
  "mv",
  "tsc",
  "vue-tsc",
  "tsdown",
  "tsup",
]);

const NAMES_TEST =
  /(?<![a-z])(?:tests?|units?|specs?|e2e|vitest|mocha|jest|playwright|cypress)(?![a-z])/iu;

const QUOTED = /'[^']*'|"(?:\\.|[^"\\])*"/gu;

interface PackageScript {
  directory: string;
  name: string;
  script: string;
}

/** A command that may run a test, with quoted text that holds a space or an operator emptied, and the directory it runs in. */
export interface TestCommand {
  directory: string;
  command: string;
}

interface Walk extends Workspace {
  seen: Set<string>;
}

/** `line` with quoted text that holds a space or a shell operator emptied, so it splits nothing. */
export function emptyQuotedOperators(line: string): string {
  return line.replaceAll(QUOTED, (text) =>
    /[\s;&|()]/u.test(text) ? "''" : text,
  );
}

/** The commands of a shell line, between `&&`, `||`, `;`, `&`, `|` and parentheses, with quoted text that holds a space or an operator emptied so it splits nothing. */
function commands(line: string): string[] {
  return emptyQuotedOperators(line)
    .split(/&&|\|\||[;&|()]/u)
    .map((command) => command.trim().replace(/^(?:\w+=\S*\s+)+/u, ""))
    .filter(Boolean);
}

function scriptsRun(
  walk: Walk,
  directory: string,
  step: Extract<Step, { kind: "script" }>,
): PackageScript[] {
  const directories = stepDirectories(walk, directory, step.targets) ?? [];
  return directories.flatMap((target) => {
    const scripts = scriptsIn(target);
    return matchingScripts(step.names, scripts.keys()).flatMap((name) => {
      const script = scripts.get(name);
      return script === undefined ? [] : [{ directory: target, name, script }];
    });
  });
}

function commandsOf(
  walk: Walk,
  { directory, name, script }: PackageScript,
): TestCommand[] {
  const key = `${directory}\0${name}`;
  if (walk.seen.has(key)) return [];
  walk.seen.add(key);
  const found: TestCommand[] = [];
  let current = directory;
  for (const command of commands(script)) {
    const [step] = commandSteps(command);
    if (step?.kind === "cd") {
      current = resolve(current, step.path);
      continue;
    }
    if (step?.kind === "tsc") continue;
    const followed =
      step?.kind === "script" ? scriptsRun(walk, current, step) : [];
    found.push(...followed.flatMap((run) => commandsOf(walk, run)));
    if (followed.length > 0 || NO_TEST.has(command.split(/\s/u)[0])) continue;
    if (NAMES_TEST.test(name) || NAMES_TEST.test(command))
      found.push({ directory: current, command });
  }
  return found;
}

/** The commands the script `name` of the repository at `root` runs that may be a test, following each run of another script. */
export function testCommands(root: string, name = "test"): TestCommand[] {
  const script = scriptsIn(root).get(name);
  return script
    ? commandsOf({ root, seen: new Set() }, { directory: root, name, script })
    : [];
}

/**
 * The `test:runs` failure of the repository at `root`, empty when its `test` script runs a command that may be a test.
 * It fails a script whose every command is an `echo`, a no-op, a shell condition or a compiler, such as `tsc`, after
 * following each run of another script, in this package or the workspace package it points at. A followed script whose
 * own name names no test, such as `check:exports`, must run a command that names one, such as `vitest run` or
 * `node scripts/test.mjs`. A run it cannot follow may be a test.
 */
export function checkTestScript(root: string): string {
  const script = scriptsIn(root).get("test");
  if (!script || testCommands(root).length > 0) return "";
  return `package.json: the test script runs no test: ${JSON.stringify(script)}. A build, an echo or another check is not a test. Make it run the package's tests, such as node --test, vitest run or ajs module test.\n`;
}
