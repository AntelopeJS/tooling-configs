import assert from "node:assert/strict";
import test from "node:test";

import { linkRot } from "./checks/artifacts.ts";
import { captureScenes, webBuild } from "./checks/pipelines.ts";
import { run } from "./helpers/builders.ts";
import { FakeApi, zip } from "./helpers/fake-api.ts";
import type { CheckResult } from "./types.ts";

const LINK_ROT = "/repos/AntelopeJS/.github/actions";

function keys(result: CheckResult): string[] {
  assert.equal(result.kind, "findings");
  return result.kind === "findings"
    ? result.findings.map(({ key }) => key)
    : [];
}

function linkRotRuns(
  runs: { id: number; event: string; report?: string }[],
): FakeApi {
  const api = new FakeApi().org([{ name: ".github" }]);
  api.route(`${LINK_ROT}/workflows/link-rot.yml/runs`, {
    workflow_runs: runs.map(({ id, event }) => ({
      ...run(id, "success", 10 - id),
      event,
    })),
  });
  for (const { id, report } of runs) {
    api.route(`${LINK_ROT}/runs/${id}/artifacts`, {
      artifacts:
        report === undefined
          ? []
          : [
              {
                id: 90 + id,
                name: "link-rot",
                created_at: "2026-10-27T00:00:00Z",
                expired: false,
                workflow_run: { id },
              },
            ],
    });
    if (report !== undefined)
      api.archive(
        `${LINK_ROT}/artifacts/${90 + id}/zip`,
        zip("link-rot.json", report),
      );
  }
  return api;
}

function deadLink(repo: string): string {
  return JSON.stringify({
    generatedAt: "2026-10-27T04:00:00Z",
    repos: {
      [repo]: {
        "README.md": [{ url: "https://dead.example", status: "404" }],
        "docs/a.md": [],
      },
    },
  });
}

test("link rot is skipped until the workflow and its artifact exist, then reports one Finding per repository and file", async () => {
  const none = new FakeApi().org([{ name: ".github" }]);
  assert.deepEqual(await linkRot.run(none.context()), {
    kind: "skipped",
    reason: "AntelopeJS/.github has no link-rot.yml yet",
  });
  assert.deepEqual(
    await linkRot.run(linkRotRuns([{ id: 5, event: "schedule" }]).context()),
    { kind: "skipped", reason: "no link-rot artifact exists yet" },
  );
  const api = linkRotRuns([
    { id: 6, event: "schedule" },
    { id: 5, event: "schedule", report: deadLink("mongodb") },
  ]);
  assert.deepEqual(keys(await linkRot.run(api.context())), [
    "mongodb|link-rot|README.md",
  ]);
});

test("link rot reads the report of a scheduled run, not the newer one of a pull request whose branch is named main", async () => {
  const api = linkRotRuns([
    { id: 6, event: "pull_request", report: deadLink("made-up") },
    { id: 5, event: "schedule", report: deadLink("mongodb") },
  ]);
  assert.deepEqual(keys(await linkRot.run(api.context())), [
    "mongodb|link-rot|README.md",
  ]);
});

function scenes(conclusion: string, notes: string[]): FakeApi {
  return new FakeApi()
    .org([{ name: "dms", tier: "N2" }])
    .route("/repos/AntelopeJS/dms/actions/workflows/docs-captures.yml/runs", {
      workflow_runs: [run(4, conclusion, 3)],
    })
    .route("/repos/AntelopeJS/dms/actions/runs/4/jobs", { jobs: [{ id: 77 }] })
    .route(
      "/repos/AntelopeJS/dms/check-runs/77/annotations",
      notes.map((message) => ({ message })),
    );
}

test("a failed docs-captures run yields one Finding per scene id named in its annotations", async () => {
  const api = scenes("failure", [
    "scene dashboard-home: selector missing",
    "Scene: billing.invoice failed",
    "scene dashboard-home: again",
  ]);
  assert.deepEqual(keys(await captureScenes.run(api.context())), [
    "dms|capture-scenes|billing.invoice",
    "dms|capture-scenes|dashboard-home",
  ]);
  assert.deepEqual(
    keys(await captureScenes.run(scenes("success", []).context())),
    [],
  );
});

test("captures are skipped while no repository has the workflow", async () => {
  const api = new FakeApi().org([{ name: "dms", tier: "N2" }]);
  assert.deepEqual(await captureScenes.run(api.context()), {
    kind: "skipped",
    reason: "no repository runs docs-captures.yml yet",
  });
});

test("captures judge the last run of the default branch, not a newer green one of a pull request whose branch has its name", async () => {
  const api = scenes("failure", ["scene dashboard-home: gone"]).route(
    "/repos/AntelopeJS/dms/actions/workflows/docs-captures.yml/runs",
    {
      workflow_runs: [
        { ...run(5, "success", 1), event: "pull_request" },
        run(4, "failure", 3),
      ],
    },
  );
  assert.deepEqual(keys(await captureScenes.run(api.context())), [
    "dms|capture-scenes|dashboard-home",
  ]);
});

function web(workflow: string, runs: ReturnType<typeof run>[]): FakeApi {
  return new FakeApi()
    .org([{ name: "antelope-web", tier: "N3" }])
    .repo("antelope-web", { ".github/workflows/build.yml": workflow })
    .route("/repos/AntelopeJS/antelope-web/actions/workflows/build.yml/runs", {
      workflow_runs: runs.map((entry) => ({ ...entry, event: "schedule" })),
    });
}

test("the antelope-web scheduled build is a Finding only after 24 hours red, and skipped when nothing is scheduled", async () => {
  const scheduled = "on:\n  schedule:\n    - cron: '0 3 * * *'\n";
  assert.deepEqual(
    keys(await webBuild.run(web(scheduled, [run(2, "failure", 30)]).context())),
    ["antelope-web|antelope-web-build|.github/workflows/build.yml"],
  );
  assert.deepEqual(
    keys(await webBuild.run(web(scheduled, [run(2, "failure", 20)]).context())),
    [],
  );
  assert.equal(
    (await webBuild.run(web("on: push\n", []).context())).kind,
    "skipped",
  );
});

test("every scheduled antelope-web workflow is judged, so a red one sorted after a green one is a Finding, which a check that stops at the first scheduled workflow misses", async () => {
  const scheduled = "on:\n  schedule:\n    - cron: '0 3 * * *'\n";
  const api = web(scheduled, [run(2, "failure", 30)])
    .repo("antelope-web", {
      ".github/workflows/audit.yml": scheduled,
      ".github/workflows/build.yml": scheduled,
    })
    .route("/repos/AntelopeJS/antelope-web/actions/workflows/audit.yml/runs", {
      workflow_runs: [{ ...run(3, "success", 1), event: "schedule" }],
    });
  assert.deepEqual(keys(await webBuild.run(api.context())), [
    "antelope-web|antelope-web-build|.github/workflows/build.yml",
  ]);
});
