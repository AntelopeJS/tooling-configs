import assert from "node:assert/strict";

import { FakeApi, NOW } from "./fake-api.ts";
import type { JsonObject, JsonValue } from "../json.ts";
import type { CheckResult, Finding } from "../types.ts";

const HOUR = 60 * 60 * 1000;

export function ago(hours: number): string {
  return new Date(NOW.getTime() - hours * HOUR).toISOString();
}

export function run(
  id: number,
  conclusion: string,
  hoursAgo: number,
): JsonObject {
  return {
    id,
    event: "push",
    conclusion,
    created_at: ago(hoursAgo),
    html_url: `https://github.com/AntelopeJS/x/actions/runs/${id}`,
    head_sha: `sha${id}`,
  };
}

/** A completed `merge_group` run of ci.yml whose check suite is `checkSuiteId`, its node id `CS_<checkSuiteId>`. */
export function queueRun(
  id: number,
  checkSuiteId: number,
  hoursAgo: number,
): JsonObject {
  return {
    ...run(id, "success", hoursAgo),
    event: "merge_group",
    check_suite_node_id: `CS_${checkSuiteId}`,
  };
}

/** A check run annotation as GitHub's GraphQL API lists it. */
export function annotation(
  level: string,
  title: string,
  message: string,
): JsonObject {
  return { annotationLevel: level.toUpperCase(), title, message };
}

/** The warning ci-node.yml v2 writes for a test that passed only on its merge-queue retry. */
export function flakyAnnotation(repo: string, test: string): JsonObject {
  return annotation(
    "warning",
    "Flaky test",
    `AntelopeJS/${repo}: ${test} passed only on its merge-queue retry.`,
  );
}

export function checkRun(name: string, conclusion: string): JsonValue {
  return {
    id: 1,
    name,
    conclusion,
    html_url: `https://github.com/AntelopeJS/x/runs/${name}`,
    output: { summary: "" },
  };
}

export function pull(
  number: number,
  title: string,
  login: string,
  hoursAgo: number,
  body: string | null = null,
): JsonValue {
  return {
    number,
    title,
    body,
    html_url: `https://github.com/AntelopeJS/x/pull/${number}`,
    created_at: ago(hoursAgo),
    user: { login },
  };
}

export const CALLER = [
  "name: ci",
  "on: push",
  "jobs:",
  "  ci:",
  "    permissions:",
  "      contents: read",
  "    uses: AntelopeJS/.github/.github/workflows/ci-node.yml@v2",
  "    with:",
  "      renovate-sync: false",
  "  renovate-sync:",
  "    permissions:",
  "      contents: write",
  "      actions: write",
  "    uses: AntelopeJS/.github/.github/workflows/ci-renovate-sync.yml@v2",
  "",
].join("\n");
export const LOCK = (version: string) =>
  `importers:\n  .:\n    devDependencies:\n      '@antelopejs/tooling-configs':\n        specifier: ^${version}\n        version: ${version}(oxlint@1.81.0)\n`;

export const TOOLING_PACKUMENT: JsonObject = {
  "dist-tags": { latest: "0.2.7" },
  versions: { "0.2.7": {} },
};

export function findingsOf(result: CheckResult): Finding[] {
  assert.equal(result.kind, "findings");
  return result.kind === "findings" ? result.findings : [];
}

export function findingKeys(result: CheckResult): string[] {
  return findingsOf(result).map(({ key }) => key);
}

export function findingSubjects(result: CheckResult): string[] {
  return findingsOf(result).map(({ subject }) => subject);
}

export function findingSeverities(result: CheckResult): string[] {
  return findingsOf(result).map(
    ({ subject, severity }) => `${subject}:${severity}`,
  );
}

export const ADMIN = {
  actor_type: "RepositoryRole",
  actor_id: 5,
  bypass_mode: "pull_request",
};

const CI_CHECKS = [{ context: "ci / checks", integration_id: 15368 }];
const CI_RULE = {
  type: "required_status_checks",
  parameters: { required_status_checks: CI_CHECKS },
};

export function rule(
  type: string,
  id: number,
  source: "Organization" | "Repository" = "Organization",
  parameters: JsonObject = {},
): JsonObject {
  return {
    type,
    parameters,
    ruleset_source_type: source,
    ruleset_source:
      source === "Organization" ? "AntelopeJS" : "AntelopeJS/mongodb",
    ruleset_id: id,
  };
}

export function ciRule(checks: JsonValue[] = CI_CHECKS): JsonObject {
  return rule("required_status_checks", 2, "Organization", {
    required_status_checks: checks,
  });
}

export const PROTECTED = [
  rule("deletion", 1),
  rule("non_fast_forward", 1),
  rule("required_linear_history", 1),
  rule("pull_request", 1),
  rule("merge_queue", 1),
  ciRule(),
];

export function ruleset(
  id: number,
  name: string,
  bypass: JsonValue[] = [ADMIN],
): JsonObject {
  return { id, name, bypass_actors: bypass };
}

export const ORG_SETS = [
  ruleset(1, "Default branch protection"),
  ruleset(2, "Required CI"),
];

export function repoWorld(
  rules: JsonValue[],
  sets: JsonObject[] = [],
): FakeApi {
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .route("/repos/AntelopeJS/mongodb/rules/branches/main", rules);
  for (const set of sets)
    api.route(`/repos/AntelopeJS/mongodb/rulesets/${String(set.id)}`, set);
  return api;
}

export const ORG_EXCLUDED = [
  "k8s-gitops-infra",
  "dms-mockup-testing",
  "antelopejs-cloud-analyse",
];

export function protection(overrides: JsonObject = {}): JsonObject {
  return {
    id: 12697152,
    name: "Default branch protection",
    target: "branch",
    enforcement: "active",
    conditions: {
      ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] },
      repository_name: { include: ["~ALL"], exclude: ORG_EXCLUDED },
    },
    rules: [],
    ...overrides,
  };
}

export function requiredCi(overrides: JsonObject = {}): JsonObject {
  return {
    id: 27029144,
    name: "Required CI",
    target: "branch",
    enforcement: "active",
    conditions: {
      ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] },
      repository_property: {
        include: [
          {
            name: "pack",
            source: "custom",
            property_values: ["full", "template"],
          },
        ],
        exclude: [],
      },
    },
    rules: [CI_RULE],
    ...overrides,
  };
}

export function orgWorld(sets: JsonObject[]): FakeApi {
  const api = new FakeApi().route(
    "/orgs/AntelopeJS/rulesets",
    sets.map(({ id, name }) => ({ id, name })),
  );
  for (const set of sets)
    api.route(`/orgs/AntelopeJS/rulesets/${String(set.id)}`, set);
  return api;
}
