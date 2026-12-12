import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { JsonValue } from "../garden/json.ts";
import { commit, put, testRepo } from "../guardrails/helpers/test-repo.ts";
import {
  enclosingNodeModules,
  ownRegistryVerdict,
  parseConsumers,
  reportLines,
} from "./consumers.ts";

function node(name: string, packageJson: string | null): JsonValue {
  return {
    name,
    packageJson: packageJson === null ? null : { text: packageJson },
  };
}

function page(...nodes: JsonValue[]): JsonValue {
  return { data: { organization: { repositories: { nodes } } } };
}

const PACKAGE = "@antelopejs/tooling-configs";
const LINT = { lint: "oxlint" };

function manifest(extra: Record<string, JsonValue>): string {
  return JSON.stringify({ name: "x", scripts: LINT, ...extra });
}

const PAGES = [
  page(
    node("zeta", manifest({ dependencies: { [PACKAGE]: "1" } })),
    node("alpha", manifest({ devDependencies: { [PACKAGE]: "1" } })),
    node("empty", null),
    node("broken", "{not json"),
    node("unrelated", manifest({ devDependencies: { other: "1" } })),
    node(
      "no-lint",
      JSON.stringify({ devDependencies: { [PACKAGE]: "1" }, scripts: {} }),
    ),
  ),
  page(
    node("middle", manifest({ peerDependencies: { [PACKAGE]: "1" } })),
    node(
      "tooling-configs",
      manifest({ name: PACKAGE, devDependencies: { [PACKAGE]: "1" } }),
    ),
  ),
];

test("parseConsumers keeps dependents of any dependency kind from every page, sorted, which reading only the first page or one kind would not", () => {
  assert.deepEqual(parseConsumers(PAGES), ["alpha", "middle", "zeta"]);
});

test("parseConsumers throws when no repo qualifies, which an empty list would pass as a clean run", () => {
  assert.throws(() => parseConsumers([page(node("empty", null))]), /No repo/u);
});

test("reportLines is empty when every consumer is clean, which a summary line would not be", () => {
  assert.deepEqual(
    reportLines([
      { repo: "a", kind: "clean" },
      { repo: "b", kind: "clean" },
    ]),
    [],
  );
});

test("reportLines lists each failing repo with its indented output and counts failures out of all repos, which printing clean repos or counting only failures as the total would not", () => {
  assert.deepEqual(
    reportLines([
      { repo: "a", kind: "clean" },
      { repo: "b", kind: "violations", output: "one\ntwo\n\n" },
      { repo: "c", kind: "install failed", output: "boom" },
    ]),
    [
      "b: violations",
      "  one",
      "  two",
      "c: install failed",
      "  boom",
      "2 of 3 consumers need a fix before release: b, c.",
    ],
  );
});

test("reportLines of a registry run names each drifting repo with its indented output and ends on the drift sentence, which the lint summary would not", () => {
  assert.deepEqual(
    reportLines(
      [
        { repo: "a", kind: "clean" },
        { repo: "b", kind: "registry drift", output: "range\n" },
        { repo: "c", kind: "registry drift", output: "peer" },
      ],
      "registry",
    ),
    [
      "b: registry drift",
      "  range",
      "c: registry drift",
      "  peer",
      "2 of 3 repos drift from the registry: b, c. Run antelopejs-sync in each.",
    ],
  );
});

test("ownRegistryVerdict reports the drift of the registry steps on the package's own checkout, caught by an implementation that runs the default steps or leaves its own repo out", async (t) => {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "@antelopejs/brevo",
      version: "0.0.9",
      scripts: { lint: 'node -e "process.exit(1)"' },
    }),
  );
  put(
    root,
    "README.md",
    '```ts\nsource: { type: "package", package: "@antelopejs/brevo", version: "^0.0.6" }\n```\n',
  );
  commit(root);
  const verdict = await ownRegistryVerdict("brevo", root);
  assert.ok(verdict.kind === "registry drift", JSON.stringify(verdict));
  assert.match(verdict.output, /^\[readme:version\]\nREADME\.md:2 /);
});

test("enclosingNodeModules finds the nearest node_modules in the checkout dir or above it, which looking only in the dir or only above it would not", (t) => {
  const root = mkdtempSync(join(tmpdir(), "consumers-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "a", "b");
  mkdirSync(join(root, "node_modules"));
  mkdirSync(dir, { recursive: true });
  assert.equal(enclosingNodeModules(dir), join(root, "node_modules"));
  mkdirSync(join(dir, "node_modules"));
  assert.equal(enclosingNodeModules(dir), join(dir, "node_modules"));
});
