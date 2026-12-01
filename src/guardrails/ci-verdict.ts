import { isDeepStrictEqual } from "node:util";

import {
  isMap,
  isScalar,
  parseDocument,
  type Document,
  type YAMLMap,
} from "yaml";

import { sharedWorkflow } from "./workflow.ts";
import { neededIds } from "./workflow-needs.ts";

/** The caller job the merge queue waits for: it needs every other job of the file, so none is a result the queue merges past. */
export const VERDICT_JOB_ID = "verdict";

/** The `workflow_dispatch` trigger of a caller, whose `nightly` input runs the nightly tier on a branch. */
export const DISPATCH_TRIGGER = `  workflow_dispatch:
    inputs:
      nightly:
        description: Run the nightly tier, with the Windows jobs and Stress
        type: boolean
        default: false
`;

/** The value of the caller's `nightly` input, which forwards the dispatch input to ci-node.yml and is `false` on any other event. */
export const NIGHTLY_INPUT = "${{ inputs.nightly == true }}";

/** The check a synced verdict reports: the caller job id, then the id of the job ci-verdict.yml runs. */
export const VERDICT_CONTEXT = `${VERDICT_JOB_ID} / ${VERDICT_JOB_ID}`;

/** The verdict job of a caller as an entry of `jobs:` needing `needs`: a call to ci-verdict.yml, which holds the runner and the steps. */
export function verdictJob(needs: readonly string[]): string {
  return `  ${VERDICT_JOB_ID}:
    needs: [${needs.join(", ")}]
    if: \${{ !cancelled() }}
    permissions: {}
    uses: ${sharedWorkflow("ci-verdict.yml")}
    with:
      needs: \${{ toJSON(needs) }}
`;
}

/** Whether the `verdict` job of the workflow `text` is the call {@link verdictJob} writes, which reports {@link VERDICT_CONTEXT} and never the bare `verdict`. */
export function callsVerdictWorkflow(text: string): boolean {
  return (
    parseDocument(text).getIn(["jobs", VERDICT_JOB_ID, "uses"]) ===
    sharedWorkflow("ci-verdict.yml")
  );
}

/**
 * Gives `jobs` a `verdict` job that is a call to ci-verdict.yml needing every other job. A missing verdict gets the
 * canonical job; an existing one is replaced in place by the canonical job when it differs, whatever it ran before,
 * since a call to a reusable workflow allows no `runs-on`, `steps`, `name` or `env`. The needs order of an existing
 * verdict stays when it already lists every other job.
 */
export function setVerdict(document: Document, jobs: YAMLMap): boolean {
  const others = jobs.items.flatMap(({ key }) =>
    isScalar(key) && key.value !== VERDICT_JOB_ID ? [String(key.value)] : [],
  );
  const verdict = jobs.get(VERDICT_JOB_ID, true);
  const listed = isMap(verdict) ? neededIds(verdict) : [];
  const needed = new Set(listed);
  const needsAll =
    needed.size === others.length && others.every((id) => needed.has(id));
  const canonical = parseDocument(
    `jobs:\n${verdictJob(needsAll ? listed : others)}`,
  ).getIn(["jobs", VERDICT_JOB_ID], true);
  if (
    isMap(verdict) &&
    isMap(canonical) &&
    isDeepStrictEqual(verdict.toJS(document), canonical.toJS(document))
  )
    return false;
  jobs.set(VERDICT_JOB_ID, canonical);
  return true;
}

/**
 * Throws when a job of `jobs` in the workflow at `path` needs the verdict, naming each such job: the verdict needs every
 * other job, so having it need that job back writes a cycle GitHub rejects.
 */
export function assertNothingNeedsVerdict(jobs: YAMLMap, path: string): void {
  const dependents = jobs.items.flatMap(({ key, value }) =>
    isScalar(key) &&
    key.value !== VERDICT_JOB_ID &&
    isMap(value) &&
    neededIds(value).includes(VERDICT_JOB_ID)
      ? [String(key.value)]
      : [],
  );
  if (!dependents.length) return;
  throw new Error(
    dependents
      .map(
        (id) =>
          `${path}: job ${id} needs ${VERDICT_JOB_ID}, which needs every other job, so the two would form a cycle GitHub rejects. Remove ${VERDICT_JOB_ID} from the needs: of ${id}, then rerun antelopejs-sync.`,
      )
      .join("\n"),
  );
}

/** The jobs the `verdict` job of the workflow `text` needs, none when it has no verdict or does not parse. */
function verdictNeeds(text: string): string[] {
  const verdict = parseDocument(text).getIn(["jobs", VERDICT_JOB_ID], true);
  return isMap(verdict) ? neededIds(verdict) : [];
}

/**
 * A note naming each job of `current` that the verdict of `content` needs and the verdict of `current` did not, so a drift
 * report says which result the merge queue merged past, or that `current` has no verdict at all. A job sync adds or
 * renames is not one the verdict missed, and a file sync leaves unchanged gets no note.
 */
export function verdictNotes(
  path: string,
  current: string | undefined,
  content: string,
): string[] {
  if (current === undefined || current === content) return [];
  const jobs = parseDocument(current).get("jobs", true);
  if (isMap(jobs) && !jobs.has(VERDICT_JOB_ID))
    return [
      `${path}: has no ${VERDICT_JOB_ID} job, so the merge queue merges past every result. Sync adds one that needs every other job.`,
    ];
  const before = new Set(verdictNeeds(current));
  const missing = verdictNeeds(content).filter(
    (id) => isMap(jobs) && jobs.has(id) && !before.has(id),
  );
  return missing.length
    ? [
        `${path}: ${VERDICT_JOB_ID} does not need ${missing.join(", ")}, so the merge queue merges past ${missing.length === 1 ? "its result" : "their results"}. Sync adds ${missing.length === 1 ? "it" : "them"} to the needs: of ${VERDICT_JOB_ID}.`,
      ]
    : [];
}
