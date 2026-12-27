import assert from "node:assert/strict";
import test from "node:test";

import { conformance } from "./checks/conformance.ts";
import { CALLER, LOCK, checkRun, pull, run } from "./helpers/builders.ts";
import { FakeApi, fixture } from "./helpers/fake-api.ts";
import type { JsonValue } from "./json.ts";

const FILES = {
  ".github/workflows/ci.yml": CALLER,
  "renovate.json5": "{ extends: ['config:recommended'] }",
  "package.json": JSON.stringify({
    devDependencies: { "@antelopejs/tooling-configs": "^0.2.7" },
  }),
};

async function subjects(
  name: string,
  {
    locked = "0.2.7",
    pulls = [],
  }: { locked?: string; pulls?: JsonValue[] } = {},
): Promise<string[]> {
  const api = new FakeApi();
  api.npmPackage(
    "@antelopejs/tooling-configs",
    fixture("npm-tooling-configs.json"),
  );
  api.renovating(name);
  api
    .org([{ name }])
    .repo(name, { ...FILES, "pnpm-lock.yaml": LOCK(locked) })
    .ci(name, [run(1, "success", 2)], [checkRun("ci / checks", "success")])
    .route(`/repos/AntelopeJS/${name}/pulls`, pulls);
  const result = await conformance.run(api.context());
  assert.equal(result.kind, "findings");
  return result.kind === "findings"
    ? result.findings.map(({ subject }) => subject)
    : [];
}

test("the preset's own repository passes with an unextended renovate.json5, and any other repository with one is reported", async () => {
  assert.deepEqual(await subjects(".github"), []);
  assert.deepEqual(await subjects("mongodb"), ["renovate-config"]);
});

test("a fresh grouped Renovate PR whose body names @antelopejs/tooling-configs excuses a stale pack, where a check reading only the title does not", async () => {
  const grouped = (body: string | null) => ({
    locked: "0.2.5",
    pulls: [
      pull(
        7,
        "chore(deps): update antelopejs packages",
        "renovate[bot]",
        24,
        body,
      ),
    ],
  });
  const table =
    "| [@antelopejs/tooling-configs](https://npm.im/x) | `0.2.5` -> `0.2.7` |";
  assert.ok(
    !(await subjects("mongodb", grouped(table))).includes("tooling-configs"),
  );
  assert.ok(
    (await subjects("mongodb", grouped(null))).includes("tooling-configs"),
  );
});

test("each repository is searched for Renovate activity on its own, so one past the 1,000 results of an org-wide search counts, which one org-wide search would miss", async () => {
  const api = new FakeApi()
    .org([{ name: "mongodb" }, { name: "redis" }])
    .renovating("redis")
    .route("/search/issues", {
      items: [
        { repository_url: "https://api.github.com/repos/AntelopeJS/mongodb" },
      ],
    });
  assert.deepEqual([...(await api.context().renovateRepos())], ["redis"]);
  assert.equal(
    api.queries.filter(({ operation }) => operation === "GardenRenovate")
      .length,
    1,
  );
});
