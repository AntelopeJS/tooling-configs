import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";

import { bin, put, report, testRepo } from "./helpers/test-repo.ts";

/** Every step backed by a package script, so only the steps `antelopejs-checks` runs itself decide the run. */
const SCRIPT_STEPS =
  "typecheck,lint,format:check,knip,test,size,suppressions,sync:check";

const BUDGETS_FILE = "guardrails.budgets.json";

interface BudgetsJson {
  [key: string]: number | string | number[] | BudgetsJson;
}

function budgets(value: BudgetsJson): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function commitAs(root: string, message: string): void {
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Guardrails test",
      "-c",
      "user.email=guardrails@example.invalid",
      "commit",
      "-qm",
      message,
    ],
    { cwd: root },
  );
}

/** A repository whose `main` holds `base` as its budgets file and whose branch commits `current` over it with `message`. */
function branchRepo(
  t: TestContext,
  base: string,
  current: string,
  message = "feat: change a budget",
  baseMessage = "feat: add budgets",
): string {
  const root = testRepo(t);
  put(root, BUDGETS_FILE, base);
  commitAs(root, baseMessage);
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
    cwd: root,
  });
  put(root, BUDGETS_FILE, current);
  commitAs(root, message);
  return root;
}

function checks(root: string, env: Record<string, string> = {}) {
  return bin(root, "checks", [], {
    ANTELOPEJS_CHECKS_SKIP: SCRIPT_STEPS,
    GITHUB_BASE_REF: "main",
    ...env,
  });
}

const BASE = budgets({ mockup: { coldEntryRequests: 125 }, warm: 10 });
const RAISED = budgets({ mockup: { coldEntryRequests: 126 }, warm: 10 });

test("a raised nested number without a reason fails and names the dotted path with both numbers, caught by an implementation that compares only top-level keys or names no path", (t) => {
  const root = branchRepo(t, BASE, RAISED);
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    report(result.stdout),
    /^\[budgets\]\nguardrails\.budgets\.json raises budgets above the base [0-9a-f]{12}:\n {2}mockup\.coldEntryRequests: 125 -> 126\nBring the measured number back under its budget\. A raise needs a reason: add a `Budget-Raise: <reason>` line to a commit message, or to the pull request body and push again\.\n/,
  );
  assert.doesNotMatch(result.stdout, /warm/);
});

test("the same raise passes with a Budget-Raise trailer in a branch commit message, caught by an implementation that ignores the commit messages", (t) => {
  const root = branchRepo(
    t,
    BASE,
    RAISED,
    "feat: cover a longer entry\n\nBudget-Raise: the entry loads one more locale file",
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(
    report(result.stdout),
    "Checks: 2 passed, 0 failed, 8 skipped.\n",
  );
});

test("a Budget-Raise line with no reason does not excuse a raise, caught by an implementation that matches the key alone", (t) => {
  const root = branchRepo(t, BASE, RAISED, "feat: raise\n\nBudget-Raise:   ");
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /mockup\.coldEntryRequests: 125 -> 126/);
});

test("the same raise passes with the reason only in the pull request body of the event payload, caught by an implementation that never reads GITHUB_EVENT_PATH or accepts any body", (t) => {
  const root = branchRepo(t, BASE, RAISED);
  put(
    root,
    ".git/silent-event.json",
    JSON.stringify({ pull_request: { body: "Raises the budget." } }),
  );
  put(
    root,
    ".git/event.json",
    JSON.stringify({
      pull_request: {
        body: "Why\n\nBudget-Raise: the entry loads one more locale file\n",
      },
    }),
  );
  const silent = checks(root, {
    GITHUB_EVENT_PATH: `${root}/.git/silent-event.json`,
  });
  assert.equal(silent.status, 1, silent.stdout);
  const result = checks(root, { GITHUB_EVENT_PATH: `${root}/.git/event.json` });
  assert.equal(result.status, 0, result.stdout);
});

test("a null pull request body in the event payload is no reason and no crash, caught by an implementation that matches the body without checking it is a string", (t) => {
  const root = branchRepo(t, BASE, RAISED);
  put(
    root,
    ".git/event.json",
    JSON.stringify({ pull_request: { body: null } }),
  );
  const result = checks(root, { GITHUB_EVENT_PATH: `${root}/.git/event.json` });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /mockup\.coldEntryRequests: 125 -> 126/);
});

test("a Budget-Raise line in a commit already on the base does not excuse a raise on the branch, caught by an implementation that reads every commit message instead of base..HEAD", (t) => {
  const root = branchRepo(
    t,
    BASE,
    RAISED,
    "feat: raise again",
    "feat: add budgets\n\nBudget-Raise: an earlier raise",
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /mockup\.coldEntryRequests: 125 -> 126/);
});

test("a lowered number, a new key and a removed key pass without a reason, caught by an implementation that fails on any difference", (t) => {
  const root = branchRepo(
    t,
    budgets({ mockup: { coldEntryRequests: 125, warmRequests: 8 }, warm: 10 }),
    budgets({ mockup: { coldEntryRequests: 120 }, cold: { total: 500 } }),
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout);
});

test("a base without the budgets file passes, caught by an implementation that fails when it cannot read the base file", (t) => {
  const root = testRepo(t);
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
    cwd: root,
  });
  put(root, BUDGETS_FILE, RAISED);
  commitAs(root, "feat: add budgets");
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout);
});

test("a leaf that is not a number fails and names the file and the path, caught by an implementation that treats it as no budget", (t) => {
  const root = branchRepo(
    t,
    BASE,
    budgets({ mockup: { coldEntryRequests: "126" } }),
  );
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    report(result.stdout),
    /^\[budgets\]\nguardrails\.budgets\.json: mockup\.coldEntryRequests must be a finite number or an object of them, not "126"\.\n/,
  );
});

test("an array in the file fails and names its path, caught by an implementation that walks arrays as objects", (t) => {
  const root = branchRepo(t, BASE, budgets({ mockup: [125] }));
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stdout,
    /guardrails\.budgets\.json: mockup must be .*an array/,
  );
});

test("a repository without the budgets file runs no budgets step, caught by an implementation that always runs it", (t) => {
  const root = testRepo(t);
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(
    report(result.stdout),
    "Checks: 1 passed, 0 failed, 8 skipped.\n",
  );
});

/** A clone two commits deep of a `feature` branch off `main` whose first commit raises the budget with `message`, then two more commits, as the shared CI checks out a pull request. */
function shallowClone(t: TestContext, message: string): string {
  const upstream = testRepo(t);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd });
  put(upstream, BUDGETS_FILE, BASE);
  commitAs(upstream, "feat: add budgets");
  git(upstream, "checkout", "-q", "-B", "main");
  git(upstream, "checkout", "-q", "-b", "feature");
  put(upstream, BUDGETS_FILE, RAISED);
  commitAs(upstream, message);
  for (const file of ["a.txt", "b.txt"]) {
    put(upstream, file, file);
    commitAs(upstream, `chore: add ${file}`);
  }
  const root = join(mkdtempSync(join(tmpdir(), "antelope-budgets-")), "clone");
  t.after(() => rmSync(dirname(root), { recursive: true, force: true }));
  git(
    upstream,
    "clone",
    "-q",
    "--depth=2",
    "--no-tags",
    "--branch=feature",
    `file://${upstream}`,
    root,
  );
  git(
    root,
    "fetch",
    "-q",
    "--depth=1",
    "origin",
    "main:refs/remotes/origin/main",
  );
  return root;
}

test("a Budget-Raise commit below the depth of a shallow checkout excuses the raise, caught by an implementation that reads only the fetched log", (t) => {
  const root = shallowClone(
    t,
    "feat: raise\n\nBudget-Raise: the entry loads one more locale file",
  );
  const result = checks(root);
  assert.equal(result.status, 0, result.stdout);
});

test("a shallow checkout whose history cannot be fetched says that only the pull request body was read, caught by an implementation that refuses the raise without saying why", (t) => {
  const root = shallowClone(t, "feat: raise\n\nBudget-Raise: a reason");
  execFileSync("git", ["remote", "set-url", "origin", `${root}/missing`], {
    cwd: root,
  });
  const result = checks(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /shallow.*only the pull request body/su);
});

test("a malformed budgets file fails in the pull request that adds it, and its repair passes once it is on the base, caught by an implementation that parses the base before the working file", (t) => {
  const root = testRepo(t);
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
    cwd: root,
  });
  put(root, BUDGETS_FILE, '{ "warm": "10" }\n');
  commitAs(root, "feat: add budgets");
  const added = checks(root);
  assert.equal(added.status, 1, added.stdout);
  assert.match(
    added.stdout,
    /guardrails\.budgets\.json: warm must be a finite number/u,
  );
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
    cwd: root,
  });
  put(root, BUDGETS_FILE, '{ "warm": 10 }\n');
  commitAs(root, "fix: repair budgets");
  const repaired = checks(root);
  assert.equal(repaired.status, 0, repaired.stdout);
});
