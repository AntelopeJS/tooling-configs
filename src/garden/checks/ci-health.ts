import { perRepo, type Check } from "../check.ts";
import { GardenContext, type GardenRepo } from "../context.ts";
import type { WorkflowRun } from "../decode.ts";
import { finding, type Finding } from "../types.ts";

const DAY = 24 * 60 * 60 * 1000;
const WORKFLOW = "ci.yml";
const RED = new Set(["failure", "timed_out", "startup_failure"]);

/** The creation time of the oldest run of the unbroken red streak ending at the newest judged run. */
export function redSince(
  runs: readonly WorkflowRun[],
): WorkflowRun | undefined {
  const judged = runs.filter(
    ({ conclusion }) => conclusion === "success" || RED.has(conclusion ?? ""),
  );
  let oldest: WorkflowRun | undefined;
  for (const run of judged) {
    if (!RED.has(run.conclusion ?? "")) break;
    oldest = run;
  }
  return oldest;
}

async function red(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  const branch = repo.defaultBranch;
  const runs = await context.branchRuns(repo, WORKFLOW, branch);
  const since = runs === undefined ? undefined : redSince(runs);
  if (
    since === undefined ||
    context.api.now().getTime() - since.createdAt <= DAY
  )
    return [];
  return [
    finding(
      { repo: repo.name, check: "red-branch", subject: branch },
      `${WORKFLOW} has been red on ${branch} since ${new Date(since.createdAt).toISOString()}: ${since.url}`,
      `${WORKFLOW} is green on ${branch}.`,
    ),
  ];
}

export const redBranch: Check = {
  id: "red-branch",
  async run(context) {
    return perRepo(await context.scope(), (repo) => red(context, repo));
  },
};
