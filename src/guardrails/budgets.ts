import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isNumber,
  isObject,
  type JsonValue,
  optChild,
  optStr,
  parseJson,
} from "../garden/json.ts";
import { runCommand } from "./run-command.ts";
import { suppressionBase } from "./suppression-base.ts";

/** The per-repository performance budgets, at the repository root: a JSON object whose leaves are numbers, each a ceiling the repository's tests read. */
export const BUDGETS_FILE = "guardrails.budgets.json";

/** The environment variable GitHub Actions sets to the file holding the event payload, whose pull request holds the title and the body the step reads. */
const EVENT_PATH_ENV = "GITHUB_EVENT_PATH";

/** A line of a commit message or pull request body that excuses a raise: `Budget-Raise:` followed by a reason. */
const REASON_LINE = /^budget-raise:[ \t]*\S/im;

/** The title of a perf pull request: the Conventional Commits type `perf`, with or without a scope and a `!`. */
const PERF_TITLE = /^perf(?:\([^)]*\))?!?:/i;

/** A line of a pull request body that excuses a perf change without a budget: `Budget: none,` followed by a reason. */
const NO_BUDGET_LINE = /^budget: none,[ \t]*\S/im;

function collect(
  value: JsonValue,
  path: string,
  label: string,
  budgets: Map<string, number>,
): void {
  if (isObject(value)) {
    for (const [key, child] of Object.entries(value))
      collect(child, path ? `${path}.${key}` : key, label, budgets);
    return;
  }
  if (path && isNumber(value)) {
    budgets.set(path, value);
    return;
  }
  const found = Array.isArray(value) ? "an array" : JSON.stringify(value);
  throw new Error(
    path
      ? `${label}: ${path} must be a finite number or an object of them, not ${found}.`
      : `${label}: the root must be an object whose leaves are finite numbers, not ${found}.`,
  );
}

/**
 * Reads the text of a budgets file into its numbers keyed by dotted path, so `{"mockup":{"coldEntryRequests":126}}`
 * holds `mockup.coldEntryRequests`. Throws an error naming `label` and the path of the first value that is not an object
 * or a finite number, or of a root that is not an object.
 */
function parseBudgets(
  text: string,
  label: string,
): ReadonlyMap<string, number> {
  let parsed: JsonValue;
  try {
    parsed = parseJson(text);
  } catch (error) {
    throw new Error(
      `${label}: not valid JSON (${error instanceof Error ? error.message : String(error)}).`,
    );
  }
  const budgets = new Map<string, number>();
  collect(parsed, "", label, budgets);
  return budgets;
}

/** A budget the working tree sets above the base. */
interface BudgetRaise {
  path: string;
  before: number;
  after: number;
}

/** Each path in both `base` and `current` whose number is higher in `current`; a new path, a lowered number and a dropped path are no raise. */
function raisedBudgets(
  base: ReadonlyMap<string, number>,
  current: ReadonlyMap<string, number>,
): BudgetRaise[] {
  return [...current].flatMap(([path, after]) => {
    const before = base.get(path);
    return before !== undefined && after > before
      ? [{ path, before, after }]
      : [];
  });
}

/** Whether `current` holds a path `base` lacks, or a number lower than in `base`. */
function tightensBudgets(
  base: ReadonlyMap<string, number>,
  current: ReadonlyMap<string, number>,
): boolean {
  return [...current].some(([path, after]) => {
    const before = base.get(path);
    return before === undefined || after < before;
  });
}

/** Whether `text` has a `Budget-Raise: <reason>` line. */
function hasBudgetReason(text: string): boolean {
  return REASON_LINE.test(text);
}

/** The pull request of the event payload, its title and body empty when there is none, as in a merge queue or a local run. */
interface EventPullRequest {
  title: string;
  body: string;
}

function eventPullRequest(): EventPullRequest {
  const path = process.env[EVENT_PATH_ENV];
  const event =
    path && existsSync(path) ? parseJson(readFileSync(path, "utf8")) : null;
  const request = isObject(event) ? optChild(event, "pull_request") : undefined;
  return {
    title: (request && optStr(request, "title")) ?? "",
    body: (request && optStr(request, "body")) ?? "",
  };
}

function isPerfPullRequest(): boolean {
  return PERF_TITLE.test(eventPullRequest().title);
}

/** Whether the `budgets` step has something to check in `root`: a budgets file, or a perf pull request, which needs one. */
export function hasBudgetWork(root: string): boolean {
  return existsSync(join(root, BUDGETS_FILE)) || isPerfPullRequest();
}

async function git(
  root: string,
  args: string[],
  signal: AbortSignal | undefined,
): Promise<string> {
  const result = await runCommand("git", args, {
    cwd: root,
    signal,
    shell: false,
  });
  if (result.status !== 0)
    throw new Error(`git ${args.join(" ")} failed:\n${result.output}`);
  return result.stdout;
}

/** The budgets on `base`, empty when it has no budgets file or one that does not parse. */
async function baseBudgets(
  root: string,
  base: string,
  signal: AbortSignal | undefined,
): Promise<ReadonlyMap<string, number>> {
  const listed = await git(
    root,
    ["ls-tree", "--name-only", base, "--", BUDGETS_FILE],
    signal,
  );
  if (!listed.trim()) return new Map();
  const text = await git(root, ["show", `${base}:${BUDGETS_FILE}`], signal);
  try {
    return parseBudgets(text, BUDGETS_FILE);
  } catch {
    return new Map();
  }
}

/** Fetches the history a shallow checkout lacks below HEAD and `base`; returns what failed, empty when it was fetched. */
async function fetchHistory(
  root: string,
  base: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  const head = (await git(root, ["rev-parse", "HEAD"], signal)).trim();
  const result = await runCommand(
    "git",
    ["fetch", "--quiet", "--no-tags", "--unshallow", "origin", head, base],
    { cwd: root, signal, shell: false },
  );
  return result.status === 0 ? "" : result.output.trim() || "git fetch failed";
}

/** `true` when a commit message of `<base>..HEAD` or the pull request body has a reason, after fetching the history a shallow checkout lacks; else a note for a history that could not be fetched, empty when there is none. */
async function hasReason(
  root: string,
  base: string,
  signal: AbortSignal | undefined,
): Promise<true | string> {
  const log = () => git(root, ["log", "--format=%B", `${base}..HEAD`], signal);
  if (hasBudgetReason(await log()) || hasBudgetReason(eventPullRequest().body))
    return true;
  const shallow = await git(
    root,
    ["rev-parse", "--is-shallow-repository"],
    signal,
  );
  if (shallow.trim() !== "true") return "";
  const failed = await fetchHistory(root, base, signal);
  if (failed)
    return `This checkout is shallow and fetching its history failed (${failed}), so only the pull request body and the fetched commit messages were read.\n`;
  return hasBudgetReason(await log()) || "";
}

/** The failure of a perf pull request that has neither a new or lower budget nor a reason, empty for any other pull request. */
function missingBudget(
  before: ReadonlyMap<string, number>,
  current: ReadonlyMap<string, number>,
): string {
  if (
    !isPerfPullRequest() ||
    tightensBudgets(before, current) ||
    NO_BUDGET_LINE.test(eventPullRequest().body)
  )
    return "";
  return `This perf pull request neither adds nor lowers a number in ${BUDGETS_FILE}, so no test stops its gain from being lost.\nAdd what it improved to the file as a ceiling a test reads, or lower the number already there. Prefer a count, such as reads, processes or bytes, to milliseconds. When nothing can be held, add a \`Budget: none, <reason>\` line to the pull request body and push again.\n`;
}

async function raiseWithoutReason(
  root: string,
  base: string,
  before: ReadonlyMap<string, number>,
  current: ReadonlyMap<string, number>,
  signal: AbortSignal | undefined,
): Promise<string> {
  const raises = raisedBudgets(before, current);
  if (!raises.length) return "";
  const reason = await hasReason(root, base, signal);
  if (reason === true) return "";
  return `${BUDGETS_FILE} raises budgets above the base ${base.slice(0, 12)}:\n${raises
    .map(({ path, before, after }) => `  ${path}: ${before} -> ${after}\n`)
    .join(
      "",
    )}Bring the measured number back under its budget. A raise needs a reason: add a \`Budget-Raise: <reason>\` line to a commit message, or to the pull request body and push again.\n${reason}`;
}

async function check(
  root: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  const base = suppressionBase(root);
  if (base === undefined) return "";
  const path = join(root, BUDGETS_FILE);
  const current = existsSync(path)
    ? parseBudgets(readFileSync(path, "utf8"), BUDGETS_FILE)
    : new Map<string, number>();
  const before = await baseBudgets(root, base, signal);
  const raised = await raiseWithoutReason(root, base, before, current, signal);
  return raised + missingBudget(before, current);
}

/**
 * Fails when the working tree's `guardrails.budgets.json` raises a number above the pull request base, unless a commit
 * message of `<base>..HEAD` or the pull request body in the `GITHUB_EVENT_PATH` payload has a `Budget-Raise: <reason>`
 * line. A shallow checkout without a reason fetches the history of HEAD and the base from `origin` and reads the log
 * again; when that fetch fails, the failure says only the pull request body and the fetched commits were read. A
 * budget only in the working tree, a lowered number, a dropped budget and a base without the file, or with one that
 * does not parse, pass, and without a base the check is skipped. Also fails when the pull request in the payload has a
 * `perf` title and no number is new or lower than on the base, with or without the file, unless its body has a
 * `Budget: none, <reason>` line. Returns what failed, naming each raised path and its two numbers, empty when it
 * passed; an error reading the base or a file is returned as the failure.
 */
export async function checkBudgets(
  root: string,
  signal?: AbortSignal,
): Promise<string> {
  try {
    return await check(root, signal);
  } catch (error) {
    return `${error instanceof Error ? error.message : String(error)}\n`;
  }
}
