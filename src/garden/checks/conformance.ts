import { CI_RENOVATE_SYNC_REF } from "../../guardrails/ci-maintenance.ts";
import {
  CI_CONTEXT,
  CI_NODE_REF,
  CI_PATH,
} from "../../guardrails/ci-workflow.ts";
import { CI_JOB_ID } from "../../guardrails/ci-verdict.ts";
import {
  REQUIRED_CONTEXTS,
  REQUIRED_CONTEXTS_TEXT,
} from "../../guardrails/ci-contexts.ts";
import {
  ciNodeCallers,
  ciRenovateSyncCallers,
  olderMajorCalls,
  SHARED_WORKFLOWS_TAG,
} from "../../guardrails/workflow.ts";
import {
  RENOVATE_CONFIGS,
  RENOVATE_PRESET,
} from "../../guardrails/renovate.ts";
import type { GardenApi } from "../api.ts";
import type { PackageJson } from "../decode.ts";
import { PartialFailure, perRepo, scanEach, type Check } from "../check.ts";
import { GardenContext, ORG, type GardenRepo } from "../context.ts";
import { TOOLING_PACKAGE, tooling } from "../npm.ts";
import { finding, found, type CheckResult, type Finding } from "../types.ts";

const CHECK = "conformance";
const DAY = 24 * 60 * 60 * 1000;
const MEND_EXEMPT = new Set(["k8s-gitops-infra"]);
/** Repositories whose CI is not a ci-node.yml caller: tooling-configs shards its tests and checks its docs action at HEAD, which ci-node.yml cannot do, and .github calls its own local workflows from checks.yml. */
const CI_CALLER_EXEMPT = new Set(["tooling-configs", ".github"]);

function problem(
  repo: GardenRepo,
  subject: string,
  evidence: string,
  doneMeans: string,
): Finding {
  return finding(
    { repo: repo.name, check: CHECK, subject },
    evidence,
    doneMeans,
  );
}

async function ciCaller(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  if (CI_CALLER_EXEMPT.has(repo.name)) return [];
  const text = await context.file(repo, CI_PATH);
  if (text === undefined)
    return [
      problem(
        repo,
        "ci-caller",
        `${CI_PATH} does not exist.`,
        `${CI_PATH} has a job calling ${CI_NODE_REF}.`,
      ),
    ];
  const callers = ciNodeCallers(text);
  if (!callers.length)
    return [
      problem(
        repo,
        "ci-caller",
        `${CI_PATH} has no job calling ci-node.yml.`,
        `${CI_PATH} has a job calling ${CI_NODE_REF}.`,
      ),
    ];
  const findings: Finding[] = [];
  const older = new Set(olderMajorCalls(text));
  const offRef = callers.filter(
    ({ uses }) => uses !== CI_NODE_REF && !older.has(uses),
  );
  if (offRef.length && !callers.some(({ uses }) => uses === CI_NODE_REF))
    findings.push(
      problem(
        repo,
        "ci-caller",
        `${CI_PATH} calls ${offRef[0].uses}.`,
        `The caller uses ${CI_NODE_REF}.`,
      ),
    );
  if (!callers.some(({ id, named }) => id === CI_JOB_ID && !named))
    findings.push(
      problem(
        repo,
        "ci-job-id",
        `The caller job is ${callers[0].id}${callers[0].named ? " with a name" : ""}, so the check is not reported as ${CI_CONTEXT}.`,
        `antelopejs-sync has renamed the caller job to ${CI_JOB_ID} and removed its name.`,
      ),
    );
  const syncCallers = ciRenovateSyncCallers(text);
  const syncOffRef = syncCallers.filter(({ uses }) => !older.has(uses));
  if (
    (syncOffRef.length || !syncCallers.length) &&
    !syncCallers.some(({ uses }) => uses === CI_RENOVATE_SYNC_REF)
  )
    findings.push(
      problem(
        repo,
        "ci-renovate-sync",
        syncOffRef.length
          ? `${CI_PATH} calls ${syncOffRef[0].uses}.`
          : `${CI_PATH} has no job calling ci-renovate-sync.yml.`,
        `${CI_PATH} has a job calling ${CI_RENOVATE_SYNC_REF}.`,
      ),
    );
  return findings;
}

/** The first tooling-configs range the repository's manifests declare. */
function declaredTooling(
  manifests: readonly PackageJson[],
): string | undefined {
  return manifests
    .map(({ tooling: declared }) => declared)
    .find((declared) => declared !== undefined);
}

const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/**
 * Calls to a shared workflow at a major older than the one sync writes, in any workflow file: the release train only moves preview pins
 * and the sync caller only runs on a Renovate PR, so a repository whose range excludes the release that moved the tag stays on the old major.
 */
async function workflowMajor(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  const paths = (await context.tree(repo)).filter((candidate) =>
    WORKFLOW_FILE.test(candidate),
  );
  const texts = await context.texts(repo, paths);
  const lagging = paths.flatMap((path, index) =>
    olderMajorCalls(texts[index] ?? "").map((call) => `${path} calls ${call}`),
  );
  if (!lagging.length) return [];
  const range = declaredTooling(await context.packages(repo));
  return [
    problem(
      repo,
      "workflow-major",
      `${lagging.join("; ")}. ${TOOLING_PACKAGE} is ${range ?? "not declared"}.`,
      `No call to a shared workflow is on a major tag older than @${SHARED_WORKFLOWS_TAG}: ${TOOLING_PACKAGE} is bumped to a release that writes @${SHARED_WORKFLOWS_TAG} and antelopejs-sync has run.`,
    ),
  ];
}

async function renovateConfig(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  const tree = await context.tree(repo);
  const path = RENOVATE_CONFIGS.find((candidate) => tree.includes(candidate));
  const text = path === undefined ? undefined : await context.file(repo, path);
  if (text !== undefined && RENOVATE_PRESET.test(text)) return [];
  if (path === "renovate.json5" && repo.name === ".github") return [];
  return [
    problem(
      repo,
      "renovate-config",
      path === undefined
        ? "No Renovate configuration file."
        : `${path} does not extend the AntelopeJS preset.`,
      "renovate.json extends github>AntelopeJS/.github:renovate.json5.",
    ),
  ];
}

const LOCK_ENTRY =
  /'?@antelopejs\/tooling-configs'?:\s*\n\s+specifier:[^\n]*\n\s+version:\s*'?(\d[^\s'(]*)/;

/** The version the lockfile resolves, or the declared version when there is no pnpm lockfile. */
async function installed(
  context: GardenContext,
  repo: GardenRepo,
  range: string,
): Promise<string> {
  const lock = await context.file(repo, "pnpm-lock.yaml");
  return lock?.match(LOCK_ENTRY)?.[1] ?? range.replace(/^[^\d]*/, "");
}

async function toolingVersion(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  const manifests = await context.packages(repo);
  if (manifests.some(({ name }) => name === TOOLING_PACKAGE)) return [];
  const range = declaredTooling(manifests);
  const latest = await tooling(context);
  const done = `@antelopejs/tooling-configs is ${latest} or a Renovate PR bumping it is under 7 days old.`;
  if (range === undefined)
    return [
      problem(
        repo,
        "tooling-configs",
        "@antelopejs/tooling-configs is not a dependency.",
        done,
      ),
    ];
  if ((await installed(context, repo, range)) === latest) return [];
  const now = context.api.now().getTime();
  const fresh = (await context.openPulls(repo)).some(
    (pull) =>
      pull.author === "renovate[bot]" &&
      [pull.title, pull.body].some((text) => text.includes(TOOLING_PACKAGE)) &&
      now - pull.createdAt < 7 * DAY,
  );
  return fresh
    ? []
    : [
        problem(
          repo,
          "tooling-configs",
          `Declared ${range}, latest is ${latest}, and no Renovate PR under 7 days old bumps it.`,
          done,
        ),
      ];
}

async function checksStatus(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  const branch = repo.defaultBranch;
  const live = (await context.workflowRuns(repo, "ci.yml", branch, "", ""))
    ?.filter(({ event }) => event === "push" || event === "schedule")
    .at(0);
  if (live && live.status !== "completed") return [];
  const [latest] = (await context.branchRuns(repo, "ci.yml", branch)) ?? [];
  const runs = (
    await context.checkRuns(repo, latest?.headSha || branch)
  ).filter(
    ({ name }) =>
      name === "checks" ||
      REQUIRED_CONTEXTS.some((context) => context === name),
  );
  const reported = REQUIRED_CONTEXTS.map((context) =>
    runs.find(({ name }) => name === context),
  ).find((run) => run !== undefined);
  if (reported === undefined)
    return [
      problem(
        repo,
        "checks-context",
        `${branch} reports ${runs.length ? runs.map(({ name }) => name).join(", ") : "no checks"} instead of ${REQUIRED_CONTEXTS_TEXT}.`,
        `The latest run on ${branch} reports ${REQUIRED_CONTEXTS_TEXT}.`,
      ),
    ];
  return reported.conclusion === "success"
    ? []
    : [
        problem(
          repo,
          "checks-red",
          `${reported.name} on ${branch} is ${reported.conclusion ?? "pending"}: ${reported.url}`,
          `${reported.name} is green on ${branch}.`,
        ),
      ];
}

const BRANCH_CLEANUP = "delete-branch-on-merge";

async function branchCleanup(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  return (await context.deletesBranchOnMerge(repo))
    ? []
    : [
        problem(
          repo,
          BRANCH_CLEANUP,
          "delete_branch_on_merge is off, so merged head branches stay behind.",
          "delete_branch_on_merge is on; antelopejs-garden --apply turns it on.",
        ),
      ];
}

/** Reported as a conformance finding, but read apart so a token that cannot see merge settings hides no other finding. */
export const deleteBranchOnMerge: Check = {
  id: BRANCH_CLEANUP,
  async run(context) {
    return perRepo(await context.scope(), (repo) =>
      branchCleanup(context, repo),
    );
  },
};

/** Turns `delete_branch_on_merge` on for each repository a finding reports it off on, and writes nothing else; returns the writes that failed. */
export async function applySettings(
  api: GardenApi,
  findings: readonly Finding[],
): Promise<string[]> {
  const failed: string[] = [];
  for (const entry of findings)
    if (entry.check === CHECK && entry.subject === BRANCH_CLEANUP)
      await api
        .send("PATCH", `/repos/${ORG}/${entry.repo}`, {
          delete_branch_on_merge: true,
        })
        .catch((error: unknown) => {
          failed.push(
            `${entry.repo}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
  return failed;
}

async function scan(
  context: GardenContext,
  repo: GardenRepo,
): Promise<Finding[]> {
  return [
    ...(await ciCaller(context, repo)),
    ...(await workflowMajor(context, repo)),
    ...(await renovateConfig(context, repo)),
    ...(await toolingVersion(context, repo)),
    ...(await checksStatus(context, repo)),
  ];
}

async function newRepos(context: GardenContext): Promise<Finding[]> {
  return (await context.repos())
    .filter(
      (repo) =>
        repo.pack === "none" &&
        repo.language === "TypeScript" &&
        (repo.tier === "N1" || repo.tier === "N2" || repo.tier === "N3"),
    )
    .map((repo) =>
      problem(
        repo,
        "new",
        "A TypeScript repository in N1-N3 without the guardrail pack.",
        "The repository runs antelopejs-sync and its pack property is full or template.",
      ),
    );
}

async function mendSelection(context: GardenContext): Promise<Finding[]> {
  const active = await context.renovateRepos();
  return (await context.repos())
    .filter(
      (repo) =>
        repo.tier !== "N4" &&
        !MEND_EXEMPT.has(repo.name) &&
        !active.has(repo.name),
    )
    .map((repo) =>
      problem(
        repo,
        "renovate-app",
        "No issue or pull request from the Renovate app: the repository is not in the app's selection.",
        "Antony adds the repository to the Mend Renovate app's selected repositories.",
      ),
    );
}

/** The findings listed over the whole organization, each with the subject a failure to list it is named by. */
const ORG_WIDE = [
  ["new", newRepos],
  ["renovate-app", mendSelection],
] as const;

export const conformance: Check = {
  id: CHECK,
  async run(context): Promise<CheckResult> {
    const { results, failures } = await scanEach(
      await context.scope(),
      (repo) => scan(context, repo),
    );
    const extra: Finding[] = [];
    for (const [subject, list] of ORG_WIDE)
      try {
        extra.push(...(await list(context)));
      } catch (error) {
        failures.push(
          `${subject}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    if (failures.length)
      throw new PartialFailure([...results, ...extra], failures);
    return found([...results, ...extra]);
  },
};
