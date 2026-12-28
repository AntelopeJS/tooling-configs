import { BudgetSpent, type GardenApi } from "./api.ts";
import { aiApps } from "./checks/apps.ts";
import { linkRot } from "./checks/artifacts.ts";
import { redBranch } from "./checks/ci-health.ts";
import { flakyTestsSince } from "./checks/flaky-tests.ts";
import {
  applyPrunes,
  plannedPrunes,
  staleBranches,
} from "./checks/branches.ts";
import {
  applySettings,
  conformance,
  deleteBranchOnMerge,
} from "./checks/conformance.ts";
import {
  branchGovernance,
  governanceDrift,
  orgChecksRuleset,
  repoAdmins,
} from "./checks/governance.ts";
import { webBuild } from "./checks/pipelines.ts";
import { advisories, packageSize, stuckRenovate } from "./checks/supply.ts";
import { lineEndings } from "./checks/line-endings.ts";
import { testSetup } from "./checks/test-setup.ts";
import { PartialFailure, type Check } from "./check.ts";
import { GardenContext } from "./context.ts";
import { finding, type Finding, type Report, type Skipped } from "./types.ts";

/** The repository that owns the scan, so the one a failed check is reported on. */
const SCAN_REPO = "tooling-configs";
const CHECK_FAILED = "check-failed";
/** Causes a failed check's evidence quotes; a check refused on every repository has dozens, all of them in `skipped`. */
const QUOTED_CAUSES = 3;

function checksFor(cutoffs: ReadonlyMap<string, number>): readonly Check[] {
  return [
    conformance,
    deleteBranchOnMerge,
    redBranch,
    advisories,
    stuckRenovate,
    governanceDrift,
    repoAdmins,
    branchGovernance,
    orgChecksRuleset,
    aiApps,
    packageSize,
    webBuild,
    linkRot,
    lineEndings,
    staleBranches,
    testSetup,
    flakyTestsSince(cutoffs),
  ];
}

export interface Outcome {
  report: Report;
  /** Checks that could not run, as opposed to checks whose source does not exist yet. */
  failures: Skipped[];
}

function checkFailed(check: string, causes: readonly Error[]): Finding {
  const more = causes.length - QUOTED_CAUSES;
  const quoted = causes.slice(0, QUOTED_CAUSES).map(({ message }) => message);
  return finding(
    { repo: SCAN_REPO, check, subject: CHECK_FAILED },
    `${check} could not run to its end: ${quoted.join("; ")}${more > 0 ? `; and ${more} more` : ""}`,
    `antelopejs-garden runs ${check} to its end.`,
  );
}

function compare(a: { key: string }, b: { key: string }): number {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

export interface GardenOptions {
  /** Turns `delete_branch_on_merge` on where conformance reports it off. */
  apply?: boolean;
  /** Deletes the branches the stale-branches check lists. */
  applyPrunes?: boolean;
  checks?: readonly Check[];
  /** Finding key to the ISO time a Done task closed it: a flaky run created before it no longer reports that finding. */
  cutoffs?: ReadonlyMap<string, number>;
}

/** Runs every check, reports each one that failed as a finding of its own unless only a spent budget stopped it, plans the prunes, and applies the writes only when asked. */
export async function garden(
  api: GardenApi,
  options: GardenOptions,
): Promise<Outcome> {
  const context = new GardenContext(api);
  const found: Finding[] = [];
  const skipped: Skipped[] = [];
  const failures: Skipped[] = [];
  for (const check of options.checks ??
    checksFor(options.cutoffs ?? new Map())) {
    try {
      const result = await check.run(context);
      if (result.kind === "findings") found.push(...result.findings);
      else skipped.push({ check: check.id, reason: result.reason });
    } catch (error) {
      if (error instanceof PartialFailure) found.push(...error.findings);
      const causes =
        error instanceof PartialFailure
          ? error.failures
          : [error instanceof Error ? error : new Error(String(error))];
      if (!causes.every((cause) => cause instanceof BudgetSpent))
        found.push(checkFailed(check.id, causes));
      const failure = {
        check: check.id,
        reason: causes.map(({ message }) => message).join("; "),
      };
      skipped.push(failure);
      failures.push(failure);
    }
  }
  const findings = [
    ...new Map(found.map((entry) => [entry.key, entry])).values(),
  ].sort(compare);
  const { prunes, failed } = await plannedPrunes(api, findings);
  const late = [
    ...failed.map((reason) => ({ check: "plan-prunes", reason })),
    ...(options.apply === true
      ? (await applySettings(api, findings)).map((reason) => ({
          check: "apply",
          reason,
        }))
      : []),
    ...(options.applyPrunes === true
      ? (await applyPrunes(api, prunes)).map((reason) => ({
          check: "apply-prunes",
          reason,
        }))
      : []),
  ];
  failures.push(...late);
  skipped.push(...late);
  return {
    report: {
      generatedAt: api.now().toISOString(),
      findings,
      prunes,
      skipped: skipped.sort((a, b) => (a.check < b.check ? -1 : 1)),
    },
    failures,
  };
}

/** One line per finding and per check that could not run; nothing when the org is clean. */
export function failureLines(outcome: Outcome): string[] {
  return [
    ...outcome.report.findings
      .filter(({ subject }) => subject !== CHECK_FAILED)
      .map(
        (entry) =>
          `${entry.severity === "urgent" ? "URGENT " : ""}${entry.repo} ${entry.check} ${entry.subject}: ${entry.evidence}`,
      ),
    ...outcome.failures.map(
      (entry) => `${entry.check} could not run: ${entry.reason}`,
    ),
  ];
}
