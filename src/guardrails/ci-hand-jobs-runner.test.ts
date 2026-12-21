import assert from "node:assert/strict";
import test from "node:test";
import { parseDocument } from "yaml";

import { matrixRunsOn, RUNS_ON, runsOnFor } from "./ci-runners.ts";
import { CI_PATH } from "./ci-workflow.ts";
import { jobsOf, syncCi, workflowWith } from "./helpers/ci-text.ts";
import { resolve } from "./helpers/runner-expression.ts";
import {
  bin,
  commit,
  linkOxlint,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";

const LINUX =
  "${{ vars.RUNNER_CI || vars.RUNNER_CI_PRIVATE || 'blacksmith-2vcpu-ubuntu-2404' }}";
const WINDOWS =
  "${{ vars.RUNNER_CI_WINDOWS || 'blacksmith-2vcpu-windows-2025' }}";
const MATRIX =
  "${{ matrix.os == 'windows-latest' && (vars.RUNNER_CI_WINDOWS || 'blacksmith-2vcpu-windows-2025') || (vars.RUNNER_CI || vars.RUNNER_CI_PRIVATE || 'blacksmith-2vcpu-ubuntu-2404') }}";

/** The choices an earlier sync wrote, which sent a public repository to GitHub's runner, on Blacksmith's `vcpu`-vCPU images. */
function visibilityChoices(vcpu: 2 | 4) {
  const linux = `'blacksmith-${vcpu}vcpu-ubuntu-2404'`;
  const windows = `vars.RUNNER_CI_WINDOWS || (github.event.repository.visibility == 'public' && 'windows-latest' || 'blacksmith-${vcpu}vcpu-windows-2025')`;
  const linuxChoice = `vars.RUNNER_CI || (github.event.repository.visibility == 'public' && 'ubuntu-latest' || vars.RUNNER_CI_PRIVATE || ${linux})`;
  const bareChoice = `vars.RUNNER_CI || (github.event.repository.visibility == 'public' && 'ubuntu-latest' || ${linux})`;
  return {
    linux: `\${{ ${linuxChoice} }}`,
    bareLinux: `\${{ ${bareChoice} }}`,
    windows: `\${{ ${windows} }}`,
    matrix: `\${{ matrix.os == 'windows-latest' && (${windows}) || (${linuxChoice}) }}`,
    bareMatrix: `\${{ matrix.os == 'windows-latest' && (${windows}) || (${bareChoice}) }}`,
  };
}

const VISIBILITY = visibilityChoices(2);

function runnerOf(runsOn: string): string | undefined {
  const text = syncCi(
    workflowWith(
      `  lint:\n    runs-on: ${runsOn}\n    steps:\n      - run: pnpm lint\n`,
    ),
  ).content;
  return jobsOf(text).lint["runs-on"];
}

test("the Linux and Windows expressions are the shared workflows' shape, so a sync that writes a literal label or another variable fails", () => {
  assert.equal(RUNS_ON.linux, LINUX);
  assert.equal(RUNS_ON.windows, WINDOWS);
  assert.equal(matrixRunsOn("windows-latest", "windows"), MATRIX);
});

test("each expression picks Blacksmith for a public, private or internal repository and an event without the visibility, and the variable when set, so an expression that still sends a public repository to GitHub's runner or ignores the override fails", () => {
  for (const [expression, os, label, variable] of [
    [LINUX, "ubuntu-latest", "blacksmith-2vcpu-ubuntu-2404", "RUNNER_CI"],
    [
      WINDOWS,
      "windows-latest",
      "blacksmith-2vcpu-windows-2025",
      "RUNNER_CI_WINDOWS",
    ],
    [MATRIX, "ubuntu-latest", "blacksmith-2vcpu-ubuntu-2404", "RUNNER_CI"],
    [
      MATRIX,
      "windows-latest",
      "blacksmith-2vcpu-windows-2025",
      "RUNNER_CI_WINDOWS",
    ],
  ] as const) {
    for (const visibility of ["public", "private", "internal", undefined])
      assert.equal(
        resolve(expression, { visibility, os }),
        label,
        `${os} ${visibility}`,
      );
    assert.equal(
      resolve(expression, {
        visibility: "public",
        os,
        vars: { [variable]: "own-runner" },
      }),
      "own-runner",
      `${os} override`,
    );
  }
});

test("each visibility choice of an earlier sync, on the 2 or 4 vCPU image, with or without the private variable, maps to the current expression of its OS, so a runsOnFor that keeps a caller on GitHub's runner for a public repository, or reads it as unresolved, fails", () => {
  for (const vcpu of [2, 4] as const) {
    const old = visibilityChoices(vcpu);
    for (const [runsOn, expected] of [
      [old.linux, LINUX],
      [old.bareLinux, LINUX],
      [old.windows, WINDOWS],
    ]) {
      assert.equal(runsOnFor(runsOn), expected, runsOn);
      const once = runnerOf(runsOn);
      assert.equal(once, expected, runsOn);
      assert.equal(runnerOf(once ?? ""), expected, runsOn);
    }
  }
  assert.equal(runsOnFor(LINUX), LINUX);
  assert.equal(runsOnFor(WINDOWS), WINDOWS);
});

test("a visibility choice with another variable before its private label stays unresolved, on either OS, so a pattern that accepts any variable in that slot drops the repository's own variable", () => {
  for (const runsOn of [
    VISIBILITY.linux.replace("RUNNER_CI_PRIVATE", "OWN_POOL"),
    VISIBILITY.windows.replace("'blacksmith", "vars.OWN_POOL || 'blacksmith"),
  ])
    assert.equal(runsOnFor(runsOn), undefined);
});

test("a matrix ternary an earlier sync wrote on the visibility choices, with or without the Linux private variable, migrates to the current one and a second run changes nothing, so a SIMPLE_TERNARY that accepts only the current choices leaves the job on GitHub's runners with a Runner advisory", () => {
  for (const vcpu of [2, 4] as const) {
    const old = visibilityChoices(vcpu);
    for (const runsOn of [old.matrix, old.bareMatrix]) {
      const text = syncCi(
        workflowWith(
          `  test:\n    runs-on: ${runsOn}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n    steps:\n      - run: pnpm test\n`,
        ),
      );
      assert.equal(jobsOf(text.content).test["runs-on"], MATRIX, runsOn);
      assert.deepEqual(
        text.advisories.filter((note) => note.startsWith("Runner:")),
        [],
      );
      assert.equal(syncCi(text.content).content, text.content);
    }
  }
});

test("antelopejs-sync --check fails a caller job left on a visibility choice and passes once sync rewrites it to the Blacksmith expression, so a check that accepts the old choice as written by sync, or a sync that keeps it, fails", (t) => {
  const root = testRepo(t, false);
  linkOxlint(root);
  put(
    root,
    "oxlint.config.ts",
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default {};\n',
  );
  put(
    root,
    "package.json",
    `${JSON.stringify({ name: "guardrails-test", type: "module", packageManager: "npm@11.0.0", scripts: { test: "node --test" } }, null, 2)}\n`,
  );
  commit(root);
  assert.equal(bin(root, "sync").status, 0);
  const old = {
    two: visibilityChoices(2),
    four: visibilityChoices(4),
  };
  const document = parseDocument(read(root, CI_PATH));
  const expected: Record<string, string> = {};
  for (const [size, choices] of Object.entries(old))
    for (const [kind, runsOn] of Object.entries(choices)) {
      const id = `${kind}-${size}`;
      const matrix = /matrix/i.test(kind);
      document.setIn(
        ["jobs", id],
        document.createNode({
          "runs-on": runsOn,
          ...(matrix && {
            strategy: { matrix: { os: ["ubuntu-latest", "windows-latest"] } },
          }),
          steps: [{ run: "pnpm test" }],
        }),
      );
      expected[id] = matrix ? MATRIX : /windows/.test(kind) ? WINDOWS : LINUX;
    }
  put(root, CI_PATH, String(document));
  commit(root);
  const drift = bin(root, "sync", ["--check"]);
  assert.notEqual(drift.status, 0);
  assert.match(
    drift.stdout + drift.stderr,
    /Drift: \.github\/workflows\/ci\.yml/,
  );
  assert.equal(bin(root, "sync").status, 0);
  const jobs = jobsOf(read(root, CI_PATH));
  for (const [id, runsOn] of Object.entries(expected))
    assert.equal(jobs[id]["runs-on"], runsOn, id);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.doesNotMatch(check.stdout + check.stderr, /Drift:/);
});

test("Linux takes RUNNER_CI_PRIVATE when it is set and Blacksmith when it is not, whatever the visibility, and Windows has no such variable, so an expression that ignores it or applies it to Windows fails", () => {
  for (const visibility of ["public", "private", "internal", undefined]) {
    assert.equal(
      resolve(LINUX, {
        visibility,
        vars: { RUNNER_CI_PRIVATE: "private-pool" },
      }),
      "private-pool",
      `${visibility} set`,
    );
    assert.equal(
      resolve(WINDOWS, {
        visibility,
        vars: { RUNNER_CI_PRIVATE: "private-pool" },
      }),
      "blacksmith-2vcpu-windows-2025",
      `${visibility} windows`,
    );
  }
  assert.equal(
    resolve(LINUX, {
      visibility: "private",
      vars: { RUNNER_CI: "own", RUNNER_CI_PRIVATE: "private-pool" },
    }),
    "own",
  );
});

test("a literal label or a vars-and-literals chain maps to the expression of its OS and a macOS or Arm label to none, so an implementation that maps every label to Linux or keeps a Blacksmith literal fails", () => {
  for (const label of ["macos-latest", "macos-14", "ubuntu-24.04-arm"])
    assert.equal(runsOnFor(label), undefined, label);
  for (const label of [
    "ubuntu-latest",
    "ubuntu-22.04",
    "self-hosted",
    "blacksmith-2vcpu-ubuntu-2404",
    "${{ vars.RUNNER_CI || 'ubuntu-latest' }}",
    "${{ vars.RUNNER_CI_SMALL || vars.RUNNER_CI || 'ubuntu-latest' }}",
    "${{ 'windows-latest' || 'ubuntu-latest' }}",
    LINUX,
  ])
    assert.equal(runsOnFor(label), LINUX, label);
  for (const label of [
    "windows-latest",
    "Windows-2022",
    "blacksmith-2vcpu-windows-2025",
    "${{ vars.RUNNER_WINDOWS || 'windows-latest' }}",
    WINDOWS,
  ])
    assert.equal(runsOnFor(label), WINDOWS, label);
});

test("any other expression stays unresolved, so an implementation that maps every string containing a literal to Linux fails", () => {
  for (const value of [
    "${{ matrix.os }}",
    "${{ github.event_name == 'push' && 'windows-latest' || 'ubuntu-latest' }}",
    "${{ fromJSON('[\"ubuntu-latest\"]')[0] }}",
    "ubuntu-${{ matrix.version }}",
    "${{ vars.RUNNER_CI && 'ubuntu-latest' }}",
    "${{ vars.RUNNER_CI || (github.event.repository.visibility == 'public' && 'macos-latest' || 'macos-14') }}",
    "${{ vars.RUNNER_CI || (github.event.repository.visibility == 'public' && 'ubuntu-latest' || 'blacksmith-2vcpu-windows-2025') }}",
  ])
    assert.equal(runsOnFor(value), undefined, value);
});

test("a literal runner, the Blacksmith literal of an earlier sync included, becomes the expression and a second run changes nothing, so a sync that keeps the literal or writes it back every run fails", () => {
  const before = workflowWith(
    "  lint:\n    runs-on: blacksmith-2vcpu-ubuntu-2404\n    steps:\n      - run: pnpm lint\n  win:\n    runs-on: windows-latest\n    steps:\n      - run: pnpm test\n",
  );
  const once = syncCi(before);
  assert.equal(jobsOf(once.content).lint["runs-on"], LINUX);
  assert.equal(jobsOf(once.content).win["runs-on"], WINDOWS);
  assert.match(
    once.content,
    /\n {4}runs-on: \$\{\{ vars\.RUNNER_CI \|\| vars\.RUNNER_CI_PRIVATE \|\| /,
  );
  assert.deepEqual(
    once.advisories.filter((note) => note.startsWith("Runner:")),
    [],
  );
  assert.equal(syncCi(once.content).content, once.content);
});

test("the expression an earlier sync wrote with another Blacksmith label becomes the current one and a second run changes nothing, so a sync that leaves a caller on the label it wrote before fails", () => {
  const earlier = (expression: string): string =>
    expression.replaceAll("blacksmith-2vcpu", "blacksmith-8vcpu");
  const before = workflowWith(
    `  lint:\n    runs-on: ${earlier(LINUX)}\n    steps:\n      - run: pnpm lint\n  win:\n    runs-on: ${earlier(WINDOWS)}\n    steps:\n      - run: pnpm test\n  test:\n    runs-on: ${earlier(MATRIX)}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n    steps:\n      - run: pnpm test\n`,
  );
  const once = syncCi(before);
  assert.equal(jobsOf(once.content).lint["runs-on"], LINUX);
  assert.equal(jobsOf(once.content).win["runs-on"], WINDOWS);
  assert.equal(jobsOf(once.content).test["runs-on"], MATRIX);
  assert.deepEqual(
    once.advisories.filter((note) => note.startsWith("Runner:")),
    [],
  );
  assert.equal(syncCi(once.content).content, once.content);
});

test("a job that calls a workflow keeps its fields and the verdict calls ci-verdict.yml with no runner, so an implementation that gives a reusable call a runs-on or rewrites job-level uses fails", () => {
  const text = syncCi(workflowWith("")).content;
  assert.equal(jobsOf(text).verdict["runs-on"], undefined);
  assert.equal(jobsOf(text).ci["runs-on"], undefined);
  assert.equal(syncCi(text).content, text);
});

test("a runner sync cannot resolve stays and is reported once per job, so an implementation that rewrites a list to Linux or reports nothing fails", () => {
  for (const runsOn of [
    "[self-hosted, linux]",
    "{ group: ci, labels: [linux] }",
    "${{ github.event_name == 'push' && 'a' || 'b' }}",
  ]) {
    const result = syncCi(
      workflowWith(
        `  lint:\n    runs-on: ${runsOn}\n    steps:\n      - run: pnpm lint\n`,
      ),
    );
    assert.notEqual(jobsOf(result.content).lint["runs-on"], LINUX, runsOn);
    const runner = result.advisories.filter((note) =>
      note.startsWith("Runner:"),
    );
    assert.equal(runner.length, 1, runsOn);
    assert.match(
      runner[0],
      new RegExp(
        `^Runner: ${CI_PATH.replaceAll(".", "\\.")} job lint runs on .+, which sync cannot resolve to a Linux or Windows runner\\. Use a literal label\\.$`,
      ),
    );
  }
  assert.equal(runnerOf(LINUX), LINUX);
});

test("a matrix.os job keeps its list and runs on the ternary keyed on the list's own Windows label, the Blacksmith labels of an earlier sync included, so a sync that leaves runs-on on matrix.os or renames the list fails", () => {
  for (const [os, windows] of [
    ["[ubuntu-latest, windows-latest]", "windows-latest"],
    [
      "[blacksmith-2vcpu-ubuntu-2404, blacksmith-2vcpu-windows-2025]",
      "blacksmith-2vcpu-windows-2025",
    ],
  ] as const) {
    const text = syncCi(
      workflowWith(
        `  test:\n    runs-on: \${{ matrix.os }}\n    strategy:\n      matrix:\n        os: ${os}\n    steps:\n      - run: pnpm test\n`,
      ),
    );
    const job = jobsOf(text.content).test;
    assert.equal(
      job["runs-on"],
      MATRIX.replace("'windows-latest' &&", `'${windows}' &&`),
      os,
    );
    assert.deepEqual(job.strategy?.matrix?.os, os.slice(1, -1).split(", "));
    assert.deepEqual(
      text.advisories.filter((note) => note.startsWith("Runner:")),
      [],
    );
    assert.equal(syncCi(text.content).content, text.content);
  }
});

test("dms-database's matrix, whose exclude a step builds from the Blacksmith Windows label, keeps that label and resolves each leg to its own Blacksmith image, so a sync that renames the list under a generated exclude fails", () => {
  const text = syncCi(
    workflowWith(
      `  select:\n    runs-on: blacksmith-2vcpu-ubuntu-2404\n    outputs:\n      exclude-os: \${{ steps.tier.outputs.exclude-os }}\n    steps:\n      - id: tier\n        run: echo 'exclude-os=[{"os":"blacksmith-2vcpu-windows-2025"}]' >> "$GITHUB_OUTPUT"\n  frontend:\n    needs: select\n    strategy:\n      matrix:\n        os: [blacksmith-2vcpu-ubuntu-2404, blacksmith-2vcpu-windows-2025]\n        exclude: \${{ fromJSON(needs.select.outputs.exclude-os) }}\n    runs-on: \${{ matrix.os }}\n    steps:\n      - run: pnpm test:frontend\n`,
    ),
  );
  const job = jobsOf(text.content).frontend;
  assert.deepEqual(job.strategy?.matrix?.os, [
    "blacksmith-2vcpu-ubuntu-2404",
    "blacksmith-2vcpu-windows-2025",
  ]);
  const runsOn = String(job["runs-on"]);
  for (const visibility of ["public", "private"])
    for (const os of [
      "blacksmith-2vcpu-ubuntu-2404",
      "blacksmith-2vcpu-windows-2025",
    ])
      assert.equal(
        resolve(runsOn, { visibility, os }),
        os,
        `${visibility} ${os}`,
      );
  assert.deepEqual(
    text.advisories.filter((n) => n.startsWith("Runner:")),
    [],
  );
});

test("a matrix of GitHub labels that a step compares or an exclude names keeps its list and gets the ternary, so a sync that renames the labels those comparisons read fails", () => {
  for (const extra of [
    "    steps:\n      - if: matrix.os == 'windows-latest'\n        run: pnpm win\n      - shell: ${{ matrix.os == 'windows-latest' && 'pwsh' || 'bash' }}\n        run: pnpm test\n",
    "        node: [22, 24]\n        exclude:\n          - os: windows-latest\n            node: 22\n    steps:\n      - run: pnpm test\n",
  ]) {
    const text = syncCi(
      workflowWith(
        `  test:\n    runs-on: \${{ matrix.os }}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n${extra}`,
      ),
    );
    const job = jobsOf(text.content).test;
    assert.equal(job["runs-on"], MATRIX);
    assert.deepEqual(job.strategy?.matrix?.os, [
      "ubuntu-latest",
      "windows-latest",
    ]);
    assert.deepEqual(
      text.advisories.filter((n) => n.startsWith("Runner:")),
      [],
    );
  }
});

test("the Windows ternary of an earlier sync becomes the expression ternary on the same key, so a sync that keeps its Blacksmith literals or drops the comparison fails", () => {
  const before =
    "${{ matrix.os == 'windows-latest' && 'blacksmith-2vcpu-windows-2025' || 'blacksmith-2vcpu-ubuntu-2404' }}";
  const text = syncCi(
    workflowWith(
      `  test:\n    runs-on: ${before}\n    strategy:\n      matrix:\n        os: \${{ fromJSON(vars.OSES) }}\n    steps:\n      - run: pnpm test\n`,
    ),
  );
  assert.equal(jobsOf(text.content).test["runs-on"], MATRIX);
  assert.deepEqual(
    text.advisories.filter((n) => n.startsWith("Runner:")),
    [],
  );
  assert.equal(syncCi(text.content).content, text.content);
});

test("a matrix sync cannot read is reported and untouched, so an implementation that rewrites a generated list or item, keys one ternary on two Windows labels, drops a ternary branch that names another runner, or moves macOS to Linux fails", () => {
  for (const job of [
    "  test:\n    runs-on: ${{ matrix.os }}\n    strategy:\n      matrix:\n        os: ${{ fromJSON(vars.OSES) }}\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os }}\n    strategy:\n      matrix:\n        os: [windows-2022, windows-latest]\n    steps:\n      - run: pnpm win\n",
    "  test:\n    runs-on: ${{ matrix.os }}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, macos-latest]\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os == 'macos-latest' && 'a' || 'b' }}\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os == 'windows-latest' && 'blacksmith-2vcpu-windows-2025' || matrix.os }}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, macos-latest, windows-latest]\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os == 'windows-latest' && 'windows-latest' || 'macos-latest' }}\n    strategy:\n      matrix:\n        os: [macos-latest, windows-latest]\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os == 'windows-latest' && inputs.win || inputs.lin }}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os == 'windows-latest' && 'windows-latest' || 'ubuntu-latest' }}\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os == 'windows-latest' && 'windows-latest' || 'ubuntu-latest' }}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-2022]\n    steps:\n      - run: pnpm test\n",
    "  test:\n    runs-on: ${{ matrix.os }}\n    strategy:\n      matrix:\n        os: [ubuntu-latest, '${{ inputs.os }}']\n    steps:\n      - run: pnpm test\n",
  ]) {
    const kept = syncCi(workflowWith(job));
    assert.notEqual(jobsOf(kept.content).test["runs-on"], MATRIX, job);
    assert.equal(
      kept.advisories.filter((n) => n.startsWith("Runner:")).length,
      1,
      job,
    );
  }
});
