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
import {
  type ReadRequired,
  requiredContextProblems,
} from "./required-contexts.ts";
import { pnpmLockfiles } from "../guardrails/singleton-packages.ts";
import {
  child,
  children,
  isObject,
  isString,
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

const CHECKED_SCRIPTS = new Set(["checks:prepare", "typecheck", "lint"]);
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

const QUERY =
  "query($endCursor: String, $org: String!, $manifest: String!) { organization(login: $org) { repositories(first: 100, after: $endCursor, isArchived: false) { pageInfo { hasNextPage endCursor } nodes { name packageJson: object(expression: $manifest) { ... on Blob { text } } } } } }";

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

function parseManifest(text: string | undefined): Record<string, JsonValue> {
  if (text === undefined) return {};
  try {
    const value = parseJson(text);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * The repos in the pages of the org query that depend on the package and have a `lint` script, sorted by name. The
 * package's own repo is left out. Throws when none is left, so a run that checked nothing never looks clean.
 */
export function parseConsumers(pages: JsonValue): string[] {
  const consumers = list(pages, "pages").flatMap((page) => {
    const repositories = child(
      child(child(object(page, "page"), "data"), "organization"),
      "repositories",
    );
    return children(repositories, "nodes").flatMap((node) => {
      const manifest = parseManifest(
        optStr(optChild(node, "packageJson") ?? {}, "text"),
      );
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

/** The three runs over the consumers: `lint` lints each against the packed, unreleased build, `registry` reads the drift of each from the npm registry, and `rollout` lints each with the rules still in warning reporting at error. */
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

const LINT_SKIP = CHECK_STEPS.filter(
  (step) => step !== "typecheck" && step !== "lint",
);

const CONSUMER_RUNS: Record<ConsumerMode, ConsumerRun> = {
  lint: {
    args: [],
    skip: LINT_SKIP,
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
      `${names.length} of ${total} repos drift from the registry: ${names.join(", ")}. Run antelopejs-sync in each.`,
  },
  rollout: {
    args: [],
    skip: LINT_SKIP,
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

function indentedOutput(verdict: { repo: string; output: string }): string[] {
  return verdict.output
    .trimEnd()
    .split("\n")
    .map((line) => `  ${line}`);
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
      lines.push(
        `${verdict.repo}: ${verdict.kind}`,
        ...indentedOutput(verdict),
      );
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
    const output = verdict.output.trimEnd().split("\n");
    return [
      `${verdict.repo}: ${verdict.kind}`,
      ...output.map((line) => `  ${line}`),
    ];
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
): Promise<CommandResult> {
  return runCommand(command, args, {
    cwd,
    env: { ...process.env, CI: "true", NODE_NO_WARNINGS: "1", ...env },
  });
}

/** Every consumer of the org, found with one paginated GraphQL query through `gh`. */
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
    ],
    process.cwd(),
  );
  if (result.status !== 0)
    throw new Error(`gh api graphql failed:\n${result.output}`);
  return parseConsumers(parseJson(result.stdout));
}

/** Packs the package in `root` into a fresh temporary directory and returns the tarball's path. */
export async function packTarball(root: string): Promise<string> {
  const destination = mkdtempSync(join(tmpdir(), "antelopejs-consumers-pack-"));
  const result = await run(
    "pnpm",
    ["pack", "--pack-destination", destination],
    root,
  );
  if (result.status !== 0)
    throw new Error(`pnpm pack failed:\n${result.output}`);
  const [tarball] = readdirSync(destination).filter((file) =>
    file.endsWith(".tgz"),
  );
  if (tarball === undefined)
    throw new Error(`pnpm pack wrote no tarball:\n${result.output}`);
  return join(destination, tarball);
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

async function checkout(
  dir: string,
  name: string,
  credentials: GitCredentials,
): Promise<CommandResult> {
  const url = `https://github.com/${ORG}/${name}.git`;
  const { args: auth, env } = credentials;
  if (!existsSync(join(dir, ".git"))) {
    mkdirSync(dirname(dir), { recursive: true });
    return run(
      "git",
      [...auth, "clone", "--depth", "1", "--quiet", url, dir],
      dirname(dir),
      env,
    );
  }
  const steps = [
    [...auth, "fetch", "--depth", "1", "--quiet", "origin", "HEAD"],
    ["reset", "--hard", "--quiet", "FETCH_HEAD"],
    ["clean", "-ffdxq"],
  ];
  let result: CommandResult = { status: 0, stdout: "", output: "" };
  for (const args of steps) {
    result = await run("git", args, dir, env);
    if (result.status !== 0) break;
  }
  return result;
}

async function trackedFiles(dir: string): Promise<string[]> {
  const result = await run("git", ["ls-files", "-z"], dir);
  return result.stdout.split("\0").filter(Boolean);
}

/** The scripts `antelopejs-checks` runs for `typecheck` and `lint`: `checks:prepare`, `typecheck`, `lint` and `lint:*`. */
function checkScripts(dir: string): string[] {
  const manifest = parseManifest(
    readFileSync(join(dir, "package.json"), "utf8"),
  );
  return Object.entries(optChild(manifest, "scripts") ?? {}).flatMap(
    ([key, text]) =>
      (CHECKED_SCRIPTS.has(key) || key.startsWith("lint:")) && isString(text)
        ? [text]
        : [],
  );
}

async function install(dir: string): Promise<CommandResult> {
  const root = await run("pnpm", ["install", "--frozen-lockfile"], dir);
  if (root.status !== 0) return root;
  const scripts = checkScripts(dir);
  const nested = pnpmLockfiles(dir)
    .map((file) => dirname(file))
    .filter((sub) => sub !== "." && !existsSync(join(dir, sub, "node_modules")))
    .filter((sub) => scripts.some((script) => script.includes(sub)));
  for (const sub of nested) {
    const result = await run(
      "pnpm",
      ["install", "--frozen-lockfile"],
      join(dir, sub),
    );
    if (result.status !== 0) return result;
  }
  return root;
}

async function swapPackage(
  dir: string,
  tarball: string,
): Promise<CommandResult> {
  const installed = new Set<string>();
  for (const file of await trackedFiles(dir)) {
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

/** Checks one consumer in `dir` as its CI does: checkout, install, the packed build swapped in, then the build's own `antelopejs-checks` as `CONSUMER_RUNS[mode]` sets it: for `lint`, limited to `typecheck` and `lint`, which runs `checks:prepare` and a `typecheck` that builds what `lint` reads first. */
async function checkConsumer(
  repo: string,
  dir: string,
  tarball: string,
  mode: ConsumerMode,
  credentials: GitCredentials,
): Promise<Verdict> {
  const consumerRun = CONSUMER_RUNS[mode];
  const cloned = await checkout(dir, repo, credentials);
  if (cloned.status !== 0)
    return { repo, kind: "checkout failed", output: cloned.output };
  const lost = consumerRun.checksRequiredContexts
    ? lostCheckVerdict(repo, dir)
    : undefined;
  if (lost !== undefined) return lost;
  const installed = await install(dir);
  if (installed.status !== 0)
    return { repo, kind: "install failed", output: installed.output };
  const swapped = await swapPackage(dir, tarball);
  if (swapped.status !== 0)
    return { repo, kind: "install failed", output: swapped.output };
  const checked = await run(
    "pnpm",
    ["exec", "antelopejs-checks", ...consumerRun.args],
    dir,
    { ...consumerRun.env, [CHECKS_SKIP_ENV]: consumerRun.skip.join(",") },
  );
  return checked.status === 0
    ? { repo, kind: "clean" }
    : { repo, kind: consumerRun.failure, output: checked.output };
}

/** The verdict of the registry steps on the checkout of this package's own repo at `root`, which `discoverConsumers` leaves out, named `repo`. */
export async function ownRegistryVerdict(
  repo: string,
  root: string,
): Promise<Verdict> {
  const result = await runChecks(root, { registry: true, services: false });
  return result.failed
    ? { repo, kind: "registry drift", output: result.output }
    : { repo, kind: "clean" };
}

/** Checks every consumer against the tarball in the `mode` run, `concurrency` at a time, with each checkout under `dir` named for its repo. */
export async function checkConsumers(
  consumers: string[],
  dir: string,
  tarball: string,
  mode: ConsumerMode,
  concurrency: number,
): Promise<Verdict[]> {
  const credentials = await gitCredentials();
  const verdicts: Verdict[] = [];
  const queue = [...consumers];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      verdicts.push(
        await checkConsumer(next, join(dir, next), tarball, mode, credentials),
      );
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return verdicts.toSorted((a, b) => a.repo.localeCompare(b.repo));
}
