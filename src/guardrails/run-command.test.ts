import assert from "node:assert/strict";
import test from "node:test";

import { runCommand } from "./run-command.ts";

const LINGERING_CHILD = `require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "inherit" }).unref();`;

test(
  "an abort stops the background child of a command that has exited, where a stop that skips an exited leader waits for the child to end by itself",
  { skip: process.platform === "win32" },
  async () => {
    const controller = new AbortController();
    const run = runCommand(process.execPath, ["-e", LINGERING_CHILD], {
      cwd: process.cwd(),
      signal: controller.signal,
      shell: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const aborted = Date.now();
    controller.abort();
    await run;
    assert.ok(Date.now() - aborted < 3000);
  },
);
