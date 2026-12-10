import {
  isMap,
  isScalar,
  parseDocument,
  type Document,
  type Node,
  type YAMLMap,
} from "yaml";

import {
  hasRedundantAggregator,
  LEGACY_AGGREGATOR_ID,
} from "./ci-aggregator.ts";
import { CI_JOB_ID, setVerdict, VERDICT_JOB_ID } from "./ci-verdict.ts";
import type { TemplateRole } from "./template-agent-layer.ts";
import { sharedWorkflow, sharedWorkflowCall } from "./workflow.ts";

export const RENOVATE_SYNC_JOB_ID = "renovate-sync";
const MODULE_LOCKS_JOB_ID = "module-locks";
export const CI_RENOVATE_SYNC_REF = sharedWorkflow("ci-renovate-sync.yml");
export const MODULE_LOCKS_REF = sharedWorkflow("module-locks-renovate.yml");
/** The secrets the org-only maintenance jobs forward, so their shared workflows push with the release app's token and the push starts the pull request's checks. */
const RELEASE_APP_SECRETS = {
  RELEASE_APP_ID: "${{ secrets.RELEASE_APP_ID }}",
  RELEASE_APP_PRIVATE_KEY: "${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
};
/** {@link RELEASE_APP_SECRETS} as the `secrets:` block of a maintenance job in `ci.yml`. */
export const RELEASE_APP_SECRETS_YAML = `    secrets:\n${Object.entries(
  RELEASE_APP_SECRETS,
)
  .map(([name, value]) => `      ${name}: ${value}\n`)
  .join("")}`;

/** A job of `ci.yml` that calls a shared workflow needing the AntelopeJS App secrets, so only the full profile and the template source carry it. */
export interface MaintenanceJob {
  readonly id: string;
  readonly ref: string;
  readonly call: RegExp;
  readonly grants: Record<string, string>;
  /** The job as an entry of `jobs:`, which a missing job is added from. */
  readonly yaml: string;
}

export const RENOVATE_SYNC: MaintenanceJob = {
  id: RENOVATE_SYNC_JOB_ID,
  ref: CI_RENOVATE_SYNC_REF,
  call: sharedWorkflowCall("ci-renovate-sync.yml"),
  grants: { contents: "write" },
  yaml: `  ${RENOVATE_SYNC_JOB_ID}:
    if: >-
      github.event_name == 'pull_request'
      && startsWith(github.head_ref, 'renovate/')
      && github.event.pull_request.head.repo.full_name == github.repository
    permissions:
      contents: write
    uses: ${CI_RENOVATE_SYNC_REF}
${RELEASE_APP_SECRETS_YAML}`,
};

const MODULE_LOCKS: MaintenanceJob = {
  id: MODULE_LOCKS_JOB_ID,
  ref: MODULE_LOCKS_REF,
  call: sharedWorkflowCall("module-locks-renovate.yml"),
  grants: { contents: "read", actions: "read" },
  yaml: `  ${MODULE_LOCKS_JOB_ID}:
    needs: ${CI_JOB_ID}
    if: \${{ !cancelled() }}
    permissions:
      contents: read
      actions: read
    uses: ${MODULE_LOCKS_REF}
${RELEASE_APP_SECRETS_YAML}`,
};

const MAINTENANCE_JOBS = [RENOVATE_SYNC, MODULE_LOCKS] as const;

/** The maintenance jobs sync keeps in a caller of `template`'s role: the Renovate sync alone in the full profile, both in the template source, none in a scaffold. */
export function keptJobs(
  template: TemplateRole | undefined,
): readonly MaintenanceJob[] {
  if (template === "scaffold") return [];
  return template === "source" ? MAINTENANCE_JOBS : [RENOVATE_SYNC];
}

/** The ids of the jobs of `jobs` that call the shared workflow of `maintenance`, at any ref. */
export function callersOf(
  jobs: YAMLMap,
  maintenance: Pick<MaintenanceJob, "call">,
): string[] {
  return jobs.items.flatMap(({ key, value: job }) => {
    const uses = isMap(job) ? job.get("uses", true) : undefined;
    return isScalar(key) &&
      isScalar(uses) &&
      maintenance.call.test(String(uses.value))
      ? [String(key.value)]
      : [];
  });
}

function grants(job: YAMLMap, expected: Record<string, string>): boolean {
  const granted = job.get("permissions", true);
  const names = Object.keys(expected);
  return (
    isMap(granted) &&
    granted.items.length === names.length &&
    names.every((name) => granted.get(name) === expected[name])
  );
}

export function grant(
  document: Document,
  job: YAMLMap,
  expected: Record<string, string>,
): boolean {
  if (grants(job, expected)) return false;
  job.set("permissions", document.createNode(expected));
  return true;
}

function canonicalJob({ id, yaml }: Pick<MaintenanceJob, "id" | "yaml">): Node {
  const job = parseDocument(`jobs:\n${yaml}`).getIn(["jobs", id], true);
  if (!isMap(job)) throw new Error(`The canonical ${id} job is not a map`);
  return job;
}

/** Has `job` forward each of {@link RELEASE_APP_SECRETS} it does not pass yet; `secrets: inherit` already passes them. */
function forwardSecrets(document: Document, job: YAMLMap): boolean {
  const secrets = job.get("secrets", true);
  if (isScalar(secrets) && secrets.value === "inherit") return false;
  if (!isMap(secrets)) {
    job.set("secrets", document.createNode(RELEASE_APP_SECRETS));
    return true;
  }
  const missing = Object.entries(RELEASE_APP_SECRETS).filter(
    ([name]) => !secrets.has(name),
  );
  for (const [name, value] of missing) secrets.set(name, value);
  return missing.length > 0;
}

/** Adds the job `added` to `jobs`, before the verdict when `beforeVerdict` and there is one, else last. */
export function addJob(
  document: Document,
  jobs: YAMLMap,
  added: Pick<MaintenanceJob, "id" | "yaml">,
  beforeVerdict: boolean,
): void {
  const pair = document.createPair(added.id, canonicalJob(added));
  const verdict = beforeVerdict
    ? jobs.items.findIndex(
        ({ key }) => isScalar(key) && key.value === VERDICT_JOB_ID,
      )
    : -1;
  if (verdict === -1) jobs.add(pair);
  else jobs.items.splice(verdict, 0, pair);
}

/** Adds `maintenance` when no job calls its shared workflow, before the verdict when `beforeVerdict` and there is one; else gives each caller the grants it needs and the secrets it forwards. */
function ensureJob(
  document: Document,
  jobs: YAMLMap,
  maintenance: MaintenanceJob,
  beforeVerdict: boolean,
): boolean {
  const callers = callersOf(jobs, maintenance);
  if (!callers.length) {
    addJob(document, jobs, maintenance, beforeVerdict);
    return true;
  }
  let changed = false;
  for (const id of callers) {
    const job = jobs.get(id, true);
    if (!isMap(job)) continue;
    changed = grant(document, job, maintenance.grants) || changed;
    changed = forwardSecrets(document, job) || changed;
  }
  return changed;
}

/** Deletes every job calling a shared workflow of {@link MAINTENANCE_JOBS}, at any ref, and returns their ids. */
function dropMaintenanceJobs(jobs: YAMLMap): string[] {
  const dropped = MAINTENANCE_JOBS.flatMap((job) => callersOf(jobs, job));
  for (const id of dropped) jobs.delete(id);
  return dropped;
}

function dropRedundantAggregator(
  jobs: YAMLMap,
  kept: readonly MaintenanceJob[],
): string[] {
  const keep = new Set([
    CI_JOB_ID,
    VERDICT_JOB_ID,
    ...kept.flatMap((job) => {
      const callers = callersOf(jobs, job);
      return callers.length ? callers : [job.id];
    }),
  ]);
  if (!hasRedundantAggregator(jobs, CI_JOB_ID, keep)) return [];
  jobs.delete(LEGACY_AGGREGATOR_ID);
  return [LEGACY_AGGREGATOR_ID];
}

const AGGREGATOR_REMOVED = (job: string) =>
  `because it only re-aggregates ci, which already reports ci / checks. Replace ${LEGACY_AGGREGATOR_ID} with ci in the needs: of ${job}, then rerun antelopejs-sync.`;

const SCAFFOLD_REMOVED = (job: string, id: string) =>
  `because a project scaffolded from a template has no AntelopeJS App secrets for it. Remove ${id} from the needs: of ${job}, then rerun antelopejs-sync.`;

/**
 * Settles the org-only maintenance jobs of `template`'s role and the redundant aggregator, then has the verdict need
 * every job left. The jobs a scaffold drops are named in `removed` with what a `needs:` on one should read as.
 */
export function settleJobs(
  document: Document,
  jobs: YAMLMap,
  template: TemplateRole | undefined,
) {
  const kept = keptJobs(template);
  const dropped = template === "scaffold" ? dropMaintenanceJobs(jobs) : [];
  const added = kept.map((job) =>
    ensureJob(document, jobs, job, template !== undefined),
  );
  const aggregator = dropRedundantAggregator(jobs, kept);
  const verdict = setVerdict(document, jobs);
  return {
    changed:
      dropped.length > 0 ||
      added.includes(true) ||
      aggregator.length > 0 ||
      verdict,
    removed: {
      ...Object.fromEntries(dropped.map((id) => [id, SCAFFOLD_REMOVED])),
      ...Object.fromEntries(aggregator.map((id) => [id, AGGREGATOR_REMOVED])),
    },
  };
}
