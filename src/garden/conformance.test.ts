import assert from "node:assert/strict";
import test from "node:test";

import { conformance, deleteBranchOnMerge } from "./checks/conformance.ts";
import { garden } from "./run.ts";
import { ApiError } from "./api.ts";
import { CALLER, LOCK, checkRun, pull, run } from "./helpers/builders.ts";
import { optStr } from "./json.ts";
import { FakeApi, fixture } from "./helpers/fake-api.ts";
import type { CheckResult } from "./types.ts";

const RENOVATE = '{ "extends": ["github>AntelopeJS/.github:renovate.json5"] }';
const PACKAGE = JSON.stringify({
  devDependencies: { "@antelopejs/tooling-configs": "^0.2.7" },
});

function conformant(api: FakeApi, name = "mongodb"): FakeApi {
  return api
    .repo(name, {
      ".github/workflows/ci.yml": CALLER,
      "renovate.json": RENOVATE,
      "package.json": PACKAGE,
      "pnpm-lock.yaml": LOCK("0.2.7"),
    })
    .ci(name, [run(1, "success", 2)], [checkRun("ci / checks", "success")])
    .route(`/repos/AntelopeJS/${name}/pulls`, []);
}

function world(): FakeApi {
  const api = new FakeApi();
  api.npmPackage(
    "@antelopejs/tooling-configs",
    fixture("npm-tooling-configs.json"),
  );
  api.route("/search/issues", {
    items: [
      { repository_url: "https://api.github.com/repos/AntelopeJS/mongodb" },
    ],
  });
  return api.org([{ name: "mongodb" }]);
}

function subjects(result: CheckResult): string[] {
  assert.equal(result.kind, "findings");
  return result.kind === "findings"
    ? result.findings.map(({ subject }) => subject)
    : [];
}

test("a repository on the shared CI, the preset, the latest pack and a green ci / checks has no finding", async () => {
  const api = conformant(world());
  assert.deepEqual(subjects(await conformance.run(api.context())), []);
});

test("files are read through GraphQL, the workflow files and the manifests of a repository each in one query, so a check that reads one file a call or reads them over REST fails", async () => {
  const api = conformant(world()).repo("mongodb", {
    ".github/workflows/ci.yml": CALLER,
    ".github/workflows/release.yml": "on: push",
    ".github/workflows/docs.yml": "on: push",
    "renovate.json": RENOVATE,
    "package.json": PACKAGE,
    "packages/a/package.json": "{}",
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  assert.deepEqual(subjects(await conformance.run(api.context())), []);
  assert.ok(api.requests.every((path) => !path.includes("/contents/")));
  assert.deepEqual(
    api.queries
      .filter(({ operation }) => operation === "GardenFiles")
      .map(
        ({ variables }) =>
          Object.keys(variables).filter((key) => /^e\d+$/.test(key)).length,
      ),
    [1, 2, 1, 2, 1],
  );
});

test("a file GraphQL truncates is read whole over REST, so a check that trusts the truncated text fails", async () => {
  const api = conformant(world()).truncate(
    "/repos/AntelopeJS/mongodb/contents/pnpm-lock.yaml",
  );
  assert.deepEqual(subjects(await conformance.run(api.context())), []);
  assert.ok(
    api.requests.some((path) =>
      path.startsWith("/repos/AntelopeJS/mongodb/contents/pnpm-lock.yaml"),
    ),
  );
});

test("a caller job not named ci is reported even though the file calls ci-node.yml@v2", async () => {
  const api = conformant(world()).repo("mongodb", {
    ".github/workflows/ci.yml": CALLER.replace("\n  ci:", "\n  checks:"),
    "renovate.json": RENOVATE,
    "package.json": PACKAGE,
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  assert.deepEqual(subjects(await conformance.run(api.context())), [
    "ci-job-id",
  ]);
});

test("a caller pinned to a branch or missing is a ci-caller finding", async () => {
  const pinned = conformant(world()).repo("mongodb", {
    ".github/workflows/ci.yml": CALLER.replace(
      "ci-node.yml@v2",
      "ci-node.yml@main",
    ),
    "renovate.json": RENOVATE,
    "package.json": PACKAGE,
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  assert.ok(
    subjects(await conformance.run(pinned.context())).includes("ci-caller"),
  );
  const inline = conformant(world()).repo("mongodb", {
    ".github/workflows/ci.yml":
      "name: ci\non: push\njobs:\n  checks:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm run checks\n",
    "renovate.json": RENOVATE,
    "package.json": PACKAGE,
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  assert.ok(
    subjects(await conformance.run(inline.context())).includes("ci-caller"),
  );
});

test("tooling-configs runs its own CI jobs without a ci-caller finding", async () => {
  const api = new FakeApi();
  api.npmPackage(
    "@antelopejs/tooling-configs",
    fixture("npm-tooling-configs.json"),
  );
  api.route("/search/issues", {
    items: [
      {
        repository_url:
          "https://api.github.com/repos/AntelopeJS/tooling-configs",
      },
    ],
  });
  const inline = conformant(
    api.org([{ name: "tooling-configs" }]),
    "tooling-configs",
  ).repo("tooling-configs", {
    ".github/workflows/ci.yml":
      "name: ci\non: push\njobs:\n  checks:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm run checks\n",
    "renovate.json": RENOVATE,
    "package.json": PACKAGE,
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  assert.deepEqual(subjects(await conformance.run(inline.context())), []);
});

test("a caller without a ci-renovate-sync job, or pinned to a branch, is a ci-renovate-sync finding", async () => {
  const withCaller = (workflow: string) =>
    conformant(world()).repo("mongodb", {
      ".github/workflows/ci.yml": workflow,
      "renovate.json": RENOVATE,
      "package.json": PACKAGE,
      "pnpm-lock.yaml": LOCK("0.2.7"),
    });
  const missing = CALLER.slice(0, CALLER.indexOf("  renovate-sync:"));
  assert.deepEqual(
    subjects(await conformance.run(withCaller(missing).context())),
    ["ci-renovate-sync"],
  );
  const pinned = CALLER.replace(
    "ci-renovate-sync.yml@v2",
    "ci-renovate-sync.yml@main",
  );
  assert.deepEqual(
    subjects(await conformance.run(withCaller(pinned).context())),
    ["ci-renovate-sync"],
  );
});

test("a release caller left on the old major of the shared workflows is a workflow-major finding until it calls the current major", async () => {
  const consumer = (release: string) =>
    conformant(world()).repo("mongodb", {
      ".github/workflows/ci.yml": CALLER,
      ".github/workflows/release.yml": `name: Release\non: push\njobs:\n  release:\n    uses: AntelopeJS/.github/.github/workflows/release-npm-public.yml@${release}\n  update:\n    uses: AntelopeJS/.github/.github/workflows/modules-update.yml@v1\n`,
      "renovate.json": RENOVATE,
      "package.json": PACKAGE,
      "pnpm-lock.yaml": LOCK("0.2.7"),
    });
  const lagging = await conformance.run(consumer("v1").context());
  assert.deepEqual(subjects(lagging), ["workflow-major"]);
  assert.match(
    lagging.kind === "findings" ? lagging.findings[0].evidence : "",
    /^\.github\/workflows\/release\.yml calls AntelopeJS\/\.github\/\.github\/workflows\/release-npm-public\.yml@v1\. @antelopejs\/tooling-configs is \^0\.2\.7\.$/,
  );
  assert.deepEqual(
    subjects(await conformance.run(consumer("v2").context())),
    [],
  );
});

test("a ci.yml whose callers are both on the old major is one workflow-major finding, not a ci-caller and a ci-renovate-sync one", async () => {
  const api = conformant(world()).repo("mongodb", {
    ".github/workflows/ci.yml": CALLER.replaceAll(".yml@v2", ".yml@v1"),
    "renovate.json": RENOVATE,
    "package.json": PACKAGE,
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  const result = await conformance.run(api.context());
  assert.deepEqual(subjects(result), ["workflow-major"]);
  assert.match(
    result.kind === "findings" ? result.findings[0].evidence : "",
    /ci-node\.yml@v1; .*ci-renovate-sync\.yml@v1\./,
  );
});

test("a branch ref beside an old-major caller is still its own finding, and a newer major is not an older one", async () => {
  const withCaller = (workflow: string) =>
    conformant(world()).repo("mongodb", {
      ".github/workflows/ci.yml": workflow,
      "renovate.json": RENOVATE,
      "package.json": PACKAGE,
      "pnpm-lock.yaml": LOCK("0.2.7"),
    });
  const mixed = CALLER.replace("ci-node.yml@v2", "ci-node.yml@v1").replace(
    "ci-renovate-sync.yml@v2",
    "ci-renovate-sync.yml@main",
  );
  assert.deepEqual(
    subjects(await conformance.run(withCaller(mixed).context())),
    ["ci-renovate-sync", "workflow-major"],
  );
  const newer = CALLER.replace("ci-node.yml@v2", "ci-node.yml@v3");
  assert.deepEqual(
    subjects(await conformance.run(withCaller(newer).context())),
    ["ci-caller"],
  );
});

test("a Renovate file that does not extend the preset is reported, one that does is not", async () => {
  const api = conformant(world()).repo("mongodb", {
    ".github/workflows/ci.yml": CALLER,
    "renovate.json": '{ "extends": ["config:recommended"] }',
    "package.json": PACKAGE,
    "pnpm-lock.yaml": LOCK("0.2.7"),
  });
  assert.deepEqual(subjects(await conformance.run(api.context())), [
    "renovate-config",
  ]);
});

test("the locked version decides currency, and a Renovate PR under 7 days old excuses a stale pack, one of 8 days does not", async () => {
  const stale = (pulls: ReturnType<typeof pull>[]) =>
    conformant(world())
      .repo("mongodb", {
        ".github/workflows/ci.yml": CALLER,
        "renovate.json": RENOVATE,
        "package.json": PACKAGE,
        "pnpm-lock.yaml": LOCK("0.2.5"),
      })
      .route("/repos/AntelopeJS/mongodb/pulls", pulls);
  const bump = (hours: number) =>
    pull(
      7,
      "chore(deps): update @antelopejs/tooling-configs to v0.2.7",
      "renovate[bot]",
      hours,
    );
  assert.deepEqual(subjects(await conformance.run(stale([]).context())), [
    "tooling-configs",
  ]);
  assert.deepEqual(
    subjects(await conformance.run(stale([bump(24 * 6)]).context())),
    [],
  );
  assert.deepEqual(
    subjects(await conformance.run(stale([bump(24 * 8)]).context())),
    ["tooling-configs"],
  );
});

test("the repository publishing @antelopejs/tooling-configs needs no dependency on it, a repository naming another package does", async () => {
  const named = (name: string) =>
    conformant(world()).repo("mongodb", {
      ".github/workflows/ci.yml": CALLER,
      "renovate.json": RENOVATE,
      "package.json": JSON.stringify({ name }),
    });
  assert.deepEqual(
    subjects(
      await conformance.run(named("@antelopejs/tooling-configs").context()),
    ),
    [],
  );
  assert.deepEqual(
    subjects(await conformance.run(named("@antelopejs/mongodb").context())),
    ["tooling-configs"],
  );
});

test("a red ci / checks on the newest push and a repository still reporting the legacy context are told apart", async () => {
  const red = conformant(world()).ci(
    "mongodb",
    [run(1, "failure", 2)],
    [checkRun("ci / checks", "failure")],
  );
  assert.deepEqual(subjects(await conformance.run(red.context())), [
    "checks-red",
  ]);
  const legacy = conformant(world()).ci(
    "mongodb",
    [run(1, "success", 2)],
    [checkRun("checks", "success")],
  );
  assert.deepEqual(subjects(await conformance.run(legacy.context())), [
    "checks-context",
  ]);
});

test("a branch that reports verdict is judged by verdict, where a check that reads only ci / checks calls a verdict-only branch the legacy context and misses a red verdict", async () => {
  const verdictOnly = conformant(world()).ci(
    "mongodb",
    [run(1, "success", 2)],
    [checkRun("verdict", "success")],
  );
  assert.deepEqual(subjects(await conformance.run(verdictOnly.context())), []);
  const red = conformant(world()).ci(
    "mongodb",
    [run(1, "failure", 2)],
    [checkRun("ci / checks", "success"), checkRun("verdict", "failure")],
  );
  const result = await conformance.run(red.context());
  assert.deepEqual(subjects(result), ["checks-red"]);
  if (result.kind === "findings")
    assert.match(result.findings[0].evidence, /^verdict on main is failure/);
});

test("a branch that reports verdict / verdict is judged by it, where a check that does not know the synced context calls it a wrong context and misses its red run", async () => {
  const synced = conformant(world()).ci(
    "mongodb",
    [run(1, "success", 2)],
    [checkRun("verdict / verdict", "success")],
  );
  assert.deepEqual(subjects(await conformance.run(synced.context())), []);
  const red = conformant(world()).ci(
    "mongodb",
    [run(1, "failure", 2)],
    [
      checkRun("ci / checks", "success"),
      checkRun("verdict / verdict", "failure"),
    ],
  );
  const result = await conformance.run(red.context());
  assert.deepEqual(subjects(result), ["checks-red"]);
  if (result.kind === "findings")
    assert.match(
      result.findings[0].evidence,
      /^verdict \/ verdict on main is failure/,
    );
});

test("a ci.yml run still in progress with no ci / checks yet is not reported as checks-context", async () => {
  const pending = conformant(world()).ci(
    "mongodb",
    [{ ...run(1, "", 0), status: "in_progress", conclusion: null }],
    [],
  );
  assert.deepEqual(subjects(await conformance.run(pending.context())), []);
  const done = conformant(world()).ci("mongodb", [run(1, "success", 0)], []);
  assert.deepEqual(subjects(await conformance.run(done.context())), [
    "checks-context",
  ]);
});

test("the newest nightly run's checks are judged, so a check that reads only push runs falls back to the branch head", async () => {
  const nightly = conformant(world())
    .ci(
      "mongodb",
      [{ ...run(1, "failure", 2), event: "schedule" }],
      [checkRun("ci / checks", "failure")],
    )
    .route("/repos/AntelopeJS/mongodb/commits/main/check-runs", {
      check_runs: [checkRun("ci / checks", "success")],
    });
  assert.deepEqual(subjects(await conformance.run(nightly.context())), [
    "checks-red",
  ]);
});

test("a TypeScript repository without the pack is new, an N4 one and a non-TypeScript one are not", async () => {
  const api = conformant(world()).org([
    { name: "mongodb" },
    { name: "cloud", pack: "none", tier: "N3" },
    { name: "cloud-pricing-app", pack: "none", tier: "N4" },
    { name: "interfaces", pack: "none", tier: "N1", language: "JSON" },
  ]);
  const result = await conformance.run(api.context());
  assert.equal(result.kind, "findings");
  const created =
    result.kind === "findings"
      ? result.findings.filter(({ subject }) => subject === "new")
      : [];
  assert.deepEqual(
    created.map(({ repo }) => repo),
    ["cloud"],
  );
});

test("the Mend selection flags repositories without Renovate activity, except k8s-gitops-infra and N4", async () => {
  const api = conformant(conformant(world()), "redis").org([
    { name: "mongodb" },
    { name: "redis", tier: "N1" },
    { name: "k8s-gitops-infra", pack: "none", tier: "N3", language: "Python" },
    { name: "datatable-new", pack: "none", tier: "N4" },
  ]);
  const result = await conformance.run(api.context());
  const flagged =
    result.kind === "findings"
      ? result.findings.filter(({ subject }) => subject === "renovate-app")
      : [];
  assert.deepEqual(
    flagged.map(({ repo }) => repo),
    ["redis"],
  );
  assert.match(flagged[0].doneMeans, /Antony adds/);
});

test("dms-cicd and cms repositories are never listed and no request names them", async () => {
  const api = conformant(world()).org([
    { name: "mongodb" },
    { name: "dms-cicd" },
    { name: "cms-api", tier: "N3" },
    { name: "cms" },
  ]);
  const repos = await api.context().repos();
  await conformance.run(api.context());
  assert.deepEqual(
    repos.map(({ name }) => name),
    ["mongodb"],
  );
  assert.equal(
    api.requests.some((path) => /dms-cicd|\/cms/.test(path)),
    false,
  );
  assert.equal(
    api.queries.some(({ variables }) =>
      /^(?:dms-cicd|cms)/.test(optStr(variables, "name") ?? ""),
    ),
    false,
  );
});

test("a repository whose reads fail does not hide the findings of the others", async () => {
  const api = conformant(world()).org([{ name: "mongodb" }, { name: "redis" }]);
  api.route(
    "/repos/AntelopeJS/redis/git/trees/main",
    new ApiError(500, "boom"),
  );
  await assert.rejects(conformance.run(api.context()), /redis: boom/);
});

test("delete_branch_on_merge off is a conformance finding, and unreadable fails without hiding the repository's other findings", async () => {
  const off = conformant(world()).route("/repos/AntelopeJS/mongodb", {
    delete_branch_on_merge: false,
  });
  assert.deepEqual(subjects(await deleteBranchOnMerge.run(off.context())), [
    "delete-branch-on-merge",
  ]);
  const on = conformant(world()).route("/repos/AntelopeJS/mongodb", {
    delete_branch_on_merge: true,
  });
  assert.deepEqual(subjects(await deleteBranchOnMerge.run(on.context())), []);
  const hidden = conformant(world())
    .repo("mongodb", {
      ".github/workflows/ci.yml": CALLER,
      "package.json": PACKAGE,
      "pnpm-lock.yaml": LOCK("0.2.7"),
    })
    .route("/repos/AntelopeJS/mongodb", {});
  const outcome = await garden(hidden, {
    checks: [conformance, deleteBranchOnMerge],
  });
  assert.deepEqual(
    outcome.report.findings.map(({ check, subject }) => `${check} ${subject}`),
    ["conformance renovate-config"],
  );
  assert.match(
    outcome.failures.map(({ reason }) => reason).join(),
    /delete_branch_on_merge is not readable/,
  );
});

test("--apply turns delete_branch_on_merge on where it is off, writes nothing for other findings or without the flag, and reports a failed write", async () => {
  const setup = (body: { delete_branch_on_merge: boolean }) =>
    conformant(world())
      .repo("mongodb", {
        ".github/workflows/ci.yml": CALLER,
        "package.json": PACKAGE,
        "pnpm-lock.yaml": LOCK("0.2.7"),
      })
      .route("/repos/AntelopeJS/mongodb", body);
  const checks = [conformance, deleteBranchOnMerge];
  const dry = setup({ delete_branch_on_merge: false });
  await garden(dry, { checks });
  assert.deepEqual(dry.writes, []);
  const wet = setup({ delete_branch_on_merge: false });
  await garden(wet, { apply: true, checks });
  assert.deepEqual(wet.writes, [
    {
      method: "PATCH",
      path: "/repos/AntelopeJS/mongodb",
      body: { delete_branch_on_merge: true },
    },
  ]);
  const on = setup({ delete_branch_on_merge: true });
  await garden(on, { apply: true, checks });
  assert.deepEqual(on.writes, []);
  const refused = setup({ delete_branch_on_merge: false });
  refused.refuse("/repos/AntelopeJS/mongodb", 422);
  const outcome = await garden(refused, {
    apply: true,
    checks,
  });
  assert.deepEqual(outcome.failures, [
    {
      check: "apply",
      reason: "mongodb: PATCH /repos/AntelopeJS/mongodb: HTTP 422",
    },
  ]);
});
