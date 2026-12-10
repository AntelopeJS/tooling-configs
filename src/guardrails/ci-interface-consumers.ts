import { isMap, isScalar, type Document, type YAMLMap } from "yaml";

import { addJob, callersOf, grant } from "./ci-maintenance.ts";
import { sharedWorkflow, sharedWorkflowCall } from "./workflow.ts";

const INTERFACE_CONSUMERS_ID = "interface-consumers";
const INTERFACE_CONSUMERS_REF = sharedWorkflow("interface-consumers.yml");
const DIRECTORY_INPUT = "interface-directory";
const CALL = { call: sharedWorkflowCall("interface-consumers.yml") };

function normalizeDirectory(directory: string): string {
  const trimmed = directory.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  return trimmed === "" ? "." : trimmed;
}

function callerDirectory(job: YAMLMap): string | undefined {
  const inputs = job.get("with", true);
  if (!isMap(inputs) || !inputs.has(DIRECTORY_INPUT)) return ".";
  const directory = inputs.get(DIRECTORY_INPUT, true);
  return isScalar(directory)
    ? normalizeDirectory(String(directory.value))
    : undefined;
}

function jobId(directory: string): string {
  return directory === "."
    ? INTERFACE_CONSUMERS_ID
    : `${directory.split("/").at(-1)}-consumers`;
}

function callerYaml(id: string, directory: string): string {
  return `  ${id}:
    permissions:
      contents: read
    uses: ${INTERFACE_CONSUMERS_REF}
${directory === "." ? "" : `    with:\n      ${DIRECTORY_INPUT}: ${directory}\n`}`;
}

function pinCaller(document: Document, job: YAMLMap, directory: string) {
  let changed = false;
  if (job.get("uses") !== INTERFACE_CONSUMERS_REF) {
    job.set("uses", INTERFACE_CONSUMERS_REF);
    changed = true;
  }
  changed = grant(document, job, { contents: "read" }) || changed;
  const inputs = job.get("with", true);
  if (
    directory !== "." &&
    isMap(inputs) &&
    inputs.get(DIRECTORY_INPUT) !== directory
  ) {
    inputs.set(DIRECTORY_INPUT, directory);
    changed = true;
  }
  return changed;
}

/**
 * Gives each of `directories`, the directories of the repository's interface packages relative to the root (`.` for the
 * root package), a job calling interface-consumers.yml. A job that already calls it for that directory, at any ref,
 * keeps its id and every key sync does not own, such as `needs` and `if`; sync pins its `uses` and gives it `contents: read`,
 * and sets its `interface-directory` input when the directory is not `.`. A missing job is added before the verdict,
 * named `interface-consumers` for `.` and after the directory otherwise (`packages/interface-a` is
 * `interface-a-consumers`). Throws when that id belongs to a job that is not such a caller. A job calling it for a
 * directory outside `directories` is left alone. Returns whether the workflow changed.
 */
export function settleInterfaceConsumers(
  document: Document,
  jobs: YAMLMap,
  directories: readonly string[],
  path: string,
): boolean {
  const callers = callersOf(jobs, CALL);
  let changed = false;
  for (const directory of directories) {
    const existing = callers.filter((id) => {
      const job = jobs.get(id, true);
      return isMap(job) && callerDirectory(job) === directory;
    });
    for (const id of existing) {
      const job = jobs.get(id, true);
      if (isMap(job)) changed = pinCaller(document, job, directory) || changed;
    }
    if (existing.length) continue;
    const id = jobId(directory);
    if (jobs.has(id))
      throw new Error(
        `${path}: a job named ${id} already exists and does not call interface-consumers.yml for ${directory}. Rename it, then rerun antelopejs-sync.`,
      );
    addJob(document, jobs, { id, yaml: callerYaml(id, directory) }, true);
    changed = true;
  }
  return changed;
}
