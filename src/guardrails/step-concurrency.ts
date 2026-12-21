import { totalmem } from "node:os";

/** The environment variable that sets how many steps `runChecks` runs at once, in place of the number the machine's memory allows. */
export const CHECKS_CONCURRENCY_ENV = "ANTELOPEJS_CHECKS_CONCURRENCY";

const GIB = 1024 ** 3;

/** What a step may take at its peak: a type-aware oxlint of a DMS repository reached 4 GB. */
const STEP_MEMORY = 4 * GIB;

/** What the system and the `antelopejs-checks` process keep: a DMS run held 1.9 GB beside its steps. */
const RESERVED_MEMORY = 2 * GIB;

/**
 * How many steps run at once by default: one per {@link STEP_MEMORY} of the memory left after {@link RESERVED_MEMORY},
 * at least one, so a machine of less than 10 GiB runs them one at a time. The memory is the cgroup limit when there is
 * one, as in an orb or a container, else the machine's.
 */
function memoryConcurrency(): number {
  const memory = Math.min(process.constrainedMemory() || Infinity, totalmem());
  return Math.max(1, Math.floor((memory - RESERVED_MEMORY) / STEP_MEMORY));
}

/** How many steps run at once: `setting`, the `ANTELOPEJS_CHECKS_CONCURRENCY` value, when set, else {@link memoryConcurrency}; undefined when `setting` is not a positive integer. */
export function stepConcurrency(
  setting: string | undefined,
): number | undefined {
  if (!setting) return memoryConcurrency();
  return /^[1-9]\d*$/u.test(setting) ? Number(setting) : undefined;
}
