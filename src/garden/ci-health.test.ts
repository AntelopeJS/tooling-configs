import assert from "node:assert/strict";
import test from "node:test";

import { redBranch } from "./checks/ci-health.ts";
import { conformance } from "./checks/conformance.ts";
import { checkRun, run } from "./helpers/builders.ts";
import { FakeApi, fixture } from "./helpers/fake-api.ts";
import type { CheckResult } from "./types.ts";

function world(runs: ReturnType<typeof run>[], tier = "N1"): FakeApi {
  return new FakeApi().org([{ name: "mongodb", tier }]).ci("mongodb", runs);
}

function keys(result: CheckResult): string[] {
  assert.equal(result.kind, "findings");
  return result.kind === "findings"
    ? result.findings.map(({ key }) => key)
    : [];
}

test("a streak red for more than 24 hours is a finding, a shorter one or one broken by a green run is not", async () => {
  const long = world([
    run(3, "failure", 2),
    run(2, "failure", 30),
    run(1, "success", 50),
  ]);
  assert.deepEqual(keys(await redBranch.run(long.context())), [
    "mongodb|red-branch|main",
  ]);
  const short = world([
    run(3, "failure", 2),
    run(2, "failure", 20),
    run(1, "success", 50),
  ]);
  assert.deepEqual(keys(await redBranch.run(short.context())), []);
  const mended = world([run(3, "success", 2), run(2, "failure", 40)]);
  assert.deepEqual(keys(await redBranch.run(mended.context())), []);
});

test("a nightly red for more than 24 hours is a finding and a pull request run neither starts nor ends the streak, so a check that reads only push runs fails", async () => {
  const nightly = world([
    { ...run(4, "success", 1), event: "pull_request" },
    { ...run(3, "failure", 2), event: "schedule" },
    { ...run(2, "failure", 26), event: "schedule" },
    run(1, "success", 50),
  ]);
  assert.deepEqual(keys(await redBranch.run(nightly.context())), [
    "mongodb|red-branch|main",
  ]);
});

test("a leftover next or develop branch does not move the judgement off main, so a check that prefers an integration branch reads the wrong runs", async () => {
  const api = world([run(2, "failure", 2), run(1, "failure", 30)])
    .route("/repos/AntelopeJS/mongodb/branches/next", {})
    .route("/repos/AntelopeJS/mongodb/branches/develop", {});
  assert.deepEqual(keys(await redBranch.run(api.context())), [
    "mongodb|red-branch|main",
  ]);
  assert.ok(
    api.requests.every((path) => !/branches\/(?:next|develop)$/.test(path)),
  );
});

test("a cancelled run neither starts nor ends a red streak", async () => {
  const api = world([run(3, "cancelled", 1), run(2, "failure", 30)]);
  assert.deepEqual(keys(await redBranch.run(api.context())), [
    "mongodb|red-branch|main",
  ]);
});

test("a repository without ci.yml is skipped quietly", async () => {
  const api = new FakeApi().org([{ name: "mongodb" }]);
  assert.deepEqual(keys(await redBranch.run(api.context())), []);
});

test("the checks that judge the ci.yml runs of a branch share one listing, and a run in progress is neither red nor green, so a check that lists the completed runs apart fails", async () => {
  const api = new FakeApi()
    .npmPackage(
      "@antelopejs/tooling-configs",
      fixture("npm-tooling-configs.json"),
    )
    .renovating("mongodb")
    .org([{ name: "mongodb" }])
    .repo("mongodb", {})
    .ci(
      "mongodb",
      [
        { ...run(3, "", 0), status: "in_progress", conclusion: null },
        run(2, "failure", 30),
        run(1, "success", 50),
      ],
      [checkRun("ci / checks", "failure")],
    );
  const context = api.context();
  assert.ok(
    !keys(await conformance.run(context)).some((key) =>
      key.includes("|checks-"),
    ),
  );
  assert.deepEqual(keys(await redBranch.run(context)), [
    "mongodb|red-branch|main",
  ]);
  assert.equal(
    api.requests.filter((path) => path.includes("/workflows/ci.yml/runs"))
      .length,
    1,
  );
});
