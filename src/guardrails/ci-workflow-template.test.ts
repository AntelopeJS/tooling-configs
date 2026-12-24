import assert from "node:assert/strict";
import test from "node:test";

import {
  CI_CALLER,
  CI_NODE_REF,
  ciTriggers,
  ciWorkflow,
} from "./ci-workflow.ts";
import {
  MODULE_LOCKS_REF,
  CI_RENOVATE_SYNC_REF,
  RELEASE_APP_SECRETS_YAML,
} from "./ci-maintenance.ts";
import { NIGHTLY_INPUT } from "./ci-verdict.ts";
import { jobsOf, syncCi } from "./helpers/ci-text.ts";

const VERDICT_REF = "AntelopeJS/.github/.github/workflows/ci-verdict.yml@v2";

const MODULE_LOCKS_JOB = `  module-locks:
    needs: ci
    if: \${{ !cancelled() }}
    permissions:
      contents: read
      actions: read
    uses: ${MODULE_LOCKS_REF}
${RELEASE_APP_SECRETS_YAML}`;

const CONCURRENCY = `concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}
`;

/** The ci.yml a template repository carries before this change: the caller, both maintenance jobs and a hand-written verdict. */
const HAND_VERDICT = `  verdict:
    needs: [ci, renovate-sync, module-locks]
    if: \${{ !cancelled() }}
    runs-on: ubuntu-latest
    steps:
      - run: exit 1
        if: contains(needs.*.result, 'failure')
`;

function templateCi(verdict: string): string {
  const [head] = CI_CALLER.split("  verdict:");
  return `${head}${MODULE_LOCKS_JOB}${verdict}`;
}

const SOURCE_CI = templateCi(HAND_VERDICT);

function verdictNeeds(text: string): string[] {
  return [jobsOf(text).verdict.needs ?? []].flat();
}

test("the template source keeps renovate-sync and module-locks, gets the pull request concurrency, and its verdict calls ci-verdict.yml needing every job, so a sync that drops a maintenance job or the verdict call fails", () => {
  const { content } = syncCi(SOURCE_CI, { template: "source" });
  const jobs = jobsOf(content);
  assert.deepEqual(Object.keys(jobs), [
    "ci",
    "renovate-sync",
    "module-locks",
    "verdict",
  ]);
  assert.equal(jobs["renovate-sync"].uses, CI_RENOVATE_SYNC_REF);
  assert.equal(jobs["module-locks"].uses, MODULE_LOCKS_REF);
  assert.equal(jobs.verdict.uses, VERDICT_REF);
  assert.deepEqual(verdictNeeds(content), [
    "ci",
    "renovate-sync",
    "module-locks",
  ]);
  assert.ok(content.includes(CONCURRENCY), content);
  assert.equal(syncCi(content, { template: "source" }).content, content);
});

test("the template source without a module-locks job gets the canonical one before its verdict, so a sync that only keeps an existing job leaves the source unable to refresh module locks", () => {
  const without = CI_CALLER;
  const { content } = syncCi(without, { template: "source" });
  assert.deepEqual(Object.keys(jobsOf(content)), [
    "ci",
    "renovate-sync",
    "module-locks",
    "verdict",
  ]);
  assert.ok(content.includes(MODULE_LOCKS_JOB), content);
  assert.deepEqual(verdictNeeds(content), [
    "ci",
    "renovate-sync",
    "module-locks",
  ]);
});

test("a new ci.yml for the template source carries both maintenance jobs, and one for a scaffold neither, so a sync that ignores the role writes the wrong file", () => {
  const plan = { placeholderTests: false };
  const source = ciWorkflow(undefined, [], [], { ...plan, template: "source" });
  assert.deepEqual(Object.keys(jobsOf(source.content)), [
    "ci",
    "renovate-sync",
    "module-locks",
    "verdict",
  ]);
  const scaffold = ciWorkflow(undefined, [], [], {
    ...plan,
    template: "scaffold",
  });
  assert.deepEqual(Object.keys(jobsOf(scaffold.content)), ["ci", "verdict"]);
  assert.deepEqual(verdictNeeds(scaffold.content), ["ci"]);
  assert.equal(jobsOf(scaffold.content).verdict.uses, VERDICT_REF);
  assert.ok(scaffold.content.includes(CONCURRENCY), scaffold.content);
});

const OLD_MODULE_LOCKS_REF = MODULE_LOCKS_REF.replace("@v2", "@v1");

function withModuleLocks(job: string): string {
  const [head] = CI_CALLER.split("  verdict:");
  return `${head}${job}${HAND_VERDICT}`;
}

test("the template source repairs a module-locks job on an old ref, without grants or secrets, so a sync that skips existing jobs keeps them broken", () => {
  const old = withModuleLocks(`  module-locks:
    needs: ci
    permissions:
      contents: write
    uses: ${OLD_MODULE_LOCKS_REF}
    secrets:
      RELEASE_APP_ID: \${{ secrets.RELEASE_APP_ID }}
`);
  const fixed = jobsOf(syncCi(old, { template: "source" }).content)[
    "module-locks"
  ];
  assert.equal(fixed.uses, MODULE_LOCKS_REF);
  assert.deepEqual(fixed.permissions, { contents: "read", actions: "read" });
  assert.deepEqual(fixed.secrets, {
    RELEASE_APP_ID: "${{ secrets.RELEASE_APP_ID }}",
    RELEASE_APP_PRIVATE_KEY: "${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
  });
});

test("the template source leaves the secrets of a module-locks job that passes `secrets: inherit` alone, so a sync that forwards the two secrets beside inherit writes an invalid job", () => {
  const inherit = withModuleLocks(`  module-locks:
    needs: ci
    permissions:
      contents: read
      actions: read
    uses: ${MODULE_LOCKS_REF}
    secrets: inherit
`);
  const { content } = syncCi(inherit, { template: "source" });
  assert.equal(jobsOf(content)["module-locks"].secrets, "inherit");
});

test("a project scaffolded from the template loses renovate-sync and module-locks at any ref and its verdict needs only ci, so a sync that keeps either job leaves the project needing secrets it lacks", () => {
  const stale = SOURCE_CI.replace(MODULE_LOCKS_REF, OLD_MODULE_LOCKS_REF);
  assert.ok(stale.includes(OLD_MODULE_LOCKS_REF));
  const { content } = syncCi(stale, { template: "scaffold" });
  const jobs = jobsOf(content);
  assert.deepEqual(Object.keys(jobs), ["ci", "verdict"]);
  assert.deepEqual(verdictNeeds(content), ["ci"]);
  assert.equal(jobs.verdict.uses, VERDICT_REF);
  assert.ok(content.includes(CONCURRENCY), content);
  assert.doesNotMatch(content, /RELEASE_APP|module-locks|^ {2}renovate-sync:/m);
  assert.equal(syncCi(content, { template: "scaffold" }).content, content);
});

test("a scaffold's hand-written job that needs a removed maintenance job fails with a message about the scaffold, not the aggregator", () => {
  const hand = `  deploy:
    needs: [ci, module-locks]
    runs-on: ubuntu-latest
    steps: []
`;
  const text = templateCi(hand);
  assert.throws(
    () => syncCi(text, { template: "scaffold" }),
    (error: Error) =>
      error.message.includes(
        "job deploy needs module-locks, but sync removes the job module-locks because a project scaffolded from a template",
      ) && !error.message.includes("re-aggregates"),
  );
  assert.doesNotThrow(() => syncCi(text, { template: "source" }));
});

test("the full profile keeps a module-locks job as written, adds none and adds no concurrency, so a sync that applies the template rules everywhere changes full repositories", () => {
  const withLocks = SOURCE_CI.replace(HAND_VERDICT, "");
  const kept = syncCi(withLocks, {}).content;
  assert.deepEqual(Object.keys(jobsOf(kept)), [
    "ci",
    "renovate-sync",
    "module-locks",
    "verdict",
  ]);
  assert.ok(!kept.includes("concurrency:"), kept);
  const without = syncCi(CI_CALLER, {}).content;
  assert.deepEqual(Object.keys(jobsOf(without)), [
    "ci",
    "renovate-sync",
    "verdict",
  ]);
  assert.equal(without, CI_CALLER);
});

test("the ci caller's module-locks input is left as the repository set it in every role", () => {
  const input = `renovate-sync: false\n      module-locks: true\n      test-job: true`;
  const text = SOURCE_CI.replace(
    "renovate-sync: false\n      test-job: true",
    input,
  );
  for (const template of ["source", "scaffold", undefined] as const)
    assert.equal(
      (syncCi(text, { template }).content.match(/module-locks: true/g) ?? [])
        .length,
      1,
      String(template),
    );
});

test("ci triggers and the nightly input stay as the full profile writes them in the template roles", () => {
  const { content } = syncCi(CI_CALLER, { template: "scaffold" });
  assert.ok(content.includes(ciTriggers), content);
  assert.ok(content.includes(`nightly: ${NIGHTLY_INPUT}`), content);
  assert.equal(jobsOf(content).ci.uses, CI_NODE_REF);
});
