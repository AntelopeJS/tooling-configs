import assert from "node:assert/strict";
import test from "node:test";

import { conformance } from "./checks/conformance.ts";
import { LOCK, checkRun, run } from "./helpers/builders.ts";
import { FakeApi, fixture } from "./helpers/fake-api.ts";

const LOCAL_CALLER =
  "name: ci\non: pull_request\njobs:\n  checks:\n    uses: ./.github/workflows/ci-node.yml\n";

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
    .repo(name, {
      ".github/workflows/ci.yml": LOCAL_CALLER,
      "renovate.json":
        '{ "extends": ["github>AntelopeJS/.github:renovate.json5"] }',
      "package.json": JSON.stringify({
        devDependencies: { "@antelopejs/tooling-configs": "^0.2.7" },
      }),
      "pnpm-lock.yaml": LOCK("0.2.7"),
    })
    .ci(name, [run(1, "success", 2)], [checkRun("ci / checks", "success")])
    .route(`/repos/AntelopeJS/${name}/pulls`, []);
  const result = await conformance.run(api.context());
  assert.equal(result.kind, "findings");
  return result.kind === "findings"
    ? result.findings.map(({ subject }) => subject)
    : [];
}

test(".github, which calls its own local ci-node.yml, has no ci-caller finding and any other repository doing so has one", async () => {
  assert.deepEqual(await subjects(".github"), []);
  assert.ok((await subjects("mongodb")).includes("ci-caller"));
});
