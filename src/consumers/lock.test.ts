import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { acquireLock } from "./lock.ts";

function scratch(t: test.TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a second acquire while the owner lives throws, which a lock that checked nothing would not", async (t) => {
  const dir = scratch(t);
  const release = await acquireLock(dir);
  await assert.rejects(
    async () => acquireLock(dir),
    /another consumers:lint run/,
  );
  release();
  (await acquireLock(dir))();
});

test("release removes the lock directory, which leaving it would block the next run", async (t) => {
  const dir = scratch(t);
  (await acquireLock(dir))();
  assert.equal(existsSync(join(dir, ".lock")), false);
});

test("a lock whose recorded process is gone is taken over, which failing on any existing directory would not", async (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, ".lock"));
  writeFileSync(join(dir, ".lock", "pid"), "2147483646");
  const release = await acquireLock(dir);
  await assert.rejects(
    async () => acquireLock(dir),
    /another consumers:lint run/,
  );
  release();
});

test("a pid-less lock older than the grace period is stale, a fresh one is not, which treating all as live or all as stale would not", async (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, ".lock"));
  await assert.rejects(
    async () => acquireLock(dir),
    /another consumers:lint run/,
  );
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, ".lock"), old, old);
  (await acquireLock(dir))();
});

test("a run killed with SIGKILL mid-way leaves a lock the next run takes over, while a live run still excludes", async (t) => {
  const dir = scratch(t);
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { acquireLock } from ${JSON.stringify(new URL("./lock.ts", import.meta.url).href)};
       await acquireLock(${JSON.stringify(dir)}); console.log("held"); setInterval(() => {}, 1000);`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  t.after(() => child.kill("SIGKILL"));
  await new Promise<void>((resolve) =>
    child.stdout.once("data", () => resolve()),
  );
  await assert.rejects(
    async () => acquireLock(dir),
    /another consumers:lint run/,
  );
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await exited;
  assert.equal(existsSync(join(dir, ".lock")), true);
  (await acquireLock(dir))();
});

const DEAD_PID = 2147483646;

test("a run that starts while another finds the owner dead is refused, where a takeover that checks first and removes later gives the lock to both", async (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, ".lock"));
  writeFileSync(join(dir, ".lock", "pid"), String(DEAD_PID));
  const held = join(dir, "held");
  const refused = join(dir, "refused");
  const settled = () => existsSync(held) || existsSync(refused);
  const kill = process.kill.bind(process);
  let rival: ChildProcess | undefined;
  t.after(() => rival?.kill("SIGKILL"));
  t.mock.method(process, "kill", (pid: number, signal?: number) => {
    if (pid === DEAD_PID && rival === undefined) {
      rival = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { writeFileSync } from "node:fs";
           import { acquireLock } from ${JSON.stringify(new URL("./lock.ts", import.meta.url).href)};
           const report = (file) => writeFileSync(file, "");
           try { await acquireLock(${JSON.stringify(dir)}); report(${JSON.stringify(held)}); setInterval(() => {}, 1000); }
           catch { report(${JSON.stringify(refused)}); }`,
        ],
        { stdio: "inherit" },
      );
      const wait = new Int32Array(new SharedArrayBuffer(4));
      for (let turn = 0; turn < 40 && !settled(); turn++)
        Atomics.wait(wait, 0, 0, 50);
    }
    return kill(pid, signal);
  });
  const release = await acquireLock(dir);
  while (!settled()) await sleep(20);
  assert.equal(existsSync(refused), true);
  release();
});
