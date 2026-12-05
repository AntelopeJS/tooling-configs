import { spawnSync } from "node:child_process";

import { shimInvocation } from "./run-command.ts";

/** The output of `gh <args>` run in `cwd`, or `undefined` when `gh` is missing, signed out, or fails or answers too slowly. A `.cmd` shim of `gh` resolves on Windows. */
export function gh(args: string[], cwd: string): string | undefined {
  const invocation = shimInvocation("gh", args);
  const run = spawnSync(invocation.command, invocation.args, {
    cwd,
    encoding: "utf8",
    shell: invocation.shell,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 15_000,
  });
  return run.status === 0 ? run.stdout : undefined;
}
