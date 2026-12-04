import { isDeepStrictEqual } from "node:util";

import {
  isMap,
  isScalar,
  parseDocument,
  type Document,
  type YAMLMap,
} from "yaml";

import { sharedWorkflow } from "./workflow.ts";
import { isText, neededIds } from "./workflow-needs.ts";

/** The id of the job that calls ci-node.yml, which the verdict requires to have succeeded. */
export const CI_JOB_ID = "ci";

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

/** A job the verdict requires to have succeeded, and the planner condition under which it runs: none when it always runs. */
export interface RequiredJob {
  readonly id: string;
  readonly condition?: string;
}

/** What the verdict requires of a run beyond no failure: the jobs that must have succeeded and the planner condition that makes the run a draft. */
export interface VerdictGates {
  readonly required: readonly RequiredJob[];
  readonly draft?: string;
}

/** The gates of a caller that has `needs` and no planner: `ci` must have succeeded when it is there. */
function ciGates(needs: readonly string[]): VerdictGates {
  return { required: needs.includes(CI_JOB_ID) ? [{ id: CI_JOB_ID }] : [] };
}

/**
 * The `required` input as a YAML scalar. The unconditional jobs open a JSON list that a conditional job extends through
 * `format`, so the list is the ids whose planner condition holds in this run; none are written without an unconditional
 * job, since a conditional entry could not then say where its comma goes.
 */
function requiredInput(required: readonly RequiredJob[]): string | undefined {
  const always = required.flatMap(({ id, condition }) =>
    condition === undefined ? [`"${id}"`] : [],
  );
  const conditional = required.filter(
    ({ condition }) => condition !== undefined,
  );
  if (!always.length) return undefined;
  if (!conditional.length) return `'[${always.join(",")}]'`;
  const slots = conditional.map((_, index) => `{${index}}`).join("");
  const picks = conditional.map(
    ({ id, condition }) => `(${condition}) && ',"${id}"' || ''`,
  );
  return `\${{ format('[${always.join(",")}${slots}]', ${picks.join(", ")}) }}`;
}

/** The verdict job of a caller as an entry of `jobs:` needing `needs`: a call to ci-verdict.yml, which holds the runner and the steps. */
export function verdictJob(
  needs: readonly string[],
  gates: VerdictGates = ciGates(needs),
): string {
  const required = requiredInput(gates.required);
  return `  ${VERDICT_JOB_ID}:
    needs: [${needs.join(", ")}]
    if: \${{ !cancelled() }}
    permissions: {}
    uses: ${sharedWorkflow("ci-verdict.yml")}
    with:
      needs: \${{ toJSON(needs) }}
${required === undefined ? "" : `      required: ${required}\n`}${gates.draft === undefined ? "" : `      draft: \${{ ${gates.draft} }}\n`}`;
}

const PLANNER_OUTPUT = "needs\\.[A-Za-z_][\\w-]*\\.outputs\\.[A-Za-z_][\\w-]*";
const PLANNER_CLAUSE = `(?:${PLANNER_OUTPUT}\\s*(?:==|!=)\\s*'[^']*'|contains\\(\\s*fromJSON\\(\\s*${PLANNER_OUTPUT}\\s*\\)\\s*,\\s*'[^']*'\\s*\\))`;
const PLANNER_CONDITION = new RegExp(
  `^${PLANNER_CLAUSE}(?:\\s*(?:&&|\\|\\|)\\s*${PLANNER_CLAUSE})*$`,
);

/** The `if:` of `job` as an expression without its braces and line breaks, when it only compares planner outputs of `jobs` with literals or looks one up in a JSON list. */
function plannerCondition(
  job: YAMLMap,
  jobs: ReadonlySet<string>,
): string | undefined {
  const condition = job.get("if");
  if (!isText(condition)) return undefined;
  const expression = condition
    .replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!PLANNER_CONDITION.test(expression)) return undefined;
  const planners = [...expression.matchAll(/needs\.([A-Za-z_][\w-]*)\./g)];
  return planners.every(([, id]) => id !== undefined && jobs.has(id))
    ? expression
    : undefined;
}

/**
 * The gates of the caller whose jobs are `jobs`, read from the caller's own planning as the inline verdicts did: `ci`
 * must have succeeded, and so must each job whose `if:` only compares another job's outputs with literals or looks one
 * up in a JSON list, when that condition holds, so a planned job that was skipped fails the verdict. The conditions
 * are `needs.select.outputs.tests == 'true'` and `contains(fromJSON(needs.select.outputs.jobs), 'e2e')`. A job under
 * any other `if:` is not required: a report that runs under `always()` is no result to demand. The run is a draft when
 * a job exposing a `tier` output reports `draft`.
 */
export function verdictGates(jobs: YAMLMap): VerdictGates {
  const ids = new Set(
    jobs.items.flatMap(({ key }) =>
      isScalar(key) && key.value !== VERDICT_JOB_ID ? [String(key.value)] : [],
    ),
  );
  const required: RequiredJob[] = [];
  let draft: string | undefined;
  for (const { key, value } of jobs.items) {
    if (!isScalar(key) || !isMap(value) || !ids.has(String(key.value)))
      continue;
    const id = String(key.value);
    const condition = plannerCondition(value, ids);
    if (id === CI_JOB_ID)
      required.push(condition === undefined ? { id } : { id, condition });
    else if (condition !== undefined) required.push({ id, condition });
    const outputs = value.get("outputs", true);
    if (draft === undefined && isMap(outputs) && outputs.has("tier"))
      draft = `needs.${id}.outputs.tier == 'draft'`;
  }
  return { required, draft };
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
    `jobs:\n${verdictJob(needsAll ? listed : others, verdictGates(jobs))}`,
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
