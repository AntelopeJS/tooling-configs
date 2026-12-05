import { spawnSync } from "node:child_process";

import {
  children,
  isObject,
  type JsonValue,
  list,
  optChild,
  optStr,
  parseJson,
  str,
} from "../garden/json.ts";
import { VERDICT_CONTEXT, VERDICT_JOB_ID } from "./ci-verdict.ts";
import { CI_PATH } from "./ci-workflow.ts";

const GATE_ADVISORY = /^Gate: .* so require (.+?) in the ruleset\.$/;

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

/** The contexts of the `required_status_checks` rules in the payload of `GET /repos/{owner}/{repo}/rules/branches/{branch}`. */
export function parseRequiredContexts(rules: JsonValue): Set<string> {
  const contexts = list(rules, "rules").flatMap((rule) => {
    if (!isObject(rule) || optStr(rule, "type") !== "required_status_checks")
      return [];
    const parameters = optChild(rule, "parameters") ?? {};
    return children(parameters, "required_status_checks").map((check) =>
      str(check, "context"),
    );
  });
  return new Set(contexts);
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
  const rules = gh(
    [
      "api",
      `repos/{owner}/{repo}/rules/branches/${encodeURIComponent(branch)}`,
    ],
    root,
  );
  if (rules === undefined) return undefined;
  try {
    return parseRequiredContexts(parseJson(rules));
  } catch {
    return undefined;
  }
}
