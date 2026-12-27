import { spawn } from "node:child_process";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { accepting } from "../ports.ts";
import { assertSignallable, identify } from "../procs.ts";
import { windowsProcesses, windowsTerminate } from "../windows.ts";
import {
  cleanup,
  firstLine,
  LEASE_ARGV,
  startCaptured,
  type Started,
} from "./cli.ts";

/** How long a kill on Windows waits for the processes to exit. */
const KILL_WAIT_MS = 5_000;

/** Prints its pid, then idles. */
export const WAITER = "console.log(process.pid); setInterval(() => {}, 1000)";

/** Prints its pid and the pid of a second process in the same process group that idles beside it. */
export const TREE = `const kid = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
console.log(process.pid + " " + kid.pid);
setInterval(() => {}, 1000);`;

const DAEMON = `if (process.env.IGNORE_TERM) process.on("SIGTERM", () => {});
require("node:net").createServer().listen(Number(process.env.LISTEN_PORT), "127.0.0.1");
setInterval(() => {}, 1000);`;

/** A live process as a test saw it: its pid and its start time. */
export interface Seen {
  readonly pid: number;
  readonly start: string;
}

/** The start time of each of `pids` now, `undefined` for a pid no live process holds. */
function startsOf(pids: readonly number[]): (string | undefined)[] {
  if (process.platform !== "win32")
    return pids.map((pid) => identify(pid)?.start);
  const table = new Map(
    windowsProcesses().map((entry) => [entry.pid, entry.start]),
  );
  return pids.map((pid) => table.get(pid));
}

/**
 * Who each of the live `pids` is now, for `running` to tell later from a process the system gave
 * the same pid. Throws when one is not running, so no later check passes on a process never seen.
 */
export function see(pids: readonly number[]): Seen[] {
  const starts = startsOf(pids);
  return pids.map((pid, index) => {
    const start = starts[index];
    if (start === undefined)
      throw new Error(`no live process holds pid ${pid}`);
    return { pid, start };
  });
}

/**
 * The pids of `seen` whose process still runs. A pid that a new process now holds does not count:
 * Windows hands a freed pid to the next process within moments.
 */
export function running(seen: readonly Seen[]): number[] {
  const now = startsOf(seen.map((entry) => entry.pid));
  return seen
    .filter((entry, index) => now[index] === entry.start)
    .map((entry) => entry.pid);
}

/** `root` and every process it started, directly or not, in the Windows process table; nothing once `root` has ended. */
function treeOf(root: Seen): Seen[] {
  const table = windowsProcesses();
  const tree: Seen[] = table.filter(
    ({ pid, start }) => pid === root.pid && start === root.start,
  );
  for (const parent of tree)
    tree.push(
      ...table.filter(
        ({ ppid, start }) =>
          ppid === parent.pid && BigInt(start) > BigInt(parent.start),
      ),
    );
  return tree;
}

/**
 * Kills the process `seen` names while it still runs, never one that holds its pid since. With
 * `group` its process group goes too; on Windows, which has none, every process it started always
 * does, so none keeps the test's pipes open.
 */
export function killSeen(seen: Seen, group: boolean): void {
  assertSignallable(seen.pid);
  if (process.platform === "win32") {
    windowsTerminate(treeOf(seen), KILL_WAIT_MS);
    return;
  }
  if (identify(seen.pid)?.start !== seen.start) return;
  try {
    process.kill(group ? -seen.pid : seen.pid, "SIGKILL");
  } catch {
    return;
  }
}

/**
 * Kills `pid` after the test as {@link killSeen} does, only while it is still the process it was
 * when this was called.
 */
export function reap(t: TestContext, pid: number, group: boolean): void {
  assertSignallable(pid);
  const [start] = startsOf([pid]);
  if (start !== undefined) cleanup(t, () => killSeen({ pid, start }, group));
}

/** The pids a `down --stop` printed a `stopped pid` line for, in ascending order. */
export function stoppedPids(stdout: string): number[] {
  return [...stdout.matchAll(/^stopped pid (\d+) \(.*\)$/gmu)]
    .map((match) => Number(match[1]))
    .toSorted((a, b) => a - b);
}

/** A process that idles outside any lease, as its own process group, killed after the test. */
export function startWaiter(t: TestContext): number {
  const child = spawn(process.execPath, ["-e", WAITER], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  const pid = child.pid ?? 0;
  reap(t, pid, true);
  return pid;
}

/**
 * A server that listens on `port` from a process group of its own, as a dev server that
 * daemonized does, killed after the test. With `stubborn` it ignores SIGTERM. With `lease` its
 * environment holds `ANTELOPEJS_LEASE=<lease>`, as a server a `run` of that lease started does.
 */
export async function startDaemon(
  t: TestContext,
  port: number,
  stubborn: boolean,
  lease?: string,
): Promise<number> {
  const child = spawn(process.execPath, ["-e", DAEMON], {
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      ANTELOPEJS_LEASE: lease,
      LISTEN_PORT: String(port),
      IGNORE_TERM: stubborn ? "1" : "",
    },
  });
  child.unref();
  const pid = child.pid ?? 0;
  reap(t, pid, true);
  const deadline = Date.now() + 10_000;
  while (!(await accepting(port))) {
    if (Date.now() > deadline) throw new Error(`nothing listens on ${port}`);
    await sleep(20);
  }
  return pid;
}

/**
 * Starts `run -- node -e <script>` as the leader of its own process group and waits for its first
 * line. Killed after the test, with its group.
 */
export async function startRun(
  t: TestContext,
  cwd: string,
  env: NodeJS.ProcessEnv,
  script: string,
): Promise<{ readonly started: Started; readonly line: string }> {
  const [file = "", ...args] = [
    ...LEASE_ARGV,
    "run",
    "--",
    process.execPath,
    "-e",
    script,
  ];
  const started = startCaptured(file, args, { cwd, env, detached: true });
  reap(t, started.child.pid ?? 0, true);
  return { started, line: await firstLine(started) };
}
