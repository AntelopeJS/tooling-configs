import assert from "node:assert/strict";
import test from "node:test";

import { aiApps } from "./checks/apps.ts";
import { findingKeys } from "./helpers/builders.ts";
import { FakeApi } from "./helpers/fake-api.ts";

function installed(...apps: [string, string][]) {
  return {
    installations: apps.map(([app_slug, repository_selection]) => ({
      app_slug,
      repository_selection,
    })),
  };
}

test("the recorded baseline on both organizations raises nothing", async () => {
  const api = new FakeApi()
    .route(
      "/orgs/AntelopeJS/installations",
      installed(
        ["claude", "all"],
        ["chatgpt-codex-connector", "all"],
        ["pkg-pr-new", "all"],
        ["antelopejs-release", "all"],
        ["renovate", "all"],
        ["gitguardian", "all"],
        ["blacksmith-sh", "all"],
        ["amp-for-github", "all"],
      ),
    )
    .route(
      "/orgs/Altab-S-R-L/installations",
      installed(
        ["chatgpt-codex-connector", "all"],
        ["devarings-os", "selected"],
        ["claude", "all"],
        ["antelopejs-cloud", "selected"],
        ["gitguardian", "all"],
        ["blacksmith-sh", "all"],
        ["amp-for-github", "all"],
      ),
    );
  assert.deepEqual(findingKeys(await aiApps.run(api.context())), []);
});

test("an app on all repositories outside the baseline and Cursor's app on either organization are findings", async () => {
  const api = new FakeApi()
    .route(
      "/orgs/AntelopeJS/installations",
      installed(
        ["claude", "all"],
        ["stray-app", "all"],
        ["render", "selected"],
        ["cursor", "selected"],
      ),
    )
    .route(
      "/orgs/Altab-S-R-L/installations",
      installed(["cursor-agent", "all"]),
    );
  assert.deepEqual(findingKeys(await aiApps.run(api.context())), [
    "AntelopeJS|ai-apps|app:stray-app",
    "AntelopeJS|ai-apps|cursor:cursor",
    "Altab-S-R-L|ai-apps|cursor:cursor-agent",
    "Altab-S-R-L|ai-apps|app:cursor-agent",
  ]);
});

test("a token the API refuses to list stops the check instead of reporting a clean organization", async () => {
  await assert.rejects(aiApps.run(new FakeApi().context()), /HTTP 404/);
});
