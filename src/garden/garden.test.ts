import assert from "node:assert/strict";
import test from "node:test";

import { ApiError, BudgetSpent, createApi, createGraphql } from "./api.ts";
import { PartialFailure, perRepo, scanEach, type Check } from "./check.ts";
import { GardenContext, type GardenRepo } from "./context.ts";
import { FakeApi, NOW } from "./helpers/fake-api.ts";
import { failureLines, garden } from "./run.ts";
import { finding, found, skip } from "./types.ts";

function gardenRepo(name: string): GardenRepo {
  return {
    name,
    archived: false,
    language: undefined,
    defaultBranch: "main",
    pack: "full",
    tier: "N1",
  };
}

function check(id: string, ...subjects: string[]): Check {
  return {
    id,
    async run() {
      return found(
        subjects.map((subject) =>
          finding({ repo: "mongodb", check: id, subject }, "evidence", "done"),
        ),
      );
    },
  };
}

test("findings are sorted and de-duplicated by key, and the report is identical on a second run", async () => {
  const checks = [check("b", "z", "a"), check("a", "m"), check("b", "a")];
  const first = await garden(new FakeApi().org([]), {
    checks,
  });
  const second = await garden(new FakeApi().org([]), {
    checks,
  });
  assert.deepEqual(
    first.report.findings.map(({ key }) => key),
    ["mongodb|a|m", "mongodb|b|a", "mongodb|b|z"],
  );
  assert.deepEqual(second.report, first.report);
  assert.equal(first.report.generatedAt, NOW.toISOString());
});

test("a skipped source is listed without failing, a check that threw is listed, fails and is a finding of its own, and a partial failure keeps its findings, where a report that only lists the failures hides them", async () => {
  const checks: Check[] = [
    { id: "later", run: async () => skip("source not there yet") },
    {
      id: "broken",
      run: async () => {
        throw new Error("HTTP 403");
      },
    },
    {
      id: "partial",
      run: async () => {
        throw new PartialFailure(
          [finding({ repo: "r", check: "partial", subject: "s" }, "e", "d")],
          [new Error("r: HTTP 500")],
        );
      },
    },
  ];
  const outcome = await garden(new FakeApi().org([]), {
    checks,
  });
  assert.deepEqual(
    outcome.report.skipped.map(({ check: id }) => id),
    ["broken", "later", "partial"],
  );
  assert.deepEqual(
    outcome.failures.map(({ check: id }) => id),
    ["broken", "partial"],
  );
  assert.deepEqual(
    outcome.report.findings.map(({ key }) => key),
    [
      "r|partial|s",
      "tooling-configs|broken|check-failed",
      "tooling-configs|partial|check-failed",
    ],
  );
});

test("the plain output lists failures only, urgent ones marked, and nothing for a clean organization", async () => {
  const clean = await garden(new FakeApi().org([]), {
    checks: [],
  });
  assert.deepEqual(failureLines(clean), []);
  const urgent: Check = {
    id: "advisories",
    run: async () =>
      found([
        finding(
          { repo: "mongodb", check: "advisories", subject: "GHSA-1" },
          "critical in undici",
          "fixed",
          "urgent",
        ),
      ]),
  };
  const outcome = await garden(new FakeApi().org([]), {
    checks: [urgent],
  });
  assert.deepEqual(failureLines(outcome), [
    "URGENT mongodb advisories GHSA-1: critical in undici",
  ]);
});

test("a check stopped by a failure and a spent budget is a finding and one stopped by the budget alone is not, its evidence quotes three causes, and the plain output prints it once", async () => {
  const spent = new BudgetSpent("REST", 999);
  const failing = (id: string, failures: Error[]): Check => ({
    id,
    run: async () => {
      throw new PartialFailure([], failures);
    },
  });
  const outcome = await garden(new FakeApi().org([]), {
    checks: [
      failing("quota", [spent]),
      failing("mixed", [new Error("a: HTTP 500"), spent]),
      failing(
        "refused",
        ["a", "b", "c", "d", "e"].map((name) => new Error(`${name}: HTTP 403`)),
      ),
    ],
  });
  assert.deepEqual(
    outcome.report.findings.map(({ key, evidence }) => [key, evidence]),
    [
      [
        "tooling-configs|mixed|check-failed",
        "mixed could not run to its end: a: HTTP 500; REST budget spent: X-RateLimit-Remaining is 999, under 1000",
      ],
      [
        "tooling-configs|refused|check-failed",
        "refused could not run to its end: a: HTTP 403; b: HTTP 403; c: HTTP 403; and 2 more",
      ],
    ],
  );
  assert.deepEqual(failureLines(outcome), [
    "quota could not run: REST budget spent: X-RateLimit-Remaining is 999, under 1000",
    "mixed could not run: a: HTTP 500; REST budget spent: X-RateLimit-Remaining is 999, under 1000",
    "refused could not run: a: HTTP 403; b: HTTP 403; c: HTTP 403; d: HTTP 403; e: HTTP 403",
  ]);
});

async function failureOf(): Promise<ApiError> {
  const error = await createApi("token")
    .json("/orgs/AntelopeJS/rulesets")
    .catch((caught: unknown) => caught);
  assert.ok(error instanceof ApiError);
  return error;
}

test("a refused GitHub read names the scope the classic token lacks", async (context) => {
  context.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("{}", {
        status: 404,
        headers: {
          "X-Accepted-OAuth-Scopes": "admin:org",
          "X-OAuth-Scopes": "gist, read:org, repo, workflow",
        },
      }),
  );
  const error = await failureOf();
  assert.deepEqual(error.missingScopes, ["admin:org"]);
  assert.match(error.message, /lacks the admin:org scope/);
});

test("a GitHub read names no scope when the token holds an accepted one, lists none, or the answer is not a refusal", async (context) => {
  const answers: { status: number; headers: { [name: string]: string } }[] = [
    {
      status: 404,
      headers: {
        "X-Accepted-OAuth-Scopes": "admin:org, read:org",
        "X-OAuth-Scopes": "read:org",
      },
    },
    { status: 404, headers: { "X-Accepted-OAuth-Scopes": "admin:org" } },
    {
      status: 500,
      headers: {
        "X-Accepted-OAuth-Scopes": "admin:org",
        "X-OAuth-Scopes": "read:org",
      },
    },
  ];
  context.mock.method(globalThis, "fetch", async () => {
    const answer = answers.shift();
    assert.ok(answer);
    return new Response("{}", answer);
  });
  assert.deepEqual((await failureOf()).missingScopes, []);
  assert.deepEqual((await failureOf()).missingScopes, []);
  assert.deepEqual((await failureOf()).missingScopes, []);
});

test("a repository whose Dependabot alerts are disabled has none to read for a GitHub App token, whose scope list is empty, where an error that names only the missing scope fails the check", async (context) => {
  context.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { message: "Dependabot alerts are disabled for this repository." },
      {
        status: 403,
        headers: {
          "X-Accepted-OAuth-Scopes": "repo, security_events",
          "X-OAuth-Scopes": "",
        },
      },
    ),
  );
  assert.equal(
    await new GardenContext(createApi("token")).alerts(gardenRepo("adyen")),
    undefined,
  );
});

test("once a core REST answer leaves fewer than 1000 calls, the client sends no REST call and the report lists each check it skipped once, so a client that spends the quota to zero, stops on the search bucket's own count, lists the stop per repository or drops what a check found before it fails", async (context) => {
  const answers = [
    { resource: "core", remaining: "1000" },
    { resource: "search", remaining: "29" },
    { resource: "core", remaining: "999" },
  ];
  const fetched: string[] = [];
  context.mock.method(globalThis, "fetch", async (url: string) => {
    fetched.push(url);
    const answer = answers.shift();
    assert.ok(answer);
    return new Response("{}", {
      headers: {
        "X-RateLimit-Resource": answer.resource,
        "X-RateLimit-Remaining": answer.remaining,
      },
    });
  });
  const api = createApi("token");
  const reads = (id: string): Check => ({
    id,
    run: async () => {
      await api.json(`/${id}`);
      return found([]);
    },
  });
  const outcome = await garden(api, {
    checks: [
      reads("first"),
      reads("search/issues"),
      reads("second"),
      {
        id: "per-repo",
        run: async () =>
          perRepo(
            [gardenRepo("a"), gardenRepo("b"), gardenRepo("c")],
            async ({ name }) => {
              if (name === "a")
                return [
                  finding(
                    { repo: name, check: "per-repo", subject: "s" },
                    "e",
                    "d",
                  ),
                ];
              await api.json(`/repos/AntelopeJS/${name}`);
              return [];
            },
          ),
      },
      {
        id: "write",
        run: async () => {
          await api.send("PATCH", "/repos/AntelopeJS/a", {});
          return found([]);
        },
      },
    ],
  });
  assert.deepEqual(fetched, [
    "https://api.github.com/first",
    "https://api.github.com/search/issues",
    "https://api.github.com/second",
  ]);
  assert.deepEqual(failureLines(outcome), [
    "a per-repo s: e",
    "per-repo could not run: REST budget spent: X-RateLimit-Remaining is 999, under 1000",
    "write could not run: REST budget spent: X-RateLimit-Remaining is 999, under 1000",
    "plan-prunes could not run: organization listing: REST budget spent: X-RateLimit-Remaining is 999, under 1000",
  ]);
  assert.deepEqual(
    outcome.report.skipped.map(({ check: id }) => id),
    ["per-repo", "plan-prunes", "write"],
  );
  assert.deepEqual(
    outcome.report.findings.map(({ key }) => key),
    ["a|per-repo|s"],
  );
});

test("once a GraphQL answer leaves fewer than 1000 points, no query is sent and the report lists the check once, so a client without a GraphQL floor spends the quota down per repository", async (context) => {
  const fetched: string[] = [];
  context.mock.method(globalThis, "fetch", async (url: string) => {
    fetched.push(url);
    return new Response('{"data":{}}', {
      headers: {
        "X-RateLimit-Resource": "graphql",
        "X-RateLimit-Remaining": "999",
      },
    });
  });
  const query = createGraphql("token");
  const outcome = await garden(
    { ...createApi("token"), graphql: query },
    {
      checks: [
        {
          id: "per-repo",
          run: async () => {
            await query("{ viewer { login } }", {});
            return perRepo(
              [gardenRepo("a"), gardenRepo("b"), gardenRepo("c")],
              async () => {
                await query("{ viewer { login } }", {});
                return [];
              },
            );
          },
        },
      ],
    },
  );
  assert.equal(fetched.filter((url) => url.endsWith("/graphql")).length, 1);
  assert.deepEqual(
    failureLines(outcome).filter((line) => line.startsWith("per-repo")),
    [
      "per-repo could not run: GraphQL budget spent: X-RateLimit-Remaining is 999, under 1000",
    ],
  );
});

test("a thrown network error is retried like a 502, so a single 'fetch failed' does not fail the read", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  context.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) throw new TypeError("fetch failed");
    return new Response("{}");
  });
  const read = createApi("token").json("/x");
  for (let tick = 0; tick < 5; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
    context.mock.timers.tick(1000);
  }
  assert.deepEqual(await read, {});
  assert.equal(calls, 2);
});

test("a network error that persists through every attempt is thrown", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  context.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw new TypeError("fetch failed");
  });
  const read = createApi("token").json("/x");
  const settled = assert.rejects(read, /fetch failed/);
  for (let tick = 0; tick < 8; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
    context.mock.timers.tick(4000);
  }
  await settled;
  assert.equal(calls, 4);
});

test("scanEach lists one spent budget once although each repository saw a different remaining count", async () => {
  const remaining = new Map([
    ["a", 900],
    ["b", 800],
  ]);
  const { failures } = await scanEach(
    [gardenRepo("a"), gardenRepo("b")],
    async (r) => {
      throw new BudgetSpent("GraphQL", remaining.get(r.name) ?? 0);
    },
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /^GraphQL budget spent/u);
});

test("a commit's check runs are read past the first 100, where one page of check runs misses the rest", async (context) => {
  const next =
    "https://api.github.com/repos/AntelopeJS/mongodb/commits/abc/check-runs?per_page=100&page=2";
  const runs = (first: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: first + index,
      name: `job ${first + index}`,
      conclusion: "success",
      output: {},
    }));
  context.mock.method(globalThis, "fetch", async (url: string) =>
    url === next
      ? Response.json({ check_runs: runs(100, 1) })
      : Response.json(
          { check_runs: runs(0, 100) },
          { headers: { link: `<${next}>; rel="next"` } },
        ),
  );
  const read = await new GardenContext(createApi("token")).checkNames(
    gardenRepo("mongodb"),
    "abc",
  );
  assert.equal(read.length, 101);
});

test("a tarball HEAD answered 429 or 503 throws, and one without a size is undefined, where reading any refusal as no size calls the package clean", async (context) => {
  const answers = [429, 503, 200];
  context.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: answers.shift() }),
  );
  const api = createApi("token");
  const url = "https://registry.npmjs.org/x/-/x-1.0.0.tgz";
  await assert.rejects(api.contentLength(url), { status: 429 });
  await assert.rejects(api.contentLength(url), { status: 503 });
  assert.equal(await api.contentLength(url), undefined);
});

test("the organization token lists app installations on every page and nothing else, where sending it with every call or only with the first page leaks it or loses the rest", async (context) => {
  const installations = "https://api.github.com/orgs/AntelopeJS/installations";
  const sent: [string, string | null][] = [];
  context.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      sent.push([url, new Headers(init.headers).get("authorization")]);
      const first = url === `${installations}?per_page=100`;
      return new Response('{"installations":[1]}', {
        headers: first
          ? { Link: `<${installations}?per_page=100&page=2>; rel="next"` }
          : {},
      });
    },
  );
  const api = createApi("token", "org-token");
  assert.deepEqual(
    await api.pages("/orgs/AntelopeJS/installations", "installations"),
    [1, 1],
  );
  await api.pages("/orgs/AntelopeJS/rulesets");
  await createApi("token").pages("/orgs/AntelopeJS/installations");
  assert.deepEqual(sent, [
    [`${installations}?per_page=100`, "Bearer org-token"],
    [`${installations}?per_page=100&page=2`, "Bearer org-token"],
    [
      "https://api.github.com/orgs/AntelopeJS/rulesets?per_page=100",
      "Bearer token",
    ],
    [`${installations}?per_page=100`, "Bearer token"],
    [`${installations}?per_page=100&page=2`, "Bearer token"],
  ]);
});
