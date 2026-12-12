import assert from "node:assert/strict";
import test from "node:test";

import { conformance } from "./checks/conformance.ts";
import { CALLER, LOCK, checkRun, run } from "./helpers/builders.ts";
import { FakeApi, fixture } from "./helpers/fake-api.ts";

const FILES = {
  ".github/workflows/ci.yml": CALLER,
  "renovate.json5": "{ extends: ['config:recommended'] }",
  "package.json": JSON.stringify({
    devDependencies: { "@antelopejs/tooling-configs": "^0.2.7" },
  }),
  "pnpm-lock.yaml": LOCK("0.2.7"),
};

async function subjects(name: string): Promise<string[]> {
  const api = new FakeApi();
  api.npmPackage(
    "@antelopejs/tooling-configs",
    fixture("npm-tooling-configs.json"),
  );
  api.route("/search/issues", {
    items: [
      { repository_url: `https://api.github.com/repos/AntelopeJS/${name}` },
    ],
  });
  api
    .org([{ name }])
    .repo(name, FILES)
    .ci(name, [run(1, "success", 2)], [checkRun("ci / checks", "success")])
    .route(`/repos/AntelopeJS/${name}/pulls`, []);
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
