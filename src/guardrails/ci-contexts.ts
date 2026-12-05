import { parseDocument } from "yaml";

import { isObject, type JsonValue, optChild, optStr } from "../garden/json.ts";
import { VERDICT_CONTEXT, VERDICT_JOB_ID } from "./ci-verdict.ts";
import { CI_CONTEXT, CI_NODE_JOB_ID } from "./ci-workflow.ts";

/** The status contexts a synced repository reports: the verdict call, then the ci caller. */
export const SYNCED_CONTEXTS = [VERDICT_CONTEXT, CI_CONTEXT] as const;

/**
 * The status contexts a default branch may require, the check of a synced verdict first. The inline `verdict` job of a
 * repository that has not synced and `ci / checks` stay accepted while repositories migrate.
 */
export const REQUIRED_CONTEXTS = [
  VERDICT_CONTEXT,
  VERDICT_JOB_ID,
  CI_CONTEXT,
] as const;

/** {@link REQUIRED_CONTEXTS} as prose, for findings and messages. */
export const REQUIRED_CONTEXTS_TEXT = `${REQUIRED_CONTEXTS.slice(0, -1).join(", ")} or ${REQUIRED_CONTEXTS.at(-1)}`;

/** The status contexts a workflow reports: exact names, and the prefixes of the names a matrix or an expression completes. */
export interface ReportedContexts {
  /** Whether a run of the workflow reports `context`. */
  reports(context: string): boolean;
}

const REUSABLE_JOBS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\/ci-verdict\.yml@/, VERDICT_JOB_ID],
  [/\/ci-node\.yml@/, CI_NODE_JOB_ID],
];

/** The literal start of `name` when an expression or a matrix completes it, else undefined and the name is exact. */
function openPrefix(name: string, matrix: boolean): string | undefined {
  const expression = name.indexOf("${{");
  if (expression !== -1) return name.slice(0, expression);
  return matrix ? `${name} (` : undefined;
}

/**
 * The contexts the workflow `text` reports, as GitHub names them: a job's `name`, else its id, with a matrix or an
 * expression in the name reporting every name that starts with the literal part; a call to ci-verdict.yml or
 * ci-node.yml reports `<caller> / <job>`, and a call to any other reusable workflow every name under `<caller> / `.
 */
export function reportedContexts(text: string): ReportedContexts {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  const parsed: JsonValue = parseDocument(text).toJS();
  const jobs = isObject(parsed) ? optChild(parsed, "jobs") : undefined;
  for (const [id, job] of Object.entries(jobs ?? {})) {
    if (!isObject(job)) continue;
    const named = optStr(job, "name") ?? id;
    const uses = optStr(job, "uses");
    if (uses !== undefined) {
      const inner = REUSABLE_JOBS.find(([pattern]) => pattern.test(uses))?.[1];
      const open = openPrefix(named, false);
      if (open !== undefined) prefixes.push(open);
      else if (inner === undefined) prefixes.push(`${named} / `);
      else exact.add(`${named} / ${inner}`);
      continue;
    }
    const matrix = optChild(job, "strategy")?.["matrix"] !== undefined;
    const prefix = openPrefix(named, matrix);
    if (prefix === undefined) exact.add(named);
    else prefixes.push(prefix);
  }
  return {
    reports: (context) =>
      exact.has(context) ||
      prefixes.some((prefix) => context.startsWith(prefix)),
  };
}

/**
 * The contexts of `required` that `before` reports and `after` does not: the checks a change of the workflow stops
 * reporting, which leaves a ruleset waiting on a check that never comes. A context `before` never reported is not
 * lost, whether another app reports it or the ruleset is ahead of the workflow.
 */
export function lostContexts(
  required: ReadonlySet<string>,
  before: ReportedContexts,
  after: ReportedContexts,
): string[] {
  return [...required]
    .filter((context) => before.reports(context) && !after.reports(context))
    .toSorted((a, b) => a.localeCompare(b));
}
