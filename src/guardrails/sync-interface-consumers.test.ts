import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { CI_PATH } from "./ci-workflow.ts";
import { jobsOf } from "./helpers/ci-text.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";
import { syncRepository } from "./sync.ts";

const CONSUMERS =
  "AntelopeJS/.github/.github/workflows/interface-consumers.yml";

function manifest(name: string, version: string | null = "1.0.0"): string {
  const fields = version === null ? { private: true } : { version };
  return `${JSON.stringify({ name, ...fields, type: "module", packageManager: "npm@11.0.0" }, null, 2)}
`;
}

function repo(t: TestContext, name: string, workspaces: string[] = []): string {
  const root = testRepo(t, false);
  put(root, "package.json", manifest(name));
  if (workspaces.length)
    put(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  for (const directory of workspaces)
    put(root, `${directory}/package.json`, manifest(directory));
  commit(root);
  return root;
}

function callers(text: string): [string, ReturnType<typeof jobsOf>[string]][] {
  return Object.entries(jobsOf(text)).filter(([, job]) =>
    job.uses?.startsWith(CONSUMERS),
  );
}

function verdictNeeds(text: string): string[] {
  const { needs = [] } = jobsOf(text).verdict;
  return [needs].flat();
}

test("an interface package gets an interface-consumers job with no inputs that the verdict needs, and a second sync reports nothing, where a sync that skips the root package or the verdict need fails", (t) => {
  const root = repo(t, "@antelopejs/interface-foo");
  assert.deepEqual(syncRepository(root).errors, []);
  const text = read(root, CI_PATH);
  assert.deepEqual(callers(text), [
    [
      "interface-consumers",
      {
        permissions: { contents: "read" },
        uses: `${CONSUMERS}@v2`,
      },
    ],
  ]);
  assert.ok(verdictNeeds(text).includes("interface-consumers"));
  commit(root);
  assert.deepEqual(syncRepository(root, { check: true }).paths, []);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("each interface workspace package gets a job named after its folder, with its interface-directory, and the verdict needs both, where a sync that adds one job or omits the input fails", (t) => {
  const root = repo(t, "workspace-root", [
    "packages/interface-a",
    "packages/interface-b",
    "packages/other",
  ]);
  assert.deepEqual(syncRepository(root).errors, []);
  const text = read(root, CI_PATH);
  assert.deepEqual(
    callers(text).map(([id, job]) => [id, job.with]),
    [
      [
        "interface-a-consumers",
        { "interface-directory": "packages/interface-a" },
      ],
      [
        "interface-b-consumers",
        { "interface-directory": "packages/interface-b" },
      ],
    ],
  );
  const needs = verdictNeeds(text);
  assert.ok(needs.includes("interface-a-consumers"));
  assert.ok(needs.includes("interface-b-consumers"));
  commit(root);
  assert.deepEqual(syncRepository(root, { check: true }).paths, []);
});

test("a repository with no interface package gets no interface-consumers job, where a sync that adds one to every repository fails", (t) => {
  const root = testRepo(t, false);
  assert.deepEqual(syncRepository(root).errors, []);
  assert.deepEqual(callers(read(root, CI_PATH)), []);
});

function handWrite(root: string, id: string, job: string): void {
  assert.deepEqual(syncRepository(root).errors, []);
  const generated = new RegExp(`^  ${id}:\\n(?:    .*\\n)+`, "m");
  const text = read(root, CI_PATH);
  assert.match(text, generated);
  put(root, CI_PATH, text.replace(generated, job));
  commit(root);
}

test("a hand-written caller at another ref is matched by its directory, keeps its id and its needs and if, and gets its ref and permissions pinned, where a sync that matches by id or rewrites the job fails", (t) => {
  const root = repo(t, "workspace-root", ["packages/interface-a"]);
  handWrite(
    root,
    "interface-a-consumers",
    `  consumers-of-a:
    needs: ci
    if: github.event_name == 'pull_request'
    uses: ${CONSUMERS}@v1
    with:
      interface-directory: ./packages/interface-a/
      paths: src
`,
  );
  assert.deepEqual(syncRepository(root).errors, []);
  const text = read(root, CI_PATH);
  assert.deepEqual(callers(text), [
    [
      "consumers-of-a",
      {
        needs: "ci",
        if: "github.event_name == 'pull_request'",
        uses: `${CONSUMERS}@v2`,
        with: { "interface-directory": "packages/interface-a", paths: "src" },
        permissions: { contents: "read" },
      },
    ],
  ]);
  assert.ok(verdictNeeds(text).includes("consumers-of-a"));
});

test("a private registry named interfaces with no version gets no interface-consumers job and sync:check reports no drift, where a sync that decides from the name alone fails", (t) => {
  const root = testRepo(t, false);
  put(root, "package.json", manifest("interfaces", null));
  commit(root);
  assert.deepEqual(syncRepository(root).errors, []);
  assert.deepEqual(callers(read(root, CI_PATH)), []);
  commit(root);
  assert.deepEqual(syncRepository(root, { check: true }).paths, []);
});

test("an interface workspace package with no version gets no job, where a sync that ignores workspace versions fails", (t) => {
  const root = repo(t, "workspace-root", ["packages/interface-a"]);
  put(root, "packages/interface-a/package.json", manifest("interface-a", null));
  commit(root);
  assert.deepEqual(syncRepository(root).errors, []);
  assert.deepEqual(callers(read(root, CI_PATH)), []);
});
