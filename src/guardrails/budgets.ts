import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { runCommand } from "./run-command.ts";
import { suppressionBase } from "./suppression-base.ts";

/** The per-repository performance budgets, at the repository root: a JSON object whose leaves are numbers, each a ceiling the repository's tests read. */
export const BUDGETS_FILE = "guardrails.budgets.json";

/** The environment variable GitHub Actions sets to the file holding the event payload, whose pull request body can carry the reason. */
const EVENT_PATH_ENV = "GITHUB_EVENT_PATH";

/** A line of a commit message or pull request body that excuses a raise: `Budget-Raise:` followed by a reason. */
const REASON_LINE = /^budget-raise:[ \t]*\S/im;

/** What `JSON.parse` yields. */
type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

interface JsonObject {
  [key: string]: JsonValue;
}

function parseJson(text: string): JsonValue {
  const parsed: JsonValue = JSON.parse(text);
  return parsed;
}

/** The JSON kind of `value`: `Object`, `Array`, `Number`, `String`, `Boolean` or `Null`. */
function kindOf(value: JsonValue): string {
  return Object.prototype.toString.call(value).slice(8, -1);
}

function isObject(value: JsonValue): value is JsonObject {
  return kindOf(value) === "Object";
}

function isFiniteNumber(value: JsonValue): value is number {
  return kindOf(value) === "Number" && Number.isFinite(value);
}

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
  if (path && isFiniteNumber(value)) {
    budgets.set(path, value);
    return;
  }
  throw new Error(
    path
      ? `${label}: ${path} must be a finite number or an object of them, not ${kindOf(value) === "Array" ? "an array" : JSON.stringify(value)}.`
      : `${label}: the root must be an object whose leaves are finite numbers, not ${kindOf(value) === "Array" ? "an array" : JSON.stringify(value)}.`,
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

/** Whether `text` has a `Budget-Raise: <reason>` line. */
function hasBudgetReason(text: string): boolean {
  return REASON_LINE.test(text);
}

function eventBody(): string {
  const path = process.env[EVENT_PATH_ENV];
  if (!path || !existsSync(path)) return "";
  const event = parseJson(readFileSync(path, "utf8"));
  if (!isObject(event)) return "";
  const request = event.pull_request;
  if (request === undefined || !isObject(request)) return "";
  const body = request.body;
  return body !== undefined && kindOf(body) === "String" ? String(body) : "";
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

async function baseBudgets(
  root: string,
  base: string,
  signal: AbortSignal | undefined,
): Promise<ReadonlyMap<string, number> | undefined> {
  const listed = await git(
    root,
    ["ls-tree", "--name-only", base, "--", BUDGETS_FILE],
    signal,
  );
  if (!listed.trim()) return undefined;
  return parseBudgets(
    await git(root, ["show", `${base}:${BUDGETS_FILE}`], signal),
    `${base.slice(0, 12)}:${BUDGETS_FILE}`,
  );
}

async function hasReason(
  root: string,
  base: string,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  const messages = await git(
    root,
    ["log", "--format=%B", `${base}..HEAD`],
    signal,
  );
  return hasBudgetReason(messages) || hasBudgetReason(eventBody());
}

async function check(
  root: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  const base = suppressionBase(root);
  if (base === undefined || !existsSync(join(root, BUDGETS_FILE))) return "";
  const before = await baseBudgets(root, base, signal);
  if (before === undefined) return "";
  const current = parseBudgets(
    readFileSync(join(root, BUDGETS_FILE), "utf8"),
    BUDGETS_FILE,
  );
  const raises = raisedBudgets(before, current);
  if (!raises.length || (await hasReason(root, base, signal))) return "";
  return `${BUDGETS_FILE} raises budgets above the base ${base.slice(0, 12)}:\n${raises
    .map(({ path, before, after }) => `  ${path}: ${before} -> ${after}\n`)
    .join(
      "",
    )}Bring the measured number back under its budget. A raise needs a reason: add a \`Budget-Raise: <reason>\` line to a commit message, or to the pull request body and push again.\n`;
}

/**
 * Fails when the working tree's `guardrails.budgets.json` raises a number above the pull request base, unless a commit
 * message of `<base>..HEAD` or the pull request body in the `GITHUB_EVENT_PATH` payload has a `Budget-Raise: <reason>`
 * line. A budget only in the working tree, a lowered number, a dropped budget and a base without the file pass, and
 * without a base the check is skipped. Returns what failed, naming each raised path and its two numbers, empty when it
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
