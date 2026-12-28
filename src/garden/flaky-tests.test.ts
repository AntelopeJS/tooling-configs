import assert from "node:assert/strict";
import test from "node:test";

import { flakyTests, flakyTestsSince } from "./checks/flaky-tests.ts";
import {
  annotation,
  flakyAnnotation,
  queueRun,
  run,
} from "./helpers/builders.ts";
import { FakeApi } from "./helpers/fake-api.ts";
import { strings } from "./json.ts";
import type { CheckResult, Finding } from "./types.ts";

const RUNS = "/repos/AntelopeJS/mongodb/actions/workflows/ci.yml/runs";

function findings(result: CheckResult): Finding[] {
  assert.equal(result.kind, "findings");
  return result.kind === "findings" ? result.findings : [];
}

function runUrl(id: number): string {
  return `https://github.com/AntelopeJS/x/actions/runs/${id}`;
}

test("a test flaky in several merge-queue runs, twice in one check run and on two check runs of one run, is one finding per repository and test counting each run once, so a check that files one finding per annotation, check run or run fails", async () => {
  const api = new FakeApi()
    .org([{ name: "antelopejs" }, { name: "mongodb" }])
    .mergeQueue(
      "mongodb",
      [queueRun(1, 11, 5), queueRun(2, 12, 30), queueRun(3, 13, 60)],
      {
        11: [
          {
            id: 101,
            annotations: [
              flakyAnnotation("mongodb", "src/a.test.ts > retries"),
              flakyAnnotation("mongodb", "src/a.test.ts > retries"),
            ],
          },
          {
            id: 102,
            annotations: [
              flakyAnnotation("mongodb", "src/a.test.ts > retries"),
              flakyAnnotation("mongodb", "pnpm run test"),
            ],
          },
        ],
        12: [
          {
            id: 103,
            annotations: [
              flakyAnnotation("mongodb", "src/a.test.ts > retries"),
            ],
          },
        ],
        13: [{ id: 104, annotations: [] }],
      },
    )
    .mergeQueue("antelopejs", [queueRun(4, 14, 8)], {
      14: [
        {
          id: 105,
          annotations: [flakyAnnotation("antelopejs", "src/b.test.ts")],
        },
      ],
    });
  const result = findings(await flakyTests.run(api.context()));
  assert.deepEqual(
    result.map(({ key }) => key),
    [
      "antelopejs|flaky-tests|src/b.test.ts",
      "mongodb|flaky-tests|pnpm run test",
      "mongodb|flaky-tests|src/a.test.ts > retries",
    ],
  );
  assert.ok(result.every(({ severity }) => severity === "normal"));
  const [, , retries] = result;
  assert.equal(
    retries.evidence,
    `src/a.test.ts > retries passed only on its merge-queue retry in 2 ci.yml run(s) over the last 14 days, the newest: ${runUrl(1)}, ${runUrl(2)}`,
  );
  assert.equal(
    retries.doneMeans,
    "The test passes without a retry in the merge queue for 14 days.",
  );
  assert.match(result[1].evidence, /in 1 ci\.yml run\(s\)/);
});

test("a message without both the repository prefix and the retry suffix around a test keeps its whole text, so a check that strips each part on its own, strips to an empty test or drops the annotation fails", async () => {
  const messages = [
    "the suite retried itself",
    "AntelopeJS/mongodb: src/a.test.ts",
    "src/b.test.ts passed only on its merge-queue retry.",
    "AntelopeJS/mongodb:  passed only on its merge-queue retry.",
  ];
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [queueRun(1, 11, 5)], {
      11: [
        {
          id: 101,
          annotations: messages.map((message) =>
            annotation("warning", "Flaky test", message),
          ),
        },
      ],
    });
  assert.deepEqual(
    findings(await flakyTests.run(api.context())).map(({ subject }) => subject),
    [...messages].sort(),
  );
});

test("only a warning titled exactly Flaky test is a finding, so a check that matches any warning, any title or any level fails", async () => {
  const message =
    "AntelopeJS/mongodb: src/a.test.ts passed only on its merge-queue retry.";
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [queueRun(1, 11, 5)], {
      11: [
        {
          id: 101,
          annotations: [
            annotation("warning", "Slow test", message),
            annotation("failure", "Flaky test", message),
            annotation("notice", "Flaky test", message),
            annotation("warning", "flaky test", message),
            annotation("warning", "Flaky test: extra", message),
          ],
        },
      ],
    });
  assert.deepEqual(findings(await flakyTests.run(api.context())), []);
});

test("check runs and annotations of 12 merge-queue runs cost the one REST listing and two GraphQL queries of at most 10 check suites, so a check that reads a check suite over REST or sends a query per suite fails", async () => {
  const runs = Array.from({ length: 12 }, (_, index) =>
    queueRun(index + 1, 100 + index, 5),
  );
  const suites = Object.fromEntries(
    runs.map((_, index) => [
      100 + index,
      [
        { id: 1000 + index, annotations: [] },
        {
          id: 2000 + index,
          annotations: [flakyAnnotation("mongodb", `src/${index}.test.ts`)],
        },
      ],
    ]),
  );
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", runs, suites);
  assert.equal(findings(await flakyTests.run(api.context())).length, 12);
  assert.deepEqual(
    api.requests.filter((path) => path.startsWith("/repos/")),
    [`${RUNS}?event=merge_group&status=completed&created=%3E%3D2026-10-14`],
  );
  assert.deepEqual(
    api.queries.map(({ variables }) => strings(variables, "ids").length),
    [10, 2],
  );
});

test("a check suite with more than 50 check runs is read page by page, so a check that reads only its first 50 check runs fails", async () => {
  const checks = Array.from({ length: 51 }, (_, index) => ({
    id: 100 + index,
    annotations:
      index === 50 ? [flakyAnnotation("mongodb", "src/a.test.ts")] : [],
  }));
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [queueRun(1, 11, 5)], { 11: checks });
  assert.deepEqual(
    findings(await flakyTests.run(api.context())).map(({ subject }) => subject),
    ["src/a.test.ts"],
  );
});

test("the skipped check runs of a suite are not read and every other conclusion is, so a check that pages through skipped check runs or drops a flaky test of a failed or cancelled job fails", async () => {
  const skipped = Array.from({ length: 50 }, (_, index) => ({
    id: 100 + index,
    conclusion: "SKIPPED",
    annotations: [],
  }));
  const ran = ["SUCCESS", "FAILURE", "CANCELLED", "TIMED_OUT"].map(
    (conclusion, index) => ({
      id: 200 + index,
      conclusion,
      annotations: [flakyAnnotation("mongodb", `src/${conclusion}.test.ts`)],
    }),
  );
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [queueRun(1, 11, 5)], { 11: [...skipped, ...ran] });
  assert.deepEqual(
    findings(await flakyTests.run(api.context())).map(({ subject }) => subject),
    [
      "src/CANCELLED.test.ts",
      "src/FAILURE.test.ts",
      "src/SUCCESS.test.ts",
      "src/TIMED_OUT.test.ts",
    ],
  );
  assert.equal(api.queries.length, 1);
});

test("a check run with more than 100 annotations is read page by page, so a check that reads only the first page fails", async () => {
  const notes = Array.from({ length: 101 }, (_, index) =>
    flakyAnnotation("mongodb", `src/${index}.test.ts`),
  );
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [queueRun(1, 11, 5)], {
      11: [{ id: 101, annotations: notes }],
    });
  assert.equal(findings(await flakyTests.run(api.context())).length, 101);
});

test("a run without a check suite is not read for check runs, so a check that queries an undefined suite fails", async () => {
  const bare = { ...run(1, "success", 5), event: "merge_group" };
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [bare], {});
  assert.deepEqual(findings(await flakyTests.run(api.context())), []);
  assert.deepEqual(api.queries, []);
});

test("the listing asks for completed merge_group runs created in the last 14 days, so a check that lists push runs or another window fails", async () => {
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [], {});
  await flakyTests.run(api.context());
  assert.deepEqual(
    api.requests.filter((path) => path.startsWith(RUNS)),
    [`${RUNS}?event=merge_group&status=completed&created=%3E%3D2026-10-14`],
  );
});

test("a repository without ci.yml is skipped quietly, so a check that lets the listing 404 fail the check fails", async () => {
  const api = new FakeApi().org([{ name: "mongodb" }]);
  assert.deepEqual(findings(await flakyTests.run(api.context())), []);
});

test("a run listed by the day-granular created filter but older than 14 days is neither read nor counted, so a check that trusts the listing alone fails", async () => {
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", [queueRun(1, 11, 14 * 24 + 5)], {
      11: [
        {
          id: 101,
          annotations: [flakyAnnotation("mongodb", "src/a.test.ts")],
        },
      ],
    });
  assert.deepEqual(findings(await flakyTests.run(api.context())), []);
  assert.deepEqual(api.queries, []);
});

test("the evidence lists only the 10 newest runs beside the full count and reads every attempt of a run, so a check that lists every URL or reads only the latest attempt fails", async () => {
  const runs = Array.from({ length: 12 }, (_, index) =>
    queueRun(index + 1, 100 + index, 5 + index),
  );
  const suites = Object.fromEntries(
    runs.map((_, index) => [
      100 + index,
      [
        {
          id: 1000 + index,
          annotations: [flakyAnnotation("mongodb", "src/a.test.ts")],
        },
      ],
    ]),
  );
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue("mongodb", runs, suites);
  const [only] = findings(await flakyTests.run(api.context()));
  assert.match(only.evidence, /in 12 ci\.yml run\(s\)/);
  assert.ok(only.evidence.includes(runUrl(10)));
  assert.ok(!only.evidence.includes(runUrl(11)));
  assert.ok(api.queries.every(({ query }) => query.includes("checkType: ALL")));
});

test("a run created before the cutoff of a finding key no longer reports it, and a run at or after it, another test or another repository still does, so a check that ignores the cutoff, drops the whole test or compares the wrong way fails", async () => {
  const api = new FakeApi()
    .org([{ name: "mongodb" }])
    .mergeQueue(
      "mongodb",
      [queueRun(1, 11, 100), queueRun(2, 12, 50), queueRun(3, 13, 10)],
      {
        11: [
          {
            id: 101,
            annotations: [
              flakyAnnotation("mongodb", "src/a.test.ts"),
              flakyAnnotation("mongodb", "src/b.test.ts"),
              flakyAnnotation("mongodb", "src/c.test.ts"),
            ],
          },
        ],
        12: [
          {
            id: 102,
            annotations: [flakyAnnotation("mongodb", "src/a.test.ts")],
          },
        ],
        13: [
          {
            id: 103,
            annotations: [flakyAnnotation("mongodb", "src/c.test.ts")],
          },
        ],
      },
    );
  const at = (hoursAgo: number): number =>
    api.now().getTime() - hoursAgo * 60 * 60 * 1000;
  const check = flakyTestsSince(
    new Map([
      ["mongodb|flaky-tests|src/a.test.ts", at(50)],
      ["mongodb|flaky-tests|src/b.test.ts", at(60)],
      ["mongodb|flaky-tests|src/c.test.ts", at(20)],
      ["other|flaky-tests|src/d.test.ts", at(0)],
    ]),
  );
  const result = findings(await check.run(api.context()));
  assert.deepEqual(
    result.map(({ key }) => key),
    ["mongodb|flaky-tests|src/a.test.ts", "mongodb|flaky-tests|src/c.test.ts"],
  );
  assert.match(result[0].evidence, /in 1 ci\.yml run\(s\).*runs\/2$/);
});
