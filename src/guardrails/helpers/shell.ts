import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";

/** Writes `body` as the Node program `name` in `directory`, run by its name from PATH: a shebang script, or on Windows a `.js` file behind the `.cmd` shim cmd.exe resolves. */
export function writeTool(directory: string, name: string, body: string): void {
  if (process.platform !== "win32") {
    writeFileSync(join(directory, name), `#!${process.execPath}\n${body}\n`);
    chmodSync(join(directory, name), 0o755);
    return;
  }
  writeFileSync(join(directory, `${name}.js`), `${body}\n`);
  writeFileSync(
    join(directory, `${name}.cmd`),
    `@"${process.execPath}" "%~dp0${name}.js" %*\r\n`,
  );
}

/** A pnpm on PATH that records each call's real directory and arguments, then succeeds or fails as `exitCode` says. */
export function recordingPnpm(t: TestContext, exitCode = 0) {
  const directory = mkdtempSync(join(tmpdir(), "antelope-pnpm-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = join(directory, "calls.log");
  writeTool(
    directory,
    "pnpm",
    `const fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(log)}, [fs.realpathSync.native(process.cwd()), ...process.argv.slice(2)].join(" ") + "\\n");\nprocess.exit(${exitCode});`,
  );
  return {
    env: { PATH: `${directory}${delimiter}${process.env.PATH ?? ""}` },
    calls: (): string[] =>
      existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [],
  };
}

/** The first `name` on `PATH`, with `.exe` on Windows, as a shell resolves it. */
export function onPath(name: string): string {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory && existsSync(join(directory, file)))
      return join(directory, file);
  }
  throw new Error(`${name} is not on PATH.`);
}

/** The POSIX shell package scripts run in: `/bin/sh`, or on Windows the Git Bash `sh` on `PATH`. */
const SH = process.platform === "win32" ? onPath("sh") : "/bin/sh";

/** A shell a package script runs in: {@link SH}, or cmd.exe, the one npm uses on Windows. */
export type ScriptShell = "sh" | "cmd";

/** The shells a package script can run in on this platform. */
export const SCRIPT_SHELLS: readonly ScriptShell[] =
  process.platform === "win32" ? ["sh", "cmd"] : ["sh"];

/** Runs `script` with `shell` in `cwd`, with `directories` before the inherited `PATH`, and `env` on top. */
export function runScript(
  script: string,
  cwd: string,
  directories: readonly string[],
  env: NodeJS.ProcessEnv = {},
  shell: ScriptShell = "sh",
) {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"),
  );
  const environment = {
    ...inherited,
    PATH: [...directories, process.env.PATH ?? ""].join(delimiter),
    ...env,
  };
  return shell === "sh"
    ? spawnSync(SH, ["-c", script], { cwd, encoding: "utf8", env: environment })
    : spawnSync(script, {
        cwd,
        encoding: "utf8",
        env: environment,
        shell: true,
      });
}
