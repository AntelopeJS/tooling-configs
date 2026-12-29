import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  CHECK_STEPS,
  CHECKS_SKIP_ENV,
  runChecks,
} from "../guardrails/checks.ts";
import { type CommandResult, runCommand } from "../guardrails/run-command.ts";
import {
  type IsoDate,
  ROLLOUT_ENV,
  type RolloutRule,
  WARNING_DAYS,
  warningRules,
} from "../oxc/rollout.ts";
import { ciProfile, INTEGRATION_BRANCHES } from "../guardrails/ci-profile.ts";
import {
  type ReadRequired,
  requiredContextProblems,
} from "./required-contexts.ts";
import { consumerEnv, install, parseManifest, RUN_ENV } from "./install.ts";
import {
  child,
  children,
  type JsonValue,
  list,
  object,
  optChild,
  optStr,
  parseJson,
  str,
} from "../garden/json.ts";

const PACKAGE = "@antelopejs/tooling-configs";
const ORG = "AntelopeJS";
/** The environment variable that sets how many consumers a run checks at once when `--concurrency` is not given. */
export const CONCURRENCY_ENV = "ANTELOPEJS_CONSUMERS_CONCURRENCY";

/**
 * How many consumers a run checks at once, from `--concurrency` or {@link CONCURRENCY_ENV}: 1 when unset, since four
 * DMS installs at once run an Amp orb out of memory and one at a time finishes there. Throws for anything but a
 * positive integer.
 */
export function parseConcurrency(value: string | undefined): number {
  if (value === undefined) return 1;
  if (!/^[1-9]\d*$/u.test(value))
    throw new Error(
      `The concurrency must be a positive integer, not ${JSON.stringify(value)}.`,
    );
  return Number(value);
}

const CREDENTIALS = [
  "-c",
  "credential.helper=",
  "-c",
  "credential.helper=!f() { echo username=x-access-token; echo password=$GH_TOKEN; }; f",
];

/** What git reaches GitHub with: the arguments of its credential helper and the environment that holds the token it reads. Both are empty when git keeps its own config. */
interface GitCredentials {
  args: string[];
  env: NodeJS.ProcessEnv;
}

const BLOB = "{ ... on Blob { text } }";
/**
 * One variable and one manifest per integration branch, both named by {@link manifestAlias}. The query holds no `"`,
 * which cmd.exe cannot pass to gh on Windows.
 */
const INTEGRATION_VARIABLES = INTEGRATION_BRANCHES.map(
  (branch) => `, $${manifestAlias(branch)}: String!`,
).join("");
const INTEGRATION_MANIFESTS = INTEGRATION_BRANCHES.map(
  (branch) =>
    `${manifestAlias(branch)}: object(expression: $${manifestAlias(branch)}) ${BLOB}`,
).join(" ");
const QUERY = `query($endCursor: String, $org: String!, $manifest: String!${INTEGRATION_VARIABLES}) { organization(login: $org) { repositories(first: 100, after: $endCursor, isArchived: false) { pageInfo { hasNextPage endCursor } nodes { name packageJson: object(expression: $manifest) ${BLOB} ${INTEGRATION_MANIFESTS} } } } }`;

function manifestAlias(branch: string): string {
  return `packageJson${INTEGRATION_BRANCHES.indexOf(branch)}`;
}

type Failure =
  | "violations"
  | "registry drift"
  | "checkout failed"
  | "install failed"
  | "required check lost"
  | "rule warnings";

/** What checking one consumer found: `output` is the failing step's combined stdout and stderr. */
export type Verdict = { repo: string } & (
  | { kind: "clean" }
  | { kind: Failure; output: string }
);

function dependsOnPackage(manifest: Record<string, JsonValue>): boolean {
  return ["dependencies", "devDependencies", "peerDependencies"].some((key) => {
    const group = optChild(manifest, key);
    return group !== undefined && Object.hasOwn(group, PACKAGE);
  });
}

/** The manifest of the repo in `node` under `alias`, empty when it has none there. */
function nodeManifest(
  node: Record<string, JsonValue>,
  alias: string,
): Record<string, JsonValue> {
  return parseManifest(optStr(optChild(node, alias) ?? {}, "text"));
}

/**
 * The repos in the pages of the org query that depend on the package and have a `lint` script, sorted by name, each
 * read on the integration branch of its CI profile when it has one, else on its default branch. The package's own repo
 * is left out. Throws when none is left, so a run that checked nothing never looks clean.
 */
export function parseConsumers(pages: JsonValue): string[] {
  const consumers = list(pages, "pages").flatMap((page) => {
    const repositories = child(
      child(child(object(page, "page"), "data"), "organization"),
      "repositories",
    );
    return children(repositories, "nodes").flatMap((node) => {
      const onDefault = nodeManifest(node, "packageJson");
      const branch = ciProfile(optStr(onDefault, "name")).integrationBranch;
      const manifest =
        branch === undefined
          ? onDefault
          : nodeManifest(node, manifestAlias(branch));
      const lint = optStr(optChild(manifest, "scripts") ?? {}, "lint");
      if (lint === undefined || !dependsOnPackage(manifest)) return [];
      if (optStr(manifest, "name") === PACKAGE) return [];
      return [str(node, "name")];
    });
  });
  if (!consumers.length)
    throw new Error(
      `No repo of ${ORG} depends on ${PACKAGE} and has a lint script.`,
    );
  return consumers.toSorted((a, b) => a.localeCompare(b));
}

/** The three runs over the consumers: `lint` typechecks, lints and runs knip in each against the packed, unreleased build, `registry` reads the drift of each from the npm registry, and `rollout` lints each with the rules still in warning reporting at error. */
export type ConsumerMode = "lint" | "registry" | "rollout";

/** What differs between the runs over the consumers. */
interface ConsumerRun {
  /** The arguments of each consumer's own `antelopejs-checks`. */
  args: string[];
  /** The steps of `antelopejs-checks` the run leaves out, passed as its skip setting. */
  skip: string[];
  /** The environment the consumer's `antelopejs-checks` runs with, besides the skip setting. */
  env: NodeJS.ProcessEnv;
  /** Whether a consumer whose CI the packed build would stop reporting a required check of fails the run before the install. */
  checksRequiredContexts: boolean;
  /** The kind of a consumer whose `antelopejs-checks` fails. */
  failure: Failure;
  /** The last line of the report, from the failing repos and the count of all repos. */
  summary: (names: string[], total: number) => string;
}

function skipAllBut(...steps: string[]): string[] {
  return CHECK_STEPS.filter((step) => !steps.includes(step));
}

const CONSUMER_RUNS: Record<ConsumerMode, ConsumerRun> = {
  lint: {
    args: [],
    skip: skipAllBut("typecheck", "lint", "knip"),
    env: {},
    checksRequiredContexts: true,
    failure: "violations",
    summary: (names, total) =>
      `${names.length} of ${total} consumers need a fix before release: ${names.join(", ")}.`,
  },
  registry: {
    args: ["--registry"],
    skip: [],
    env: {},
    checksRequiredContexts: false,
    failure: "registry drift",
    summary: (names, total) =>
      `${names.length} of ${total} repos drift from the registry: ${names.join(", ")}. In each, antelopejs-sync moves the dependency ranges it can, and each other step prints its own fix above.`,
  },
  rollout: {
    args: [],
    skip: skipAllBut("typecheck", "lint"),
    env: { [ROLLOUT_ENV]: "error" },
    checksRequiredContexts: false,
    failure: "rule warnings",
    summary: (names, total) =>
      `${names.length} of ${total} consumers break a rule in warning: ${names.join(", ")}.`,
  },
};

const RULE_NAME = /\b(anti-slop|antelopejs)[(/]([a-z0-9-]+)/gu;
const DAY_MS = 86_400_000;

function utcDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function verdictLines(verdict: {
  repo: string;
  kind: Failure;
  output: string;
}): string[] {
  return [
    `${verdict.repo}: ${verdict.kind}`,
    ...verdict.output
      .trimEnd()
      .split("\n")
      .map((line) => `  ${line}`),
  ];
}

/**
 * The report of a `rollout` run: per rule still in warning, oldest first, the repos whose output names it, what its age calls for, and a final line when a repo
 * could not be linted, since such a repo may break a rule and none is promoted then. Ages count from `today`, a UTC `YYYY-MM-DD`. Empty when there is nothing to say.
 */
export function rolloutLines(
  verdicts: Verdict[],
  today: string,
  rules: { rule: RolloutRule; added: IsoDate }[] = warningRules(),
): string[] {
  const names = new Set<string>(rules.map(({ rule }) => rule));
  const breakers = new Map<string, string[]>(
    rules.map(({ rule }) => [rule, []]),
  );
  const unchecked: string[] = [];
  const lines: string[] = [];
  for (const verdict of verdicts) {
    if (verdict.kind === "clean") continue;
    const found = new Set(
      Array.from(
        verdict.output.matchAll(RULE_NAME),
        (match) => `${match[1]}/${match[2]}`,
      ).filter((rule) => names.has(rule)),
    );
    const isUnchecked =
      verdict.kind === "checkout failed" ||
      verdict.kind === "install failed" ||
      (verdict.kind === "rule warnings" && !found.size);
    if (isUnchecked) {
      unchecked.push(verdict.repo);
      lines.push(...verdictLines(verdict));
    }
    for (const rule of found) breakers.get(rule)?.push(verdict.repo);
  }
  for (const { rule, added } of rules) {
    const repos = breakers.get(rule) ?? [];
    const age = utcDay(today) - utcDay(added);
    const since = `${rule}: warning since ${added}`;
    if (age < WARNING_DAYS) {
      if (repos.length)
        lines.push(
          `${since}, day ${age + 1} of ${WARNING_DAYS}. Repos that break it: ${repos.join(", ")}.`,
        );
    } else if (repos.length) {
      lines.push(
        `${since}, past ${WARNING_DAYS} days, for the Friday report. Repos that break it: ${repos.join(", ")}.`,
      );
    } else if (!unchecked.length) {
      lines.push(
        `${since}, past ${WARNING_DAYS} days and no repo breaks it. Promote it: set its promoted date in src/oxc/rollout.ts.`,
      );
    }
  }
  if (unchecked.length)
    lines.push(
      `${unchecked.length} repos could not be linted, so no rule is promoted: ${unchecked.join(", ")}.`,
    );
  return lines;
}

/** The report for the verdicts of a `mode` run: a header and the indented output per failing repo, then a summary line. Empty when all are clean. */
export function reportLines(
  verdicts: Verdict[],
  mode: ConsumerMode = "lint",
): string[] {
  const names: string[] = [];
  const lines = verdicts.flatMap((verdict) => {
    if (verdict.kind === "clean") return [];
    names.push(verdict.repo);
    return verdictLines(verdict);
  });
  if (!names.length) return [];
  lines.push(CONSUMER_RUNS[mode].summary(names, verdicts.length));
  return lines;
}

/** The nearest `node_modules` in `dir` or a directory above it. TypeScript and Node resolve its packages in every checkout under `dir`, though no CI checkout has one. */
export function enclosingNodeModules(dir: string): string | undefined {
  let current = resolve(dir);
  while (!existsSync(join(current, "node_modules"))) {
    if (dirname(current) === current) return undefined;
    current = dirname(current);
  }
  return join(current, "node_modules");
}

function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
  signal?: AbortSignal,
): Promise<CommandResult> {
  return runCommand(command, args, {
    cwd,
    env: { ...process.env, ...RUN_ENV, ...env },
    signal,
  });
}

/** Every consumer of the org, found with one paginated GraphQL query through `gh`, as {@link parseConsumers} reads it. */
export async function discoverConsumers(): Promise<string[]> {
  const result = await run(
    "gh",
    [
      "api",
      "graphql",
      "--paginate",
      "--slurp",
      "-f",
      `query=${QUERY}`,
      "-f",
      `org=${ORG}`,
      "-f",
      "manifest=HEAD:package.json",
      ...INTEGRATION_BRANCHES.flatMap((branch) => [
        "-f",
        `${manifestAlias(branch)}=${branch}:package.json`,
      ]),
    ],
    process.cwd(),
  );
  if (result.status !== 0)
    throw new Error(`gh api graphql failed:\n${result.output}`);
  return parseConsumers(parseJson(result.stdout));
}

/** Packs the package in `root` into a fresh temporary directory and returns the tarball's path. Stops the pack when `signal` aborts. Removes the directory when it throws. */
export async function packTarball(
  root: string,
  signal?: AbortSignal,
): Promise<string> {
  const destination = mkdtempSync(join(tmpdir(), "antelopejs-consumers-pack-"));
  const result = await run(
    "pnpm",
    ["pack", "--pack-destination", destination],
    root,
    {},
    signal,
  );
  const [tarball] = readdirSync(destination).filter((file) =>
    file.endsWith(".tgz"),
  );
  if (result.status === 0 && tarball !== undefined)
    return join(destination, tarball);
  rmSync(destination, { recursive: true, force: true });
  throw new Error(
    `${result.status === 0 ? "pnpm pack wrote no tarball" : "pnpm pack failed"}:\n${result.output}`,
  );
}

/**
 * gh's token, `GH_TOKEN` or `GITHUB_TOKEN` when set, read once and handed to git through a helper that runs neither gh
 * nor git. git passes its `-c` settings on to every process it starts, so a helper that runs gh, whose own token comes
 * from git as in an Amp orb, would run itself again without end. Without a token git keeps its own config.
 */
async function gitCredentials(): Promise<GitCredentials> {
  const result = await run("gh", ["auth", "token"], process.cwd());
  const token = result.stdout.trim();
  return result.status === 0 && token
    ? { args: CREDENTIALS, env: { GH_TOKEN: token } }
    : { args: [], env: {} };
}

/**
 * Clones `name` into `dir` anew: code of the consumer ran in an earlier checkout and could have changed its git config,
 * which git obeys while it holds the token. When the CI profile of the clone's package names an integration branch,
 * clones that branch instead.
 */
async function checkout(
  dir: string,
  name: string,
  credentials: GitCredentials,
  signal: AbortSignal | undefined,
): Promise<CommandResult> {
  const url = `https://github.com/${ORG}/${name}.git`;
  const clone = (branch: string[]) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dirname(dir), { recursive: true });
    return run(
      "git",
      [
        ...credentials.args,
        "clone",
        "--depth",
        "1",
        "--quiet",
        ...branch,
        url,
        dir,
      ],
      dirname(dir),
      credentials.env,
      signal,
    );
  };
  const cloned = await clone([]);
  if (cloned.status !== 0) return cloned;
  const branch = integrationBranchOf(dir);
  return branch === undefined ? cloned : clone(["--branch", branch]);
}

function integrationBranchOf(dir: string): string | undefined {
  const path = join(dir, "package.json");
  if (!existsSync(path)) return undefined;
  const manifest = parseManifest(readFileSync(path, "utf8"));
  return ciProfile(optStr(manifest, "name")).integrationBranch;
}

async function trackedFiles(
  dir: string,
  env: NodeJS.ProcessEnv,
): Promise<string[]> {
  const result = await runCommand("git", ["ls-files", "-z"], { cwd: dir, env });
  return result.stdout.split("\0").filter(Boolean);
}

async function swapPackage(
  dir: string,
  tarball: string,
  env: NodeJS.ProcessEnv,
): Promise<CommandResult> {
  const installed = new Set<string>();
  for (const file of await trackedFiles(dir, env)) {
    if (basename(file) !== "package.json") continue;
    const copy = join(dir, dirname(file), "node_modules", PACKAGE);
    if (existsSync(copy)) installed.add(realpathSync(copy));
  }
  let result: CommandResult = { status: 0, stdout: "", output: "" };
  for (const target of installed) {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    result = await run(
      "tar",
      ["-xzf", tarball, "--strip-components=1", "-C", target],
      dir,
    );
    if (result.status !== 0) break;
  }
  return result;
}

/** The verdict for the repo checked out in `dir` when the CI this build syncs stops reporting a check its ruleset requires, else undefined. */
export function lostCheckVerdict(
  repo: string,
  dir: string,
  read?: ReadRequired,
): Verdict | undefined {
  const problems = requiredContextProblems(dir, read);
  return problems.length
    ? { repo, kind: "required check lost", output: problems.join("\n") }
    : undefined;
}

/** How `checkConsumers` runs: `concurrency` consumers at once, until `signal` aborts. */
export interface ConsumerPool {
  concurrency: number;
  signal?: AbortSignal;
}

/** What `checkConsumer` checks one consumer with. */
interface ConsumerJob {
  tarball: string;
  mode: ConsumerMode;
  credentials: GitCredentials;
  signal: AbortSignal | undefined;
}

/** Checks one consumer in `dir` as its CI does: checkout, install, the packed build swapped in, then the build's own `antelopejs-checks` as `CONSUMER_RUNS[mode]` sets it: for `lint`, limited to `typecheck`, `lint` and `knip`, which runs `checks:prepare` and a `typecheck` that builds what the others read first. */
async function checkConsumer(
  repo: string,
  dir: string,
  { tarball, mode, credentials, signal }: ConsumerJob,
): Promise<Verdict> {
  const consumerRun = CONSUMER_RUNS[mode];
  const cloned = await checkout(dir, repo, credentials, signal);
  if (cloned.status !== 0)
    return { repo, kind: "checkout failed", output: cloned.output };
  const lost = consumerRun.checksRequiredContexts
    ? lostCheckVerdict(repo, dir)
    : undefined;
  if (lost !== undefined) return lost;
  const env = consumerEnv(dirname(dir));
  const installed = await install(dir, env);
  if (installed.status !== 0)
    return { repo, kind: "install failed", output: installed.output };
  const swapped = await swapPackage(dir, tarball, env);
  if (swapped.status !== 0)
    return { repo, kind: "install failed", output: swapped.output };
  const checked = await runCommand(
    "pnpm",
    ["exec", "antelopejs-checks", ...consumerRun.args],
    {
      cwd: dir,
      env: {
        ...env,
        ...consumerRun.env,
        [CHECKS_SKIP_ENV]: consumerRun.skip.join(","),
      },
      signal,
    },
  );
  return checked.status === 0
    ? { repo, kind: "clean" }
    : { repo, kind: consumerRun.failure, output: checked.output };
}

/** The verdict of the registry steps on the checkout of this package's own repo at `root`, which `discoverConsumers` leaves out, named `repo`. The steps stop when `signal` aborts. */
export async function ownRegistryVerdict(
  repo: string,
  root: string,
  signal?: AbortSignal,
): Promise<Verdict> {
  const result = await runChecks(root, {
    registry: true,
    services: false,
    signal,
  });
  return result.failed
    ? { repo, kind: "registry drift", output: result.output }
    : { repo, kind: "clean" };
}

/**
 * Checks every consumer against the tarball in the `mode` run, `pool.concurrency` at a time, with each checkout under
 * `dir` named for its repo. When `pool.signal` aborts, it takes no further consumer and stops the clone and the checks
 * it runs; it returns once every install it started has ended, so no process of the run still writes under `dir`.
 */
export async function checkConsumers(
  consumers: string[],
  dir: string,
  tarball: string,
  mode: ConsumerMode,
  { concurrency, signal }: ConsumerPool,
): Promise<Verdict[]> {
  const credentials = await gitCredentials();
  const verdicts: Verdict[] = [];
  const queue = [...consumers];
  const worker = async () => {
    for (
      let next = queue.shift();
      next !== undefined && !signal?.aborted;
      next = queue.shift()
    ) {
      verdicts.push(
        await checkConsumer(next, join(dir, next), {
          tarball,
          mode,
          credentials,
          signal,
        }),
      );
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return verdicts.toSorted((a, b) => a.repo.localeCompare(b.repo));
}
