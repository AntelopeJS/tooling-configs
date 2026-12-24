import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { minimatch } from "minimatch";

import { testCommands, type TestCommand } from "../guardrails/test-script.ts";

const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|\{[^}]*\})$/u;
const FILE_FLAGS = new Set(["-f", "--file"]);

/** The test commands each of `scripts` runs in a repository known only by the text of its manifests and workspace file, by path, with directories relative to its root. */
export function remoteTestCommands(
  files: ReadonlyMap<string, string>,
  scripts: readonly string[],
): TestCommand[] {
  const root = mkdtempSync(join(tmpdir(), "antelopejs-garden-"));
  try {
    for (const [path, text] of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return scripts
      .flatMap((script) => testCommands(root, script))
      .map(({ directory, command }) => ({
        directory: relative(root, directory).replaceAll("\\", "/"),
        command,
      }));
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  }
}

/** A test file without its extension and its `src` or `dist` folder, so a source file and its build compare equal. */
export function suiteName(path: string): string {
  return path
    .replace(/^\.\//u, "")
    .replace(/^(?:src|dist)\//u, "")
    .replace(SCRIPT_FILE, "");
}

function namedFiles(command: string): string[] | undefined {
  const words = command
    .split(/\s+/u)
    .map((word) => word.replaceAll(/^["']|["']$/gu, ""));
  if (command.includes("$") || words.includes("")) return undefined;
  const ajs = words.indexOf("ajs");
  if (ajs !== -1)
    return words.filter((_, index) => FILE_FLAGS.has(words[index - 1]));
  const runner = words.findIndex(
    (word) => word === "mocha" || word === "--test",
  );
  return runner === -1
    ? undefined
    : words
        .slice(runner + 1)
        .filter((word) => word.includes("*") || SCRIPT_FILE.test(word));
}

/** Whether a command may run the test file at `path`: false only for a runner given a list of files or globs that leaves it out. */
export function mayRun({ directory, command }: TestCommand, path: string) {
  const files = namedFiles(command);
  if (files === undefined || files.length === 0) return true;
  const prefix = directory === "" ? "" : `${directory}/`;
  if (!path.startsWith(prefix)) return false;
  const suite = suiteName(path.slice(prefix.length));
  return files.some((file) => minimatch(suite, suiteName(file)));
}
