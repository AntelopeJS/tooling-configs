import { spawnSync } from "node:child_process";

/** The output of `gh <args>` run in `cwd`, or `undefined` when `gh` is missing, signed out, or fails or answers too slowly. */
export function gh(args: string[], cwd: string): string | undefined {
  const run = spawnSync("gh", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 15_000,
  });
  return run.status === 0 ? run.stdout : undefined;
}
