import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseManifest } from "./package.ts";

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

/** A run of a script of the same package, `pnpm run <name>`, `npm run <name>` or `pnpm <name>`: no option before the name, so `--dir`, `--filter` and `-r` runs count as another package's tests. */
const SCRIPT_RUN =
  /^(?:pnpm|npm|yarn|bun)\s+(?:run(?:-script)?\s+)?([^\s-]\S*)/u;

/** The commands of a shell line, between `&&`, `||`, `;`, `&`, `|` and parentheses, with quoted text emptied so an operator inside it splits nothing. */
function commands(line: string): string[] {
  return line
    .replaceAll(/'[^']*'|"(?:\\.|[^"\\])*"/gu, "''")
    .split(/&&|\|\||[;&|()]/u)
    .map((command) => command.trim().replace(/^(?:\w+=\S*\s+)+/u, ""))
    .filter(Boolean);
}

/** Whether `script` runs a command that may be a test, following the runs of other scripts of `scripts` it holds. */
function runsTest(
  script: string,
  scripts: Readonly<Record<string, string>>,
  seen: ReadonlySet<string>,
): boolean {
  return commands(script).some((command) => {
    const name = SCRIPT_RUN.exec(command)?.[1];
    if (name !== undefined && Object.hasOwn(scripts, name) && !seen.has(name))
      return runsTest(scripts[name], scripts, new Set([...seen, name]));
    return !NO_TEST.has(command.split(/\s/u)[0]);
  });
}

/**
 * The `test:runs` failure of the repository at `root`, empty when its `test` script runs a command that may be a test.
 * It fails a script whose every command is an `echo`, a no-op, a shell condition or a compiler, such as `tsc`, after
 * following each run of another script of the package, so `pnpm run build` alone fails and `pnpm run build && vitest run`
 * passes.
 */
export function checkTestScript(root: string): string {
  const scripts =
    parseManifest(readFileSync(join(root, "package.json"), "utf8")).scripts ??
    {};
  const test = scripts.test;
  if (!test || runsTest(test, scripts, new Set(["test"]))) return "";
  return `package.json: the test script runs no test: ${JSON.stringify(test)}. A build or an echo is not a test. Make it run the package's tests, such as node --test, vitest run or ajs module test.\n`;
}
