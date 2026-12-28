import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { stubRegistry } from "./helpers/registry.ts";
import { binAsync, commit, put, testRepo } from "./helpers/test-repo.ts";

const AUTOMATION = "@antelopejs/interface-dms-automation";

/** The registry checks of a repository whose package takes AUTOMATION from a catalog entry of `range`, against a registry whose newest release of it is `latest`. */
async function checks(t: TestContext, range: string, latest: string) {
  const root = testRepo(t);
  put(root, "package.json", JSON.stringify({ packageManager: "pnpm@10.33.0" }));
  put(
    root,
    "pnpm-workspace.yaml",
    `packages:\n  - packages/*\ncatalog:\n  "${AUTOMATION}": ${range}\nminimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@antelopejs/*"\n`,
  );
  put(
    root,
    "packages/m/package.json",
    JSON.stringify({ dependencies: { [AUTOMATION]: "catalog:" } }),
  );
  commit(root);
  const url = await stubRegistry(t, { [AUTOMATION]: latest });
  return binAsync(root, "checks", ["--registry"], {
    npm_config_registry: url,
    NPM_CONFIG_REGISTRY: url,
  });
}

test("a catalog entry behind the newest published release fails checks with its fix, where a step that reads the text catalog: as the range passes it", async (t) => {
  const result = await checks(t, "~0.4.0", "0.6.0");
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stdout,
    /packages\/m\/package\.json: dependencies\["@antelopejs\/interface-dms-automation"\] is "catalog:", whose catalog entry is "~0\.4\.0", which stops below 0\.6\.0, .*; use "~0\.6\.0"\n/u,
  );
});

test("a catalog entry on a preview whose release is out fails checks with its fix, where a step that reads the text catalog: finds no preview", async (t) => {
  const result = await checks(t, "0.6.0-next.1.gabc1234", "0.6.0");
  assert.equal(result.status, 1, result.stdout);
  assert.match(
    result.stdout,
    /is the preview "catalog:", whose catalog entry is "0\.6\.0-next\.1\.gabc1234", but 0\.6\.0 is released; use "~0\.6\.0"\n/u,
  );
});

test("a catalog entry that admits the newest release passes checks, where a step that reports every catalog: spec fails it", async (t) => {
  const result = await checks(t, "~0.6.0", "0.6.0");
  assert.equal(result.status, 0, result.stdout);
});
