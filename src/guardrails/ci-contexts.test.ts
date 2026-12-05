import assert from "node:assert/strict";
import test from "node:test";

import { lostContexts, reportedContexts } from "./ci-contexts.ts";

const WORKFLOW = `
on: push
jobs:
  ci:
    uses: AntelopeJS/.github/.github/workflows/ci-node.yml@v2
  verdict:
    uses: AntelopeJS/.github/.github/workflows/ci-verdict.yml@v2
  lint:
    runs-on: ubuntu-latest
  e2e:
    name: e2e \${{ matrix.shard }}
    runs-on: ubuntu-latest
  unit:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node: [22, 24]
  deploy:
    uses: other/repo/.github/workflows/deploy.yml@v1
`;

test("reportedContexts names a call to ci-node.yml and ci-verdict.yml by caller and job, a plain job by its id, and completes a matrix or an expression, which treating every job as its id would not", () => {
  const reported = reportedContexts(WORKFLOW);
  for (const context of [
    "ci / checks",
    "verdict / verdict",
    "lint",
    "e2e 3",
    "unit (22)",
    "deploy / build",
  ])
    assert.equal(reported.reports(context), true, context);
  for (const context of ["ci", "verdict", "ci / verdict", "unit", "other"])
    assert.equal(reported.reports(context), false, context);
});

test("lostContexts keeps only the required contexts the old workflow reported and the new one does not, which comparing the required set with the new workflow alone would not", () => {
  const before = reportedContexts("jobs:\n  verdict:\n    runs-on: x\n");
  const after = reportedContexts(WORKFLOW);
  assert.deepEqual(
    lostContexts(
      new Set(["verdict", "CodeQL", "verdict / verdict"]),
      before,
      after,
    ),
    ["verdict"],
  );
});
