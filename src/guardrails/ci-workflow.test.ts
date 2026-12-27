import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parseDocument } from "yaml";

import {
  CI_RENOVATE_SYNC_REF,
  RELEASE_APP_SECRETS_YAML,
} from "./ci-maintenance.ts";
import {
  CI_CALLER,
  CI_CONTEXT,
  CI_NODE_REF,
  ciTriggers,
  ciWorkflow,
} from "./ci-workflow.ts";
import { NIGHTLY_INPUT, verdictJob } from "./ci-verdict.ts";
import { syncRepository } from "./sync.ts";
import {
  PACKAGE_ROOT,
  bin,
  commit,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";
import { ciNodeCallers, ciRenovateSyncCallers } from "./workflow.ts";
import { RUNS_ON } from "./ci-runners.ts";

function rewrite(text: string): string {
  return ciWorkflow(text, ciNodeCallers(text), ciRenovateSyncCallers(text))
    .content;
}

interface JobView {
  permissions?: Record<string, string>;
  with?: Record<string, string | boolean>;
  uses?: string;
  if?: string;
  needs?: string | string[];
  "runs-on"?: string;
  steps?: string[];
}

function jobs(text: string): Record<string, JobView> {
  return parseDocument(text).toJS().jobs;
}

const WRITE_GRANTED_CALLER = `name: ci
on:
  push:
    branches:
      - main
  pull_request:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  ci:
    permissions:
      contents: write
      actions: write
    uses: ${CI_NODE_REF}
`;

const LEGACY = `name: ci
on:
  push:
    branches: [main]
jobs:
  checks:
    name: Checks
    uses: ${CI_NODE_REF}
    with:
      docs-files: README.md
  deploy:
    needs: [checks]
    runs-on: ubuntu-latest
    steps:
      - run: echo done
  notify:
    needs: checks
    runs-on: ubuntu-latest
    steps:
      - run: echo done
`;

test("the default caller reports the context ci / checks, because its job id is ci and it has no name", () => {
  const [caller] = ciNodeCallers(CI_CALLER);
  assert.deepEqual(caller, { id: "ci", uses: CI_NODE_REF, named: false });
  assert.equal(CI_CONTEXT, "ci / checks");
});

test("a new caller lists the computed docs-files, so a second run that still has to add them fails", () => {
  const plan = { docsFiles: ["README.md"], exists: () => true };
  const created = ciWorkflow(undefined, [], [], { docsFiles: plan }).content;
  assert.equal(jobs(created).ci.with?.["docs-files"], "README.md\n");
  assert.equal(
    ciWorkflow(
      created,
      ciNodeCallers(created),
      ciRenovateSyncCallers(created),
      { docsFiles: plan },
    ).content,
    created,
  );
});

test("a caller under another id is renamed to ci, loses its name, keeps its inputs and drags its dependents along", () => {
  const rewritten = rewrite(LEGACY);
  assert.deepEqual(ciNodeCallers(rewritten), [
    { id: "ci", uses: CI_NODE_REF, named: false },
  ]);
  assert.match(rewritten, /docs-files: README\.md/);
  assert.deepEqual(jobs(rewritten).deploy.needs, ["ci"]);
  assert.equal(jobs(rewritten).notify.needs, "ci");
  assert.equal(rewrite(rewritten), rewritten);
});

const DMS_AGGREGATE = `name: ci
on:
  push:
    branches: [main]
jobs:
  checks:
    uses: ${CI_NODE_REF}
  ubuntu:
    needs: [checks, other, checks-extra]
    if: always() && needs.checks.result == 'skipped'
    runs-on: ubuntu-latest
    env:
      CI_RESULT: \${{ needs['checks'].result }}
      KEPT: \${{ needs.checks-extra.result }}
    steps:
      - if: needs.checks.result == 'skipped' || needs.other.result == 'failure'
        run: echo "needs.checks stays in plain text"
      - run: echo \${{ needs.checks.result }}
  other:
    runs-on: ubuntu-latest
    steps: []
  checks-extra:
    runs-on: ubuntu-latest
    steps: []
`;

test("renaming the caller to ci also rewrites needs.<old-id> in if, env and run expressions and leaves other ids and plain text alone", () => {
  const rewritten = rewrite(DMS_AGGREGATE);
  const aggregate = jobs(rewritten).ubuntu;
  assert.equal(aggregate.if, "always() && needs.ci.result == 'skipped'");
  assert.match(rewritten, /CI_RESULT: \$\{\{ needs\['ci'\]\.result \}\}/);
  assert.match(rewritten, /KEPT: \$\{\{ needs\.checks-extra\.result \}\}/);
  assert.match(
    rewritten,
    /- if: needs\.ci\.result == 'skipped' \|\| needs\.other\.result == 'failure'/,
  );
  assert.match(rewritten, /echo "needs\.checks stays in plain text"/);
  assert.match(rewritten, /echo \$\{\{ needs\.ci\.result \}\}/);
  assert.equal(rewrite(rewritten), rewritten);
});

test("a conformant caller is returned byte for byte, comments and extra jobs included", () => {
  const text = `# keep me\nname: ci\n${ciTriggers}jobs:\n  ci:\n    permissions:\n      contents: read\n    uses: ${CI_NODE_REF}\n    with:\n      renovate-sync: false\n      test-job: true\n      docs-files: README.md # docs\n      nightly: ${NIGHTLY_INPUT}\n  renovate-sync:\n    permissions:\n      contents: write\n    uses: ${CI_RENOVATE_SYNC_REF}\n${RELEASE_APP_SECRETS_YAML}  deploy:\n    needs: ci\n    runs-on: ${RUNS_ON.linux}\n    steps: []\n${verdictJob(["ci", "renovate-sync", "deploy"])}`;
  assert.equal(rewrite(text), text);
  assert.equal(rewrite(CI_CALLER), CI_CALLER);
});

test("the canonical caller keeps the job ci read-only and gives only the renovate-sync job the write grants", () => {
  const parsed = jobs(CI_CALLER);
  assert.deepEqual(parsed.ci.permissions, { contents: "read" });
  assert.deepEqual(parsed.ci.with, {
    "renovate-sync": false,
    "test-job": true,
    nightly: NIGHTLY_INPUT,
  });
  assert.deepEqual(parsed["renovate-sync"].permissions, {
    contents: "write",
  });
  assert.equal(parsed["renovate-sync"].uses, CI_RENOVATE_SYNC_REF);
  assert.deepEqual(ciRenovateSyncCallers(CI_CALLER), [
    { id: "renovate-sync", uses: CI_RENOVATE_SYNC_REF, named: false },
  ]);
});

test("a renovate-sync job still granting actions and statuses write is cut back to contents write", () => {
  const overGranted = CI_CALLER.replace(
    "      contents: write\n    uses: " + CI_RENOVATE_SYNC_REF,
    "      contents: write\n      actions: write\n      statuses: write\n    uses: " +
      CI_RENOVATE_SYNC_REF,
  );
  assert.notEqual(overGranted, CI_CALLER);
  const rewritten = rewrite(overGranted);
  assert.deepEqual(jobs(rewritten)["renovate-sync"].permissions, {
    contents: "write",
  });
  assert.equal(rewrite(rewritten), rewritten);
});

test("an old-shape caller with write grants is rewritten to the new shape and the rewrite is idempotent", () => {
  const rewritten = rewrite(WRITE_GRANTED_CALLER);
  const parsed = jobs(rewritten);
  assert.deepEqual(parsed.ci.permissions, { contents: "read" });
  assert.deepEqual(parsed.ci.with, {
    "renovate-sync": false,
    "test-job": true,
    nightly: NIGHTLY_INPUT,
  });
  assert.equal(parsed.ci.uses, CI_NODE_REF);
  assert.deepEqual(parsed["renovate-sync"], jobs(CI_CALLER)["renovate-sync"]);
  assert.equal(rewrite(rewritten), rewritten);
});

test("rewriting keeps the other inputs, comments and other jobs and moves a caller pinned to a branch to the shared tag, so a rewrite that keeps the branch ref fails", () => {
  const branch = "AntelopeJS/.github/.github/workflows/ci-node.yml@fix/branch";
  const text = `# keep me\nname: ci\non: [push, workflow_dispatch]\njobs:\n  ci:\n    uses: ${branch} # pinned\n    with:\n      docs-files: README.md\n      renovate-sync: true\n  deploy:\n    needs: ci\n    runs-on: ${RUNS_ON.linux}\n    steps: []\n`;
  const rewritten = rewrite(text);
  const parsed = jobs(rewritten);
  assert.equal(parsed.ci.uses, CI_NODE_REF);
  assert.deepEqual(parsed.ci.with, {
    "docs-files": "README.md",
    "renovate-sync": false,
    "test-job": true,
    nightly: NIGHTLY_INPUT,
  });
  assert.deepEqual(parsed.ci.permissions, { contents: "read" });
  assert.deepEqual(parsed.deploy, {
    needs: "ci",
    "runs-on": RUNS_ON.linux,
    steps: [],
  });
  assert.match(rewritten, /^# keep me\n/);
  assert.match(rewritten, /# pinned/);
  assert.equal(rewrite(rewritten), rewritten);
});

test("the comment lines under an empty last key of a ci.yml without a final newline are kept, where a reader that drops the source's last line as the empty one after the newline loses the last comment", () => {
  const text = `on: pull_request\njobs:\n  ci:\n    uses: ${CI_NODE_REF}\n  lint:\n    runs-on: ${RUNS_ON.linux}\n    steps: []\n    env:\n    # FOO: bar\n    # BAZ: qux`;
  const rewritten = rewrite(text);
  assert.match(rewritten, /# FOO: bar\n\s*# BAZ: qux/);
});

test("a caller without the test-job input gets test-job: true, with or without a with block, and the rewrite is idempotent", () => {
  const bare = `on: workflow_dispatch\njobs:\n  ci:\n    permissions:\n      contents: read\n    uses: ${CI_NODE_REF}\n`;
  const withOther = `${bare}    with:\n      docs-files: README.md\n`;
  for (const text of [bare, withOther]) {
    const rewritten = rewrite(text);
    assert.equal(jobs(rewritten).ci.with?.["test-job"], true);
    assert.equal(rewrite(rewritten), rewritten);
  }
  assert.equal(jobs(rewrite(withOther)).ci.with?.["docs-files"], "README.md");
});

test("a caller that sets test-job itself keeps its value, so a repository can opt out", () => {
  const optOut = `${ciTriggers}jobs:\n  ci:\n    permissions:\n      contents: read\n    uses: ${CI_NODE_REF}\n    with:\n      renovate-sync: false\n      test-job: false\n      nightly: ${NIGHTLY_INPUT}\n  renovate-sync:\n    permissions:\n      contents: write\n    uses: ${CI_RENOVATE_SYNC_REF}\n${RELEASE_APP_SECRETS_YAML}${verdictJob(["ci", "renovate-sync"])}`;
  assert.equal(rewrite(optOut), optOut);
});

test("an existing renovate-sync caller keeps its id and condition, moves to the shared tag and has its grants set, so a rewrite that keeps its branch ref fails", () => {
  const ref =
    "AntelopeJS/.github/.github/workflows/ci-renovate-sync.yml@fix/branch";
  const text = `name: ci\non: [workflow_dispatch]\njobs:\n  ci:\n    permissions:\n      contents: read\n    uses: ${CI_NODE_REF}\n    with:\n      renovate-sync: false\n  sync:\n    if: github.event_name == 'pull_request'\n    permissions: write-all\n    uses: ${ref}\n`;
  const parsed = jobs(rewrite(text));
  assert.deepEqual(Object.keys(parsed), ["ci", "sync", "verdict"]);
  assert.equal(parsed.sync.uses, CI_RENOVATE_SYNC_REF);
  assert.equal(parsed.sync.if, "github.event_name == 'pull_request'");
  assert.deepEqual(parsed.sync.permissions, {
    contents: "write",
  });
});

test("a renovate-sync caller forwards RELEASE_APP_ID and RELEASE_APP_PRIVATE_KEY, keeps a secret of its own and secrets: inherit, and a second run changes nothing, so a sync that leaves the push on GITHUB_TOKEN, which starts no checks on the Renovate pull request, or overwrites the caller's secrets fails", () => {
  const caller = (secrets: string) =>
    `name: ci\non: [workflow_dispatch]\njobs:\n  ci:\n    permissions:\n      contents: read\n    uses: ${CI_NODE_REF}\n    with:\n      renovate-sync: false\n  sync:\n    permissions:\n      contents: write\n    uses: ${CI_RENOVATE_SYNC_REF}\n${secrets}`;
  const forwarded = {
    RELEASE_APP_ID: "${{ secrets.RELEASE_APP_ID }}",
    RELEASE_APP_PRIVATE_KEY: "${{ secrets.RELEASE_APP_PRIVATE_KEY }}",
  };
  const bare = rewrite(caller(""));
  assert.deepEqual(parseDocument(bare).toJS().jobs.sync.secrets, forwarded);
  assert.equal(rewrite(bare), bare);
  const own = rewrite(
    caller("    secrets:\n      OTHER: ${{ secrets.OTHER }}\n"),
  );
  assert.deepEqual(parseDocument(own).toJS().jobs.sync.secrets, {
    OTHER: "${{ secrets.OTHER }}",
    ...forwarded,
  });
  const inherit = rewrite(caller("    secrets: inherit\n"));
  assert.equal(parseDocument(inherit).toJS().jobs.sync.secrets, "inherit");
  assert.deepEqual(
    parseDocument(CI_CALLER).toJS().jobs["renovate-sync"].secrets,
    forwarded,
  );
});

test("a renovate-sync job that does not call ci-renovate-sync.yml blocks the sync instead of being overwritten", () => {
  const clash = `on: workflow_dispatch\njobs:\n  ci:\n    uses: ${CI_NODE_REF}\n  renovate-sync:\n    runs-on: ubuntu-latest\n    steps: []\n`;
  assert.throws(
    () => rewrite(clash),
    /a job named renovate-sync already exists/,
  );
});

test("a ci-node.yml caller that itself uses the id renovate-sync gets its own error, not the one about a foreign job", () => {
  const text = `on: workflow_dispatch\njobs:\n  renovate-sync:\n    uses: ${CI_NODE_REF}\n`;
  assert.throws(
    () => rewrite(text),
    /the job renovate-sync calls ci-node\.yml, but that id is reserved/,
  );
});

test("a rewritten caller passes the pack's own formatter check, whether old-shape, renamed with flow needs, or with a long flow list", (t) => {
  const root = testRepo(t, false);
  const long =
    "[checks, backend, frontend-test, frontend-verify, docs-playground, verify-map, formal]";
  const dependencies = long
    .slice("[checks, ".length, -1)
    .split(", ")
    .map((id) => `  ${id}:\n    runs-on: ubuntu-latest\n    steps: []\n`)
    .join("");
  const cases = {
    old: WRITE_GRANTED_CALLER,
    renamed: `name: ci\non: { push: { branches: [main] }, pull_request: {} }\njobs:\n  checks:\n    name: Checks\n    uses: ${CI_NODE_REF}\n    with: { docs-files: README.md }\n  deploy:\n    needs: [checks]\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo done\n  notify:\n    needs: ${long}\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo done\n${dependencies}`,
  };
  for (const [name, text] of Object.entries(cases)) {
    const rewritten = rewrite(text);
    assert.notEqual(rewritten, text, name);
    put(root, `${name}.yml`, rewritten);
    const check = spawnSync(
      process.execPath,
      [
        join(PACKAGE_ROOT, "node_modules/oxfmt/bin/oxfmt"),
        "-c",
        join(PACKAGE_ROOT, "oxfmt.config.ts"),
        "--check",
        `${name}.yml`,
      ],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(check.status, 0, `${name}: ${check.stdout}${check.stderr}`);
    assert.equal(rewrite(rewritten), rewritten, name);
  }
});

test("a renamed caller still gets a renovate-sync job and keeps its dependents", () => {
  const parsed = jobs(rewrite(LEGACY));
  assert.deepEqual(Object.keys(parsed), [
    "ci",
    "deploy",
    "notify",
    "renovate-sync",
    "verdict",
  ]);
  assert.deepEqual(parsed.ci.with, {
    "docs-files": "README.md",
    "renovate-sync": false,
    "test-job": true,
    nightly: NIGHTLY_INPUT,
  });
});

test("an inline CI without a caller job is left alone, not replaced", () => {
  const inline =
    "name: ci\njobs:\n  checks:\n    steps:\n      - run: pnpm run checks\n";
  assert.equal(rewrite(inline), inline);
});

test("another job already named ci blocks the rename instead of overwriting it", () => {
  const clash = `jobs:\n  checks:\n    uses: ${CI_NODE_REF}\n  ci:\n    runs-on: ubuntu-latest\n    steps: []\n`;
  assert.throws(() => rewrite(clash), /a job named ci already exists/);
});

test("sync writes the ci caller into a repository without it, never a mutation caller, and sync --check reports a drifted caller job id", (t) => {
  const root = testRepo(t, false);
  const first = bin(root, "sync");
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(
    ciNodeCallers(read(root, ".github/workflows/ci.yml")).map(({ id }) => id),
    ["ci"],
  );
  assert.equal(existsSync(join(root, ".github/workflows/mutation.yml")), false);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
  put(root, ".github/workflows/ci.yml", LEGACY);
  commit(root);
  const drift = bin(root, "sync", ["--check"]);
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /Drift: \.github\/workflows\/ci\.yml/);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("sync --check reports an old-shape ci.yml with write grants as drift, sync rewrites it and the new shape is clean", (t) => {
  const root = testRepo(t, false);
  assert.equal(bin(root, "sync").status, 0);
  put(root, ".github/workflows/ci.yml", WRITE_GRANTED_CALLER);
  commit(root);
  const drift = bin(root, "sync", ["--check"]);
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /Drift: \.github\/workflows\/ci\.yml/);
  assert.equal(bin(root, "sync").status, 0);
  const synced = read(root, ".github/workflows/ci.yml");
  assert.deepEqual(jobs(synced).ci.permissions, { contents: "read" });
  assert.deepEqual(jobs(synced)["renovate-sync"].permissions, {
    contents: "write",
  });
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
  put(
    root,
    ".github/workflows/ci.yml",
    CI_CALLER.replace(
      "test-job: true\n",
      "test-job: true\n      affected-tests: true\n",
    ),
  );
  commit(root);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("the caller job holds exactly contents read, whatever permissions it had", () => {
  for (const permissions of ["", "\n    permissions: write-all"]) {
    const rewritten = rewrite(
      `on: push\njobs:\n  ci:${permissions}\n    uses: ${CI_NODE_REF}\n`,
    );
    assert.deepEqual(jobs(rewritten).ci.permissions, { contents: "read" });
  }
});

test("the template profile syncs the caller too", (t) => {
  const root = testRepo(t, false);
  const check = syncRepository(root, { check: true, profile: "template" });
  assert.equal(check.paths.includes(".github/workflows/ci.yml"), true);
});

test("sync leaves an existing mutation caller alone and --check accepts it", (t) => {
  const root = testRepo(t, false);
  const caller = "name: mutation\non: workflow_dispatch\njobs: {}\n";
  put(root, ".github/workflows/mutation.yml", caller);
  commit(root);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(read(root, ".github/workflows/mutation.yml"), caller);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});
