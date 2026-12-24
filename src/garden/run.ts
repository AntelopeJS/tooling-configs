import type { GardenApi } from "./api.ts";
import { aiApps } from "./checks/apps.ts";
import { linkRot } from "./checks/artifacts.ts";
import { ciDuration, redBranch } from "./checks/ci-health.ts";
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
import { captureScenes, webBuild } from "./checks/pipelines.ts";
import { advisories, packageSize, stuckRenovate } from "./checks/supply.ts";
import { lineEndings } from "./checks/line-endings.ts";
import {
  staleRegistry,
  templateBehindLatest,
  templateCanary,
  templateMembership,
} from "./checks/templates.ts";
import { testSetup } from "./checks/test-setup.ts";
import { PartialFailure, type Check } from "./check.ts";
import { GardenContext } from "./context.ts";
import type { Finding, Report, Skipped } from "./types.ts";

function checksFor(cutoffs: ReadonlyMap<string, number>): readonly Check[] {
  return [
    conformance,
    deleteBranchOnMerge,
    redBranch,
    ciDuration,
    advisories,
    stuckRenovate,
    governanceDrift,
    repoAdmins,
    branchGovernance,
    orgChecksRuleset,
    aiApps,
    packageSize,
    templateBehindLatest,
    templateMembership,
    staleRegistry,
    templateCanary,
    webBuild,
    linkRot,
    captureScenes,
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

/** Runs every check, plans the prunes, and applies the writes only when asked. */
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
      const failure = {
        check: check.id,
        reason: error instanceof Error ? error.message : String(error),
      };
      if (error instanceof PartialFailure) found.push(...error.findings);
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
    ...outcome.report.findings.map(
      (entry) =>
        `${entry.severity === "urgent" ? "URGENT " : ""}${entry.repo} ${entry.check} ${entry.subject}: ${entry.evidence}`,
    ),
    ...outcome.failures.map(
      (entry) => `${entry.check} could not run: ${entry.reason}`,
    ),
  ];
}
