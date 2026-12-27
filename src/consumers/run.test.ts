import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { runMachine } from "./helpers/run-machine.ts";

const RUN = fileURLToPath(new URL("run.ts", import.meta.url));

for (const [signal, code] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)
  test(
    `on ${signal} a run exits ${code} once the install it started has ended, with its lock and pack removed, which releasing the lock and exiting at once would not`,
    { skip: process.platform === "win32" && "it sends POSIX signals" },
    async (t) => {
      const { env, dir, installLog, locked, scratchFiles } = runMachine(t);
      const child = spawn(process.execPath, [RUN, "--registry", "--dir", dir], {
        env,
        stdio: "ignore",
      });
      let exited = false;
      const closed = new Promise<number | null>((done) =>
        child.once("close", (status) => {
          exited = true;
          done(status);
        }),
      );
      while (!exited && !installLog().includes("install started"))
        await new Promise((done) => setTimeout(done, 20));
      child.kill(signal);
      assert.equal(await closed, code);
      assert.match(installLog(), /install ended/u);
      assert.equal(locked(), false);
      assert.deepEqual(scratchFiles(), []);
    },
  );
