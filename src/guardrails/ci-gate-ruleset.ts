import { spawnSync } from "node:child_process";

import { VERDICT_CONTEXT, VERDICT_JOB_ID } from "./ci-verdict.ts";
import { CI_PATH } from "./ci-workflow.ts";

const GATE_ADVISORY = /^Gate: .* so require (.+?) in the ruleset\.$/;

const REQUIRED_CONTEXTS_QUERY =
  '.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context';

/** Drops each `Gate:` advisory whose named check is already required, and keeps every other advisory. */
export function dropRequiredGates(
  advisories: readonly string[],
  required: ReadonlySet<string>,
): string[] {
  return advisories.filter((advisory) => {
    const named = GATE_ADVISORY.exec(advisory)?.[1];
    return named === undefined || !required.has(named);
  });
}

function gh(args: string[], cwd: string): string | undefined {
  const run = spawnSync("gh", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 15_000,
  });
  return run.status === 0 ? run.stdout : undefined;
}

/**
 * The advisory for a ruleset that requires the bare `verdict` while ci.yml calls ci-verdict.yml, which reports only
 * {@link VERDICT_CONTEXT}: GitHub then waits on `verdict` forever and no pull request merges. None otherwise.
 */
export function legacyVerdictAdvisories(
  required: ReadonlySet<string>,
): string[] {
  return required.has(VERDICT_JOB_ID)
    ? [
        `Ruleset: the default branch requires ${VERDICT_JOB_ID}, which ${CI_PATH} no longer reports: its ${VERDICT_JOB_ID} job calls ci-verdict.yml and reports ${VERDICT_CONTEXT}. Require ${VERDICT_CONTEXT} in place of ${VERDICT_JOB_ID} before merging, or no pull request merges.`,
      ]
    : [];
}

/**
 * The checks the default branch's rulesets require, read through `gh`, or undefined when `gh` is missing, signed out
 * or cannot read the repository.
 */
export function readRequiredContexts(root: string): Set<string> | undefined {
  const branch = gh(
    [
      "repo",
      "view",
      "--json",
      "defaultBranchRef",
      "--jq",
      ".defaultBranchRef.name",
    ],
    root,
  )?.trim();
  if (!branch) return undefined;
  const contexts = gh(
    [
      "api",
      `repos/{owner}/{repo}/rules/branches/${encodeURIComponent(branch)}`,
      "--jq",
      REQUIRED_CONTEXTS_QUERY,
    ],
    root,
  );
  return contexts === undefined
    ? undefined
    : new Set(contexts.split("\n").filter(Boolean));
}
