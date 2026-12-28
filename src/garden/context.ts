import { ApiError, type GardenApi, type Graphql } from "./api.ts";
import {
  alert,
  annotation,
  branch,
  checkRuns,
  adminLogins,
  logins,
  orgRepo,
  packageJson,
  pullRequest,
  workflowRun,
  type Alert,
  type Annotation,
  type Branch,
  type CheckRun,
  type OrgRepo,
  type PackageJson,
  type PullRequest,
  type WorkflowRun,
} from "./decode.ts";
import {
  child,
  children,
  flag,
  object,
  optStr,
  str,
  type JsonObject,
  type JsonValue,
} from "./json.ts";
import {
  blobTexts,
  branchHistories,
  deletesBranchOnMerge,
  lastChange,
  renovatingRepos,
  type BranchHistory,
  type RepoRef,
} from "./graph.ts";

export const ORG = "AntelopeJS";

/** Check suites a {@link SUITE_ANNOTATIONS} query reads: about 5 GraphQL points, and 25 suites of 46 check runs exceed GitHub's resource limits. */
const SUITES_PER_QUERY = 10;
/** {@link SUITE_ANNOTATIONS} queries a repository has in flight: with six repositories read at once, 24 of the 100 concurrent requests GitHub allows. */
const SUITE_QUERIES = 4;
/** Every conclusion but SKIPPED: a check run that never started has no annotation, and about 40% of them are skipped. */
const RAN =
  "ACTION_REQUIRED CANCELLED FAILURE NEUTRAL STALE STARTUP_FAILURE SUCCESS TIMED_OUT".split(
    " ",
  );
const SUITE_ANNOTATIONS = `query ($ids: [ID!]!, $after: String, $ran: [CheckConclusionState!]) {
  nodes(ids: $ids) {
    ... on CheckSuite {
      id
      checkRuns(first: 50, after: $after, filterBy: { checkType: ALL, conclusions: $ran }) {
        nodes {
          id
          annotations(first: 100) {
            nodes { annotationLevel title message }
            pageInfo { hasNextPage endCursor }
          }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;
const ANNOTATIONS = `query ($id: ID!, $after: String) {
  node(id: $id) {
    ... on CheckRun {
      annotations(first: 100, after: $after) {
        nodes { annotationLevel title message }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;
const PACKS = ["full", "template", "none"] as const;
const TIERS = ["N1", "N2", "N3", "N4"] as const;

type Pack = (typeof PACKS)[number];
type Tier = (typeof TIERS)[number];

export interface GardenRepo extends OrgRepo {
  pack: Pack | undefined;
  tier: Tier | undefined;
}

/** `dms-cicd` and every `cms*` repository are being archived and are never read. */
function isUntouchable(name: string): boolean {
  return name === "dms-cicd" || name.startsWith("cms");
}

function isInScope(repo: GardenRepo): boolean {
  return (
    (repo.pack === "full" || repo.pack === "template") &&
    (repo.tier === "N1" || repo.tier === "N2" || repo.tier === "N3")
  );
}

function repoRef(repo: GardenRepo): RepoRef {
  return { owner: ORG, name: repo.name };
}

function isMissing(error: Error): boolean {
  return error instanceof ApiError && error.status === 404;
}

export class Memo<T> {
  private readonly values = new Map<string, Promise<T>>();

  get(key: string, make: () => Promise<T>): Promise<T> {
    let value = this.values.get(key);
    if (value === undefined) {
      value = make();
      this.values.set(key, value);
    }
    return value;
  }

  /** The value of each item, in the order of `items`; `make` gets the items not yet asked for and answers in their order. */
  many<I>(
    items: readonly I[],
    key: (item: I) => string,
    make: (missing: I[]) => Promise<T[]>,
  ): Promise<T[]> {
    const missing = [
      ...new Map(
        items
          .filter((item) => !this.values.has(key(item)))
          .map((item) => [key(item), item]),
      ).values(),
    ];
    if (missing.length) {
      const made = make(missing);
      for (const [index, item] of missing.entries())
        this.values.set(
          key(item),
          made.then((values) => values[index]),
        );
    }
    return Promise.all(
      items.map((item) =>
        this.get(key(item), async () => (await make([item]))[0]),
      ),
    );
  }
}

/** Runs `run` on each item, `limit` at once, and returns the results in item order. An item `run` adds to `items` is run too. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function pack(value: string | undefined): Pack | undefined {
  return PACKS.find((candidate) => candidate === value);
}

function tier(value: string | undefined): Tier | undefined {
  return TIERS.find((candidate) => candidate === value);
}

function propertyValues(entries: JsonValue[]): Map<string, JsonObject> {
  const byRepo = new Map<string, JsonObject>();
  for (const entry of entries) {
    const source = object(entry, "property values");
    const values: JsonObject = {};
    for (const property of children(source, "properties"))
      values[str(property, "property_name")] = property.value ?? null;
    byRepo.set(str(source, "repository_name"), values);
  }
  return byRepo;
}

/** Reads GitHub and npm through one memoised seam, so every check shares each answer. */
export class GardenContext {
  readonly api: GardenApi;
  private readonly listing = new Memo<GardenRepo[]>();
  private readonly trees = new Memo<string[]>();
  private readonly files = new Memo<string | undefined>();
  private readonly manifests = new Memo<PackageJson[]>();
  private readonly runs = new Memo<WorkflowRun[] | undefined>();
  private readonly checks = new Memo<CheckRun[]>();
  private readonly queueRuns = new Memo<WorkflowRun[] | undefined>();
  private readonly pulls = new Memo<PullRequest[]>();
  private readonly alertLists = new Memo<Alert[] | undefined>();
  private readonly packuments = new Memo<JsonValue | undefined>();
  private readonly searches = new Memo<Set<string>>();
  private readonly branchLists = new Memo<Branch[]>();
  private readonly cleanups = new Memo<boolean>();
  private readonly pathChanges = new Memo<number | undefined>();

  private readonly graphql: Graphql = (query, variables) =>
    this.api.graphql(query, variables);

  constructor(api: GardenApi) {
    this.api = api;
  }

  /** Non-archived repositories, untouchable ones removed, joined with their `pack` and `tier` properties. */
  async repos(): Promise<GardenRepo[]> {
    return (await this.listed()).filter((repo) => !repo.archived);
  }

  /** Names of archived repositories, which the Registry must not list. */
  async archived(): Promise<Set<string>> {
    return new Set(
      (await this.listed())
        .filter((repo) => repo.archived)
        .map((repo) => repo.name),
    );
  }

  private listed(): Promise<GardenRepo[]> {
    return this.listing.get(ORG, async () => {
      const [repos, values] = await Promise.all([
        this.api.pages(`/orgs/${ORG}/repos?type=all`),
        this.api.pages(`/orgs/${ORG}/properties/values`),
      ]);
      const properties = propertyValues(values);
      return repos
        .map(orgRepo)
        .filter((repo) => !isUntouchable(repo.name))
        .map((repo) => {
          const own = properties.get(repo.name) ?? {};
          return {
            ...repo,
            pack: pack(optStr(own, "pack")),
            tier: tier(optStr(own, "tier")),
          };
        })
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    });
  }

  async scope(): Promise<GardenRepo[]> {
    return (await this.repos()).filter(isInScope);
  }

  /**
   * Completed runs of a workflow that judge a branch, newest first: its pushes, and the nightly schedule, which runs on
   * the default branch. The merge queue's `merge_group` runs are on temporary branches and are not listed.
   * Undefined when the workflow does not exist.
   */
  async branchRuns(
    repo: GardenRepo,
    workflow: string,
    branch: string,
  ): Promise<WorkflowRun[] | undefined> {
    const runs = await this.judgingRuns(repo, workflow, branch);
    return runs?.filter(({ status }) => status === "completed");
  }

  /** {@link branchRuns}, with the runs still queued or in progress. */
  async judgingRuns(
    repo: GardenRepo,
    workflow: string,
    branch: string,
  ): Promise<WorkflowRun[] | undefined> {
    const runs = await this.workflowRuns(repo, workflow, branch, "");
    return runs?.filter(
      ({ event }) => event === "push" || event === "schedule",
    );
  }

  tree(repo: GardenRepo): Promise<string[]> {
    return this.trees.get(repo.name, async () => {
      const body = object(
        await this.api.json(
          `/repos/${ORG}/${repo.name}/git/trees/${repo.defaultBranch}?recursive=1`,
        ),
        "tree",
      );
      return children(body, "tree").map((entry) => str(entry, "path"));
    });
  }

  async file(
    repo: GardenRepo,
    path: string,
    ref = repo.defaultBranch,
  ): Promise<string | undefined> {
    const [text] = await this.texts(repo, [path], ref);
    return text;
  }

  /** The text of each path at the ref, undefined where none exists, read through GraphQL 50 paths a query. */
  texts(
    repo: GardenRepo,
    paths: readonly string[],
    ref = repo.defaultBranch,
  ): Promise<(string | undefined)[]> {
    return this.files.many(
      paths,
      (path) => `${repo.name}:${ref}:${path}`,
      async (missing) =>
        Promise.all(
          (await blobTexts(this.graphql, repoRef(repo), ref, missing)).map(
            (blob, index) =>
              blob.kind === "unread"
                ? this.restText(repo, missing[index], ref)
                : blob.kind === "text"
                  ? blob.text
                  : undefined,
          ),
        ),
    );
  }

  private async restText(
    repo: GardenRepo,
    path: string,
    ref: string,
  ): Promise<string | undefined> {
    try {
      return await this.api.text(
        `/repos/${ORG}/${repo.name}/contents/${path}?ref=${encodeURIComponent(ref)}`,
      );
    } catch (error) {
      if (error instanceof Error && isMissing(error)) return undefined;
      throw error;
    }
  }

  /** Every `package.json` within three levels, `node_modules` excluded. */
  packages(repo: GardenRepo): Promise<PackageJson[]> {
    return this.manifests.get(repo.name, async () => {
      const paths = (await this.tree(repo)).filter(
        (path) =>
          /(?:^|\/)package\.json$/.test(path) &&
          !path.includes("node_modules/") &&
          path.split("/").length <= 3,
      );
      const texts = await this.texts(repo, paths);
      return paths.flatMap((path, index) => {
        const text = texts[index];
        return text === undefined ? [] : [packageJson(path, text)];
      });
    });
  }

  /** Runs of a workflow file on a branch, those of `event` only unless it is empty, newest first, whatever their status; undefined when the workflow does not exist. */
  workflowRuns(
    repo: GardenRepo,
    workflow: string,
    branch: string,
    event: string,
  ): Promise<WorkflowRun[] | undefined> {
    return this.runs.get(
      `${repo.name}:${workflow}:${branch}:${event}`,
      async () => {
        try {
          const filter = event === "" ? "" : `&event=${event}`;
          const body = await this.api.json(
            `/repos/${ORG}/${repo.name}/actions/workflows/${workflow}/runs?branch=${branch}${filter}&per_page=100`,
          );
          return children(object(body, "runs"), "workflow_runs").map((run) =>
            workflowRun(run),
          );
        } catch (error) {
          if (error instanceof Error && isMissing(error)) return undefined;
          throw error;
        }
      },
    );
  }

  /**
   * Completed `merge_group` runs of a workflow created on or after the UTC day of `since`, in milliseconds, in one
   * paged listing; undefined when the workflow does not exist.
   */
  mergeQueueRuns(
    repo: GardenRepo,
    workflow: string,
    since: number,
  ): Promise<WorkflowRun[] | undefined> {
    const day = new Date(since).toISOString().slice(0, 10);
    return this.queueRuns.get(`${repo.name}:${workflow}:${day}`, async () => {
      try {
        return (
          await this.api.pages(
            `/repos/${ORG}/${repo.name}/actions/workflows/${workflow}/runs?event=merge_group&status=completed&created=%3E%3D${day}`,
            "workflow_runs",
          )
        ).map(workflowRun);
      } catch (error) {
        if (error instanceof Error && isMissing(error)) return undefined;
        throw error;
      }
    });
  }

  /**
   * The annotations of every check run of each check suite, those of earlier attempts included, keyed by the suite's
   * node id. Read through GraphQL, {@link SUITES_PER_QUERY} suites a query, so the REST budget is left to the other
   * checks.
   */
  async suiteAnnotations(
    suiteIds: readonly string[],
  ): Promise<Map<string, Annotation[]>> {
    const notes = new Map<string, Annotation[]>();
    const pending: { ids: string[]; after: string | null }[] = [];
    for (let start = 0; start < suiteIds.length; start += SUITES_PER_QUERY)
      pending.push({
        ids: suiteIds.slice(start, start + SUITES_PER_QUERY),
        after: null,
      });
    await mapLimit(pending, SUITE_QUERIES, async ({ ids, after }) => {
      const answer = object(
        await this.api.graphql(SUITE_ANNOTATIONS, { ids, after, ran: RAN }),
        "check suites query",
      );
      for (const suite of children(answer, "nodes")) {
        const id = str(suite, "id");
        const runs = child(suite, "checkRuns");
        const found = notes.get(id) ?? [];
        for (const run of children(runs, "nodes"))
          found.push(...(await this.annotations(run)));
        notes.set(id, found);
        const info = child(runs, "pageInfo");
        if (flag(info, "hasNextPage"))
          pending.push({ ids: [id], after: str(info, "endCursor") });
      }
    });
    return notes;
  }

  /** Every annotation of a check run whose first page a {@link SUITE_ANNOTATIONS} query read, the rest page by page. */
  private async annotations(run: JsonObject): Promise<Annotation[]> {
    const notes: Annotation[] = [];
    for (let page = child(run, "annotations"); ;) {
      notes.push(...children(page, "nodes").map(annotation));
      const info = child(page, "pageInfo");
      if (!flag(info, "hasNextPage")) return notes;
      page = child(
        child(
          object(
            await this.api.graphql(ANNOTATIONS, {
              id: str(run, "id"),
              after: str(info, "endCursor"),
            }),
            "annotations query",
          ),
          "node",
        ),
        "annotations",
      );
    }
  }

  checkRuns(repo: GardenRepo, branch: string): Promise<CheckRun[]> {
    return this.checks.get(`${repo.name}:${branch}`, async () =>
      checkRuns(
        await this.api.pages(
          `/repos/${ORG}/${repo.name}/commits/${branch}/check-runs`,
          "check_runs",
        ),
      ),
    );
  }

  openPulls(repo: GardenRepo): Promise<PullRequest[]> {
    return this.pulls.get(repo.name, async () =>
      (await this.api.pages(`/repos/${ORG}/${repo.name}/pulls?state=open`)).map(
        pullRequest,
      ),
    );
  }

  /** Every branch of the repository, protected ones flagged. */
  branchList(repo: GardenRepo): Promise<Branch[]> {
    return this.branchLists.get(repo.name, async () =>
      (await this.api.pages(`/repos/${ORG}/${repo.name}/branches`)).map(branch),
    );
  }

  /** What each branch past the keep rules needs, in the order of `branches`. */
  branchHistory(
    repo: GardenRepo,
    branches: readonly Branch[],
  ): Promise<BranchHistory[]> {
    return branchHistories(this.graphql, repoRef(repo), branches);
  }

  /** When the newest commit of the branch that touched the path was committed, in milliseconds; undefined when none did. */
  lastChange(
    repo: GardenRepo,
    path: string,
    branch: string,
  ): Promise<number | undefined> {
    return this.pathChanges.get(`${repo.name}:${branch}:${path}`, () =>
      lastChange(this.graphql, repoRef(repo), branch, path),
    );
  }

  /** Whether GitHub deletes a pull request's head branch once it merges. */
  deletesBranchOnMerge(repo: GardenRepo): Promise<boolean> {
    return this.cleanups.get(repo.name, () =>
      deletesBranchOnMerge(this.graphql, repoRef(repo)),
    );
  }

  /** Open alerts, or undefined when Dependabot alerts are disabled for the repository. */
  alerts(repo: GardenRepo): Promise<Alert[] | undefined> {
    return this.alertLists.get(repo.name, async () => {
      try {
        return (
          await this.api.pages(
            `/repos/${ORG}/${repo.name}/dependabot/alerts?state=open`,
          )
        ).map(alert);
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 403 &&
          /disabled/i.test(error.message)
        )
          return undefined;
        throw error;
      }
    });
  }

  async exists(repo: string, path: string, ref?: string): Promise<boolean> {
    try {
      await this.api.json(
        `/repos/${ORG}/${repo}/contents/${path}${ref === undefined ? "" : `?ref=${ref}`}`,
      );
      return true;
    } catch (error) {
      if (error instanceof Error && isMissing(error)) return false;
      throw error;
    }
  }

  packument(name: string): Promise<JsonValue | undefined> {
    return this.packuments.get(name, () => this.api.npm(name));
  }

  /** Names of repositories holding an issue or pull request authored by the Renovate app, searched one repository at a time. */
  renovateRepos(): Promise<Set<string>> {
    return this.searches.get("renovate", async () =>
      renovatingRepos(
        this.graphql,
        ORG,
        (await this.repos()).map(({ name }) => name),
      ),
    );
  }

  organizationOwners(): Promise<string[]> {
    return this.api.pages(`/orgs/${ORG}/members?role=admin`).then(logins);
  }

  /** Logins holding the admin role on the repository, however they hold it: directly, through a team or as an organization owner. */
  repoAdmins(repo: GardenRepo): Promise<string[]> {
    return this.api
      .pages(`/repos/${ORG}/${repo.name}/collaborators?affiliation=all`)
      .then(adminLogins);
  }
}
