import { BudgetSpent } from "./api.ts";
import { GardenContext, mapLimit, type GardenRepo } from "./context.ts";
import type { CheckResult, Finding } from "./types.ts";
import { found } from "./types.ts";

export interface Check {
  id: string;
  run(context: GardenContext): Promise<CheckResult>;
}

/** A check that read some repositories and failed on others keeps what it found. */
export class PartialFailure extends Error {
  readonly findings: Finding[];
  readonly failures: readonly Error[];

  constructor(findings: Finding[], failures: readonly Error[]) {
    super(failures.map(({ message }) => message).join("; "));
    this.findings = findings;
    this.failures = failures;
  }
}

const CONCURRENCY = 6;

/**
 * Runs a scan on each repository, in repository order; a failing repository is listed once in `failures`, not allowed
 * to hide the rest. A spent REST or GraphQL budget fails every later repository the same way, so it is listed once, unprefixed.
 */
export async function scanEach<T>(
  repos: readonly GardenRepo[],
  scan: (repo: GardenRepo) => Promise<T[]>,
): Promise<{ results: T[]; failures: Error[] }> {
  const failures: Error[] = [];
  const spent = new Map<string, BudgetSpent>();
  const results = await mapLimit(repos, CONCURRENCY, async (repo) => {
    try {
      return await scan(repo);
    } catch (error) {
      if (!(error instanceof BudgetSpent))
        failures.push(
          new Error(
            `${repo.name}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      else if (!spent.has(error.kind)) spent.set(error.kind, error);
      return [];
    }
  });
  return {
    results: results.flat(),
    failures: [
      ...failures.sort((a, b) => (a.message < b.message ? -1 : 1)),
      ...spent.values(),
    ],
  };
}

/** Runs a scan on each repository; a failing repository is reported once, not allowed to hide the rest. */
export async function perRepo(
  repos: readonly GardenRepo[],
  scan: (repo: GardenRepo) => Promise<Finding[]>,
): Promise<CheckResult> {
  const { results, failures } = await scanEach(repos, scan);
  if (failures.length) throw new PartialFailure(results, failures);
  return found(results);
}
