import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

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

/** Takes the `.lock` directory of `dir`, writing this process's PID in it. A lock whose owner process is gone is removed first. Returns the function that releases it; throws when a live run holds it. */
export function acquireLock(dir: string): () => void {
  const lock = join(dir, ".lock");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      mkdirSync(lock);
    } catch {
      if (!lockIsStale(lock)) break;
      const aside = `${lock}.stale-${process.pid}-${attempt}`;
      try {
        renameSync(lock, aside);
        rmSync(aside, { recursive: true, force: true });
      } catch {}
      continue;
    }
    writeFileSync(join(lock, "pid"), String(process.pid));
    return () => rmSync(lock, { recursive: true, force: true });
  }
  throw new Error(
    `${lock} exists: another consumers:lint run is using ${dir}. Pass another --dir, or wait for it to finish.`,
  );
}
