import assert from "node:assert/strict";
import test from "node:test";

import {
  branchGovernance,
  governanceDrift,
  orgChecksRuleset,
  repoAdmins,
} from "./checks/governance.ts";
import { ApiError } from "./api.ts";
import {
  ADMIN,
  ORG_EXCLUDED,
  ORG_SETS,
  PROTECTED,
  findingSeverities,
  findingsOf,
  orgWorld,
  protection,
  repoWorld,
  requiredCi,
  rule,
  ruleset,
} from "./helpers/builders.ts";
import { FakeApi } from "./helpers/fake-api.ts";
import type { JsonObject } from "./json.ts";
import { garden } from "./run.ts";

const MAINTAIN = {
  actor_type: "RepositoryRole",
  actor_id: 2,
  bypass_mode: "always",
};

test("a repository with no rules on its default branch lacks the four rules urgently and the check normally", async () => {
  const api = repoWorld([]);
  assert.deepEqual(
    findingSeverities(await branchGovernance.run(api.context())),
    [
      "main:rule:deletion:urgent",
      "main:rule:non_fast_forward:urgent",
      "main:rule:required_linear_history:urgent",
      "main:rule:pull_request:urgent",
      "main:checks:normal",
      "main:rule:merge_queue:normal",
    ],
  );
});

test("a Maintain role that bypasses always on a repository ruleset is urgent bypass drift naming the ruleset and the actor", async () => {
  const api = repoWorld(
    [...PROTECTED, rule("deletion", 3, "Repository")],
    [...ORG_SETS, ruleset(3, "Main", [ADMIN, MAINTAIN])],
  );
  const result = await branchGovernance.run(api.context());
  assert.deepEqual(findingSeverities(result), ["main:bypass:urgent"]);
  const [{ evidence, doneMeans }] = findingsOf(result);
  const who =
    "admin repository role (pull_request mode) and the antelopejs-release GitHub App (always mode)";
  assert.match(
    evidence,
    /Main \(repository ruleset 3\).*RepositoryRole 2 \(always\)/,
  );
  assert.ok(evidence.includes(`only the ${who} may`));
  assert.ok(doneMeans.startsWith(`Only the ${who} can bypass`));
});

test("only the pull_request administrator and the always antelopejs-release app bypass, any other actor or mode is drift", async () => {
  const run = async (actor: JsonObject) =>
    findingSeverities(
      await branchGovernance.run(
        repoWorld(PROTECTED, [
          ruleset(1, "Default branch protection", [actor]),
          ruleset(2, "Required CI"),
        ]).context(),
      ),
    );
  const app = { actor_type: "Integration", bypass_mode: "always" };
  for (const actor of [ADMIN, { ...app, actor_id: 5854792 }])
    assert.deepEqual(await run(actor), []);
  for (const actor of [
    { ...ADMIN, bypass_mode: "always" },
    { actor_type: "OrganizationAdmin", actor_id: 1, bypass_mode: "always" },
    { ...app, actor_id: 1 },
  ])
    assert.deepEqual(await run(actor), ["main:bypass:urgent"]);
});

test("a ruleset read without its bypass list fails the repository instead of passing it", async () => {
  const api = repoWorld(PROTECTED, [
    { id: 1, name: "Default branch protection" },
    ruleset(2, "Required CI"),
  ]);
  await assert.rejects(
    branchGovernance.run(api.context()),
    /mongodb: Default branch protection \(organization ruleset 1\) returned no bypass list/,
  );
});

test("an organization ruleset is read once through a repository it covers, never through the admin:org endpoint", async () => {
  const api = new FakeApi().org([{ name: "mongodb" }, { name: "redis" }]);
  for (const name of ["mongodb", "redis"]) {
    api.route(`/repos/AntelopeJS/${name}/rules/branches/main`, PROTECTED);
    for (const set of ORG_SETS)
      api.route(`/repos/AntelopeJS/${name}/rulesets/${String(set.id)}`, set);
  }
  assert.deepEqual(
    findingSeverities(await branchGovernance.run(api.context())),
    [],
  );
  assert.equal(
    api.requests.filter((path) => path.endsWith("/rulesets/1")).length,
    1,
  );
});

test("a repository outside the Required CI packs still needs the four rules, not the check", async () => {
  const api = new FakeApi()
    .org([{ name: "interfaces", pack: "none" }])
    .route("/repos/AntelopeJS/interfaces/rules/branches/main", []);
  assert.deepEqual(
    findingSeverities(await branchGovernance.run(api.context())),
    [
      "main:rule:deletion:urgent",
      "main:rule:non_fast_forward:urgent",
      "main:rule:required_linear_history:urgent",
      "main:rule:pull_request:urgent",
      "main:rule:merge_queue:normal",
    ],
  );
});

test("a default branch with every rule but the merge queue is a normal finding, except in cloud, whose queue is on develop", async () => {
  const rules = PROTECTED.filter((entry) => entry.type !== "merge_queue");
  assert.deepEqual(
    findingSeverities(
      await branchGovernance.run(repoWorld(rules, ORG_SETS).context()),
    ),
    ["main:rule:merge_queue:normal"],
  );
  const cloud = new FakeApi()
    .org([{ name: "cloud" }])
    .route("/repos/AntelopeJS/cloud/rules/branches/main", rules)
    .route(
      "/repos/AntelopeJS/cloud/rulesets/1",
      ruleset(1, "Default branch protection"),
    )
    .route("/repos/AntelopeJS/cloud/rulesets/2", ruleset(2, "Required CI"));
  assert.deepEqual(
    findingSeverities(await branchGovernance.run(cloud.context())),
    [],
  );
});

test("k8s-gitops-infra under its own ruleset needs every rule but linear history", async () => {
  const own = ["deletion", "non_fast_forward", "pull_request"].map((type) =>
    rule(type, 9, "Repository"),
  );
  const api = new FakeApi()
    .org([{ name: "k8s-gitops-infra", pack: "none" }])
    .route("/repos/AntelopeJS/k8s-gitops-infra/rules/branches/main", own)
    .route(
      "/repos/AntelopeJS/k8s-gitops-infra/rulesets/9",
      ruleset(9, "main-protection"),
    );
  assert.deepEqual(
    findingSeverities(await branchGovernance.run(api.context())),
    [],
  );
  api.route("/repos/AntelopeJS/k8s-gitops-infra/rules/branches/main", []);
  assert.deepEqual(
    findingSeverities(await branchGovernance.run(api.context())),
    [
      "main:rule:deletion:urgent",
      "main:rule:non_fast_forward:urgent",
      "main:rule:pull_request:urgent",
    ],
  );
});

test("an organization owner outside the allowed three is drift, the three themselves are not", async () => {
  const clean = new FakeApi().route("/orgs/AntelopeJS/members", [
    { login: "Upd4ting" },
    { login: "mwesto" },
    { login: "dada-sudo" },
  ]);
  assert.deepEqual(
    findingSeverities(await governanceDrift.run(clean.context())),
    [],
  );
  const extra = new FakeApi().route("/orgs/AntelopeJS/members", [
    { login: "Upd4ting" },
    { login: "Glastis" },
  ]);
  assert.deepEqual(
    findingSeverities(await governanceDrift.run(extra.context())),
    ["org-admin:Glastis:normal"],
  );
});

const REPO_ADMINS = [
  "Upd4ting",
  "mwesto",
  "dada-sudo",
  "Thomasims",
  "alessaloisio",
];

function collaborators(
  api: FakeApi,
  repo: string,
  roles: { [login: string]: string },
): FakeApi {
  return api.route(
    `/repos/AntelopeJS/${repo}/collaborators?affiliation=all`,
    Object.entries(roles).map(([login, role]) => ({
      login,
      role_name: role,
      permissions: { admin: role === "admin", maintain: role === "maintain" },
    })),
  );
}

function admins(...logins: string[]): { [login: string]: string } {
  return Object.fromEntries(logins.map((login) => [login, "admin"]));
}

test("no repository administrator outside the allowed five is no finding", async () => {
  const api = new FakeApi().org([{ name: "mongodb" }, { name: "web" }]);
  collaborators(api, "mongodb", {
    ...admins(...REPO_ADMINS),
    Glastis: "write",
  });
  collaborators(api, "web", { ...admins("Upd4ting"), Glastis: "read" });
  assert.deepEqual(findingSeverities(await repoAdmins.run(api.context())), []);
});

test("an extra administrator is one finding on the organization listing both repositories, not one per repository", async () => {
  const api = new FakeApi().org([
    { name: "mongodb" },
    { name: "web" },
    { name: "docs" },
  ]);
  collaborators(api, "mongodb", admins("Upd4ting", "Glastis"));
  collaborators(api, "web", admins("Glastis", "mwesto"));
  collaborators(api, "docs", admins("Upd4ting"));
  const result = await repoAdmins.run(api.context());
  assert.deepEqual(findingSeverities(result), ["repo-admin:Glastis:normal"]);
  const [only] = findingsOf(result);
  assert.equal(only.repo, "AntelopeJS");
  assert.equal(only.key, "AntelopeJS|repo-admins|repo-admin:Glastis");
  assert.match(only.evidence, /holds admin on 2 repositories: mongodb, web\./);
});

test("the maintain role is not an administrator, and an archived repository is not read", async () => {
  const api = new FakeApi().org([
    { name: "mongodb" },
    { name: "old", archived: true },
  ]);
  collaborators(api, "mongodb", {
    ...admins("Upd4ting"),
    altabmachine: "maintain",
  });
  collaborators(api, "old", admins("Glastis"));
  assert.deepEqual(findingSeverities(await repoAdmins.run(api.context())), []);
});

test("a collaborator listed without a role fails the repository instead of passing it", async () => {
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .route("/repos/AntelopeJS/mongodb/collaborators?affiliation=all", [
      { login: "Glastis", permissions: { admin: true } },
    ]);
  const outcome = await garden(api, { checks: [repoAdmins] });
  assert.equal(outcome.failures.length, 1);
  assert.match(outcome.failures[0].reason, /^mongodb: .*role_name/);
});

test("a repository whose collaborators cannot be read fails the check and keeps the findings of the others", async () => {
  const api = new FakeApi().org([{ name: "mongodb" }, { name: "web" }]);
  collaborators(api, "mongodb", admins("Glastis"));
  api.route(
    "/repos/AntelopeJS/web/collaborators?affiliation=all",
    new ApiError(403, "GET collaborators: HTTP 403"),
  );
  const outcome = await garden(api, { checks: [repoAdmins] });
  assert.deepEqual(
    outcome.report.findings.map(({ subject }) => subject),
    ["repo-admin:Glastis", "check-failed"],
  );
  assert.deepEqual(outcome.failures, [
    { check: "repo-admins", reason: "web: GET collaborators: HTTP 403" },
  ]);
});

test("a missing organization ruleset is urgent", async () => {
  const api = orgWorld([requiredCi()]);
  assert.deepEqual(
    findingSeverities(await orgChecksRuleset.run(api.context())),
    ["ruleset:Default branch protection:urgent"],
  );
});

test("an inactive organization ruleset is urgent", async () => {
  const api = orgWorld([protection({ enforcement: "evaluate" }), requiredCi()]);
  const result = await orgChecksRuleset.run(api.context());
  assert.deepEqual(findingSeverities(result), [
    "ruleset:Default branch protection:urgent",
  ]);
  assert.match(findingsOf(result)[0].evidence, /enforcement active/);
});

test("Default branch protection that no longer covers every repository is urgent", async () => {
  const narrowed = protection({
    conditions: {
      ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] },
      repository_name: { include: ["mongodb"], exclude: [] },
    },
  });
  assert.deepEqual(
    findingSeverities(
      await orgChecksRuleset.run(orgWorld([narrowed, requiredCi()]).context()),
    ),
    ["ruleset:Default branch protection:urgent"],
  );
});

test("Default branch protection that excludes another repository or a ref is urgent", async () => {
  const on = (exclude: string[], refs: string[] = []) => ({
    ref_name: { include: ["~DEFAULT_BRANCH"], exclude: refs },
    repository_name: { include: ["~ALL"], exclude },
  });
  for (const conditions of [
    on([...ORG_EXCLUDED, "dms-api"]),
    on(["k8s-gitops-infra", "dms-mockup-testing"]),
    on(ORG_EXCLUDED, ["refs/heads/main"]),
  ])
    assert.deepEqual(
      findingSeverities(
        await orgChecksRuleset.run(
          orgWorld([protection({ conditions }), requiredCi()]).context(),
        ),
      ),
      ["ruleset:Default branch protection:urgent"],
    );
});

test("a ruleset on every branch covers the default branch", async () => {
  const everyBranch = protection({
    conditions: {
      ref_name: { include: ["~ALL"], exclude: [] },
      repository_name: { include: ["~ALL"], exclude: ORG_EXCLUDED },
    },
  });
  assert.deepEqual(
    findingSeverities(
      await orgChecksRuleset.run(
        orgWorld([everyBranch, requiredCi()]).context(),
      ),
    ),
    [],
  );
});

test("two organization rulesets with the same name are urgent", async () => {
  const api = orgWorld([protection(), protection({ id: 1 }), requiredCi()]);
  assert.deepEqual(
    findingSeverities(await orgChecksRuleset.run(api.context())),
    ["ruleset:Default branch protection:urgent"],
  );
});

test("Required CI that lost its ci / checks requirement is urgent and names both accepted checks", async () => {
  const api = orgWorld([protection(), requiredCi({ rules: [] })]);
  const result = await orgChecksRuleset.run(api.context());
  assert.deepEqual(findingSeverities(result), ["ruleset:Required CI:urgent"]);
  assert.match(findingsOf(result)[0].evidence, /verdict \/ verdict/);
});

test("Required CI that no longer targets the template pack is urgent", async () => {
  const fullOnly = requiredCi({
    conditions: {
      ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] },
      repository_property: {
        include: [
          { name: "pack", source: "custom", property_values: ["full"] },
        ],
        exclude: [],
      },
    },
  });
  assert.deepEqual(
    findingSeverities(
      await orgChecksRuleset.run(orgWorld([protection(), fullOnly]).context()),
    ),
    ["ruleset:Required CI:urgent"],
  );
});

test("organization rulesets the token lacks the scope to list skip the check and name the scope", async () => {
  const api = new FakeApi()
    .org([])
    .route(
      "/orgs/AntelopeJS/rulesets",
      new ApiError(404, "GET /orgs/AntelopeJS/rulesets: HTTP 404", [
        "admin:org",
      ]),
    );
  const outcome = await garden(api, { checks: [orgChecksRuleset] });
  assert.deepEqual(outcome.failures, []);
  assert.deepEqual(
    outcome.report.skipped.map(({ check }) => check),
    ["org-checks-ruleset"],
  );
  assert.match(outcome.report.skipped[0].reason, /needs the admin:org scope/);
});

test("organization rulesets that fail to list for another reason fail the check", async () => {
  const api = new FakeApi()
    .org([])
    .route(
      "/orgs/AntelopeJS/rulesets",
      new ApiError(500, "GET /orgs/AntelopeJS/rulesets: HTTP 500"),
    );
  const outcome = await garden(api, { checks: [orgChecksRuleset] });
  assert.deepEqual(outcome.failures, [
    {
      check: "org-checks-ruleset",
      reason: "GET /orgs/AntelopeJS/rulesets: HTTP 500",
    },
  ]);
});
