import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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

import { acquireLock } from "./lock.ts";

function scratch(t: test.TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a second acquire while the owner lives throws, which a lock that checked nothing would not", (t) => {
  const dir = scratch(t);
  const release = acquireLock(dir);
  assert.throws(() => acquireLock(dir), /another consumers:lint run/);
  release();
  acquireLock(dir)();
});

test("release removes the lock directory, which leaving it would block the next run", (t) => {
  const dir = scratch(t);
  acquireLock(dir)();
  assert.equal(existsSync(join(dir, ".lock")), false);
});

test("a lock whose recorded process is gone is taken over, which failing on any existing directory would not", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, ".lock"));
  writeFileSync(join(dir, ".lock", "pid"), "2147483646");
  const release = acquireLock(dir);
  assert.throws(() => acquireLock(dir), /another consumers:lint run/);
  release();
});

test("a pid-less lock older than the grace period is stale, a fresh one is not, which treating all as live or all as stale would not", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, ".lock"));
  assert.throws(() => acquireLock(dir), /another consumers:lint run/);
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, ".lock"), old, old);
  acquireLock(dir)();
});

test("a run killed with SIGKILL mid-way leaves a lock the next run takes over, while a live run still excludes", async (t) => {
  const dir = scratch(t);
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { acquireLock } from ${JSON.stringify(new URL("./lock.ts", import.meta.url).href)};
       acquireLock(${JSON.stringify(dir)}); console.log("held"); setInterval(() => {}, 1000);`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  t.after(() => child.kill("SIGKILL"));
  await new Promise<void>((resolve) =>
    child.stdout.once("data", () => resolve()),
  );
  assert.throws(() => acquireLock(dir), /another consumers:lint run/);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await exited;
  assert.equal(existsSync(join(dir, ".lock")), true);
  acquireLock(dir)();
});
