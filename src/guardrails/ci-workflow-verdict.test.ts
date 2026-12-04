import assert from "node:assert/strict";
import test from "node:test";
import { parseDocument } from "yaml";

import { CI_CALLER, CI_NODE_REF, ciWorkflow } from "./ci-workflow.ts";
import { callsVerdictWorkflow, verdictNotes } from "./ci-verdict.ts";
import { fixture } from "./helpers/ci-text.ts";
import {
  PACKAGE_ROOT,
  bin,
  commit,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";
import { ciNodeCallers, ciRenovateSyncCallers } from "./workflow.ts";

interface JobView {
  needs?: string | string[];
  if?: string;
  with?: Record<string, string | boolean>;
  steps?: unknown[];
  uses?: string;
  permissions?: Record<string, string>;
}

interface WorkflowView {
  on: {
    workflow_dispatch?: {
      inputs?: {
        nightly?: { description: string; type: string; default: boolean };
      };
    };
  };
  jobs: Record<string, JobView>;
}

function rewrite(text: string): string {
  return ciWorkflow(text, ciNodeCallers(text), ciRenovateSyncCallers(text))
    .content;
}

function view(text: string): WorkflowView {
  return parseDocument(text).toJS();
}

/** What keeps the verdict of `text` from covering the file: each job it does not need, and an `if` other than !cancelled(). */
function uncovered(text: string): string[] {
  const { jobs } = view(text);
  const verdict = jobs.verdict;
  if (!verdict) return ["no verdict job"];
  const needs = [verdict.needs ?? []].flat();
  const missing = Object.keys(jobs).filter(
    (id) => id !== "verdict" && !needs.includes(id),
  );
  return verdict.if === "${{ !cancelled() }}"
    ? missing
    : [...missing, `if: ${verdict.if}`];
}

const THIN_FIELDS = ["needs", "if", "permissions", "uses", "with"];

/** The `verdict` of the thin caller sync writes, for the jobs it needs. */
function thinVerdict(needs: string[]): JobView {
  return {
    needs,
    if: "${{ !cancelled() }}",
    permissions: {},
    uses: "AntelopeJS/.github/.github/workflows/ci-verdict.yml@v2",
    with: { needs: "${{ toJSON(needs) }}", required: '["ci"]' },
  };
}

const E2E = `  e2e:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm run e2e
`;

test("a new caller gets a verdict job needing ci and renovate-sync with if: ${{ !cancelled() }}, so a sync that leaves the Renovate sync a result the merge queue merges past fails", () => {
  const created = ciWorkflow(undefined, [], []).content;
  assert.deepEqual(uncovered(created), []);
  assert.deepEqual(Object.keys(view(created).jobs), [
    "ci",
    "renovate-sync",
    "verdict",
  ]);
  assert.equal(rewrite(created), created);
});

test("a caller declares the nightly dispatch input and forwards it to ci-node.yml, so a sync that leaves gh workflow run -f nightly=true running the full tier fails", () => {
  const rewritten = rewrite(
    `on: push\njobs:\n  ci:\n    uses: ${CI_NODE_REF}\n`,
  );
  const { on, jobs } = view(rewritten);
  assert.deepEqual(on.workflow_dispatch?.inputs?.nightly, {
    description: "Run the nightly tier, with the Windows jobs and Stress",
    type: "boolean",
    default: false,
  });
  assert.equal(jobs.ci.with?.nightly, "${{ inputs.nightly == true }}");
  assert.equal(rewrite(rewritten), rewritten);
});

test("a verdict that misses a repository job is replaced by the thin call needing it, with its runs-on, timeout and steps gone, so a sync that only adds the missing need or keeps its steps, which a reusable call rejects, fails", () => {
  const partial = `${CI_CALLER}${E2E}`.replace(
    /    if: \$\{\{ !cancelled\(\) \}\}\n[\s\S]*?(?=  e2e:)/,
    "    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: echo own\n",
  );
  assert.notEqual(partial, `${CI_CALLER}${E2E}`);
  const rewritten = rewrite(partial);
  assert.deepEqual(uncovered(rewritten), []);
  assert.deepEqual(
    view(rewritten).jobs.verdict,
    thinVerdict(["ci", "renovate-sync", "e2e"]),
  );
  assert.equal(rewrite(rewritten), rewritten);
});

test("a verdict with a name, env, runs-on and steps becomes the thin call in the same place, so a sync that keeps the name, which renames the required check, or moves the job to the end fails", () => {
  const inline = `${CI_CALLER.slice(0, CI_CALLER.indexOf("  verdict:"))}  verdict:
    name: Gate
    needs: [renovate-sync, ci]
    if: \${{ !cancelled() }}
    runs-on: ubuntu-latest
    env:
      CI: true
    steps:
      - run: echo own
${E2E.replace("  e2e:", "  e2e-after:")}`;
  const rewritten = rewrite(inline);
  const { jobs } = view(rewritten);
  assert.deepEqual(Object.keys(jobs), [
    "ci",
    "renovate-sync",
    "verdict",
    "e2e-after",
  ]);
  assert.deepEqual(
    jobs.verdict,
    thinVerdict(["ci", "renovate-sync", "e2e-after"]),
  );
  assert.equal(rewrite(rewritten), rewritten);
});

test("a verdict that is already the thin call keeps its needs order, and a rerun on it changes nothing, so a sync that rewrites the order on every run fails", () => {
  const reordered = CI_CALLER.replace(
    "needs: [ci, renovate-sync]",
    "needs: [renovate-sync, ci]",
  );
  assert.notEqual(reordered, CI_CALLER);
  assert.equal(rewrite(reordered), reordered);
  assert.deepEqual(
    Object.keys(view(CI_CALLER).jobs.verdict).toSorted(),
    THIN_FIELDS.toSorted(),
  );
});

test("a verdict whose if is not exactly ${{ !cancelled() }}, braces left out included, gets it, so a sync that leaves a cancelled run's verdict waiting for a runner only to fail fails", () => {
  for (const condition of [
    "'!cancelled()'",
    "${{ always() }}",
    "always()",
    "${{ success() }}",
    "${{ !cancelled() && github.event_name != 'push' }}",
  ]) {
    const other = CI_CALLER.replace(
      "if: ${{ !cancelled() }}",
      `if: ${condition}`,
    );
    assert.notEqual(other, CI_CALLER, condition);
    const rewritten = rewrite(other);
    assert.deepEqual(uncovered(rewritten), [], condition);
    assert.equal(rewrite(rewritten), rewritten, condition);
  }
});

test("sync refuses a job that needs verdict as a scalar or a list and names it, so a sync that has the verdict need it back, or that reads only list needs, fails", () => {
  const notify = `  notify:
    needs: [ci, verdict]
    runs-on: ubuntu-latest
    steps:
      - run: echo done
`;
  assert.throws(
    () => rewrite(`${CI_CALLER}${notify}`),
    /\.github\/workflows\/ci\.yml: job notify needs verdict/,
  );
  assert.throws(
    () => rewrite(`${CI_CALLER}${notify.replace("[ci, verdict]", "verdict")}`),
    /\.github\/workflows\/ci\.yml: job notify needs verdict/,
  );
});

test("sync --check fails a ci.yml whose verdict misses a job, names that job, and passes once sync wrote it, so a check that reports only the drifted file fails", (t) => {
  const root = testRepo(t, false);
  assert.equal(bin(root, "sync").status, 0);
  const synced = read(root, ".github/workflows/ci.yml");
  put(root, ".github/workflows/ci.yml", `${synced}${E2E}`);
  commit(root);
  const drift = bin(root, "sync", ["--check"]);
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /Drift: \.github\/workflows\/ci\.yml/);
  assert.match(drift.stdout, /verdict does not need e2e/);
  assert.equal(bin(root, "sync").status, 0);
  assert.deepEqual(uncovered(read(root, ".github/workflows/ci.yml")), []);
  commit(root);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout);
});

test("the verdict note names no job sync renamed or added, so a note that reads the rewritten verdict alone blames the verdict for the caller renamed to ci", () => {
  const renamed = CI_CALLER.replace("  ci:\n", "  checks:\n").replace(
    "needs: [ci, renovate-sync]",
    "needs: [checks]",
  );
  assert.notEqual(renamed, CI_CALLER);
  const rewritten = rewrite(renamed);
  assert.deepEqual(uncovered(rewritten), []);
  assert.deepEqual(verdictNotes("ci.yml", renamed, rewritten), [
    "ci.yml: verdict does not need renovate-sync, so the merge queue merges past its result. Sync adds it to the needs: of verdict.",
  ]);
});

test("the verdict note says a ci.yml has no verdict job, so a note that lists every job as missed from a verdict that does not exist fails", () => {
  const without = CI_CALLER.slice(0, CI_CALLER.indexOf("  verdict:"));
  assert.notEqual(without, CI_CALLER);
  assert.deepEqual(verdictNotes("ci.yml", without, rewrite(without)), [
    "ci.yml: has no verdict job, so the merge queue merges past every result. Sync adds one that needs every other job.",
  ]);
});

test("tooling-configs' own ci.yml has a verdict job needing every job with if: ${{ !cancelled() }}, so a job added without the verdict needing it fails", () => {
  assert.deepEqual(
    uncovered(read(PACKAGE_ROOT, ".github/workflows/ci.yml")),
    [],
  );
});

test("a caller whose verdict is the call to ci-verdict.yml is read as calling it, and an inline verdict or a call at another ref is not, so sync checks the ruleset for the bare verdict on a file that never reports verdict / verdict, or skips it on one that does, fails", () => {
  assert.equal(callsVerdictWorkflow(CI_CALLER), true);
  assert.equal(
    callsVerdictWorkflow(
      CI_CALLER.replace("ci-verdict.yml@v2", "ci-verdict.yml@main"),
    ),
    false,
  );
  assert.equal(callsVerdictWorkflow(fixture("dms-lang-ci.yml")), false);
});

const SELECT = `  select:
    runs-on: ubuntu-latest
    outputs:
      tier: \${{ steps.tier.outputs.tier }}
      tests: \${{ steps.tier.outputs.tests }}
      e2e: \${{ steps.tier.outputs.e2e }}
    steps:
      - id: tier
        run: echo planned
`;

/** A planned job that runs under `condition` and needs the `select` job. */
function planned(id: string, condition: string): string {
  return `  ${id}:
    needs: select
    if: ${condition}
    runs-on: ubuntu-latest
    steps:
      - run: echo ${id}
`;
}

const REPORT = `  e2e-report:
    needs: [select, e2e]
    if: always() && needs.select.outputs.e2e == 'all'
    runs-on: ubuntu-latest
    steps:
      - run: echo report
`;

/** The `ci` and `renovate-sync` callers of a new workflow, then `extra`, without the verdict sync writes. */
function caller(extra: string): string {
  const text = CI_CALLER.slice(0, CI_CALLER.indexOf("  verdict:"));
  return `${text}${extra}`;
}

function verdictWith(text: string): Record<string, string | boolean> {
  return view(rewrite(text)).jobs.verdict?.with ?? {};
}

const DMS = caller(
  `${SELECT}${planned("vitest", "needs.select.outputs.tests == 'true'")}${planned("e2e", "needs.select.outputs.e2e != 'none'")}${planned("integration", "needs.select.outputs.e2e == 'all'")}${REPORT}`,
);

test("a DMS repo with a select job gets the jobs its outputs plan in required and its tier in draft, so a sync that writes neither lets a skipped planned job and a draft run pass verdict / verdict", () => {
  assert.deepEqual(verdictWith(DMS), {
    needs: "${{ toJSON(needs) }}",
    required:
      "${{ format('[\"ci\"{0}{1}{2}]', (needs.select.outputs.tests == 'true') && ',\"vitest\"' || '', (needs.select.outputs.e2e != 'none') && ',\"e2e\"' || '', (needs.select.outputs.e2e == 'all') && ',\"integration\"' || '') }}",
    draft: "${{ needs.select.outputs.tier == 'draft' }}",
  });
});

test("a module with no planning requires ci and sets no draft, so a sync that drops ci from required lets a skipped ci pass", () => {
  assert.deepEqual(verdictWith(caller("")), {
    needs: "${{ toJSON(needs) }}",
    required: '["ci"]',
  });
});

test("the e2e-report that runs under always() is not required, and a job under a condition that is not a planner output is not either, so a sync that requires every conditional job fails a run whose report was skipped", () => {
  const text = caller(
    `${SELECT}${planned("e2e", "needs.select.outputs.e2e != 'none'")}${REPORT}${planned("deploy", "github.ref == 'refs/heads/main'")}`,
  );
  const { required } = verdictWith(text);
  assert.ok(String(required).includes('"e2e"'));
  assert.ok(!String(required).includes("e2e-report"));
  assert.ok(!String(required).includes("deploy"));
});

test("a verdict that calls ci-verdict.yml without the inputs gains them and a second sync changes nothing, so a sync that leaves the call an earlier release wrote, or rewrites it on every run, fails", () => {
  const once = rewrite(DMS);
  const without = once.replace(/      required: .*\n      draft: .*\n/, "");
  assert.notEqual(without, once);
  const synced = rewrite(without);
  assert.equal(synced, once);
  assert.equal(rewrite(synced), synced);
});
