import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { withRegistryLock } from "../lease/registry.ts";

/** How long a lock directory without a readable PID counts as a run still writing it. */
const PID_GRACE_MS = 10_000;

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function lockIsStale(lock: string): boolean {
  let pid: number;
  try {
    pid = Number.parseInt(readFileSync(join(lock, "pid"), "utf8"), 10);
  } catch {
    try {
      return Date.now() - statSync(lock).mtimeMs > PID_GRACE_MS;
    } catch {
      return true;
    }
  }
  return !Number.isInteger(pid) || pid <= 0 || !processIsAlive(pid);
}

/**
 * Takes the `.lock` directory of `dir`, writing this process's PID in it. A lock whose owner process is gone is removed
 * first. The check, the removal and the new lock happen under the lease registry's lock, which the kernel frees when its
 * holder exits, so no other run takes the lock between them. Returns the function that releases it; throws when a live run
 * holds it.
 */
export function acquireLock(dir: string): Promise<() => void> {
  const lock = join(dir, ".lock");
  return withRegistryLock(async () => {
    if (!lockIsStale(lock))
      throw new Error(
        `${lock} exists: another consumers:lint run is using ${dir}. Pass another --dir, or wait for it to finish.`,
      );
    rmSync(lock, { recursive: true, force: true });
    mkdirSync(lock);
    writeFileSync(join(lock, "pid"), String(process.pid));
    return () => rmSync(lock, { recursive: true, force: true });
  });
}
