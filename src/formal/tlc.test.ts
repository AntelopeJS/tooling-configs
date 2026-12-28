import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before, describe, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { resultEntries, scratchCache } from "./helpers/cache.ts";
import type { CheckSpecOptions } from "./index.ts";

const RUNNER = new URL("index.ts", import.meta.url).href;
const FIXTURES = fileURLToPath(new URL("fixtures", import.meta.url));

type Check = Partial<CheckSpecOptions> & Pick<CheckSpecOptions, "findings">;

function check(options: Check, env: Record<string, string> = {}) {
  const spec = { dir: FIXTURES, spec: "Counter", ...options };
  const script = `import { checkSpec } from ${JSON.stringify(RUNNER)};\nawait checkSpec(${JSON.stringify(spec)});\n`;
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", script],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        TLC_DOCKER_PREFIX: "tooling-configs-formal-test",
        ANTELOPEJS_FORMAL_CACHE: "off",
        ...env,
      },
    },
  );
  return {
    status: run.status,
    lines: run.stdout.split("\n").filter((line) => line !== ""),
    stderr: run.stderr,
  };
}

function rules(lines: string[]) {
  return lines.filter(
    (line) =>
      !line.startsWith("Downloading ") &&
      !line.startsWith("TLC output kept in "),
  );
}

test("a spec whose rules match the record exits 0 and prints one line per rule", () => {
  const run = check({ findings: { BelowThree: 4, NotTwo: 3 } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
    "holds  Bounded (5 states)",
    "finding BelowThree: 4 states (recorded 4): Initial -> Inc -> Inc -> Inc",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a rule that breaks without a record exits 1 with BROKEN", () => {
  const run = check({ findings: { NotTwo: 3 } });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
    "BROKEN BelowThree: Initial -> Inc -> Inc -> Inc",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
  ]);
  assert.match(run.lines.at(-1) ?? "", /^TLC output kept in /);
});

test("a finding that breaks at another length exits 1 with CHANGED", () => {
  const run = check({ findings: { BelowThree: 4, NotTwo: 5 } });
  assert.equal(run.status, 1, run.stderr);
  assert.ok(
    run.lines.includes(
      "CHANGED NotTwo: 3 states (recorded 5): Initial -> Inc -> Inc",
    ),
    run.lines.join("\n"),
  );
});

test("a recorded finding that now holds exits 1 with HOLDS", () => {
  const run = check({ findings: { Bounded: 2, BelowThree: 4, NotTwo: 3 } });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
    "HOLDS  Bounded: the finding is gone (5 states)",
    "finding BelowThree: 4 states (recorded 4): Initial -> Inc -> Inc -> Inc",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
  ]);
});

test("another configuration keeps its constraint", () => {
  const run = check({ config: "Counter.small", findings: { NotTwo: 3 } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Counter.tla (Counter.small.cfg) with Limit = 4",
    "holds  Bounded, BelowThree (2 states)",
    "finding NotTwo: 3 states (recorded 3): Initial -> Inc -> Inc",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a rule broken in the several-worker run prints the same shortest trace on every run", () => {
  const grid = { spec: "Grid", findings: {} };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const run = check(grid);
    assert.equal(run.status, 1, run.stderr);
    assert.deepEqual(rules(run.lines), [
      "TLC 1.7.4 on Grid.tla (Grid.cfg) with N = 12",
      `BROKEN NoCorner: Initial -> ${Array(12).fill("IncA").join(" -> ")} -> ${Array(11).fill("IncB").join(" -> ")}`,
    ]);
  }
});

const RECORDED_PATHS = { findings: { NotBad: 2 }, violating: { NotBad: 1 } };

test("a finding recorded with its violating states matches while no new path breaks the rule", () => {
  const run = check({ spec: "Paths", ...RECORDED_PATHS });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Paths.tla (Paths.cfg) with Detour = FALSE",
    "finding NotBad: 2 states (recorded 2), 1 violating (recorded 1): Initial -> Jump",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a longer new path to a recorded finding exits 1 with CHANGED", () => {
  const run = check({
    spec: "Paths",
    config: "Paths.detour",
    ...RECORDED_PATHS,
  });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Paths.tla (Paths.detour.cfg) with Detour = TRUE",
    "CHANGED NotBad: 2 states (recorded 2), 2 violating (recorded 1): Initial -> Jump",
  ]);
});

test("a finding that is not an invariant of the configuration exits 2", () => {
  const run = check({ findings: { Missing: 1 } });
  assert.equal(run.status, 2);
  assert.equal(
    run.stderr,
    "check: finding Missing is not an INVARIANT in Counter.cfg\n",
  );
  assert.deepEqual(run.lines, []);
});

test("a violating count covers every reachable state that breaks the finding", () => {
  const run = check({
    spec: "Grid",
    config: "Grid.wide",
    findings: { Low: 4 },
    violating: { Low: 9251 },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(rules(run.lines), [
    "TLC 1.7.4 on Grid.tla (Grid.wide.cfg) with N = 20",
    "finding Low: 4 states (recorded 4), 9251 violating (recorded 9251): Initial -> IncA -> IncA -> IncA",
    "Every rule matches the record in SKILL.md.",
  ]);
});

test("a violating count leaves out the states a CONSTRAINT keeps out of the model", () => {
  const run = check({
    spec: "Grid",
    config: "Grid.box",
    findings: { Low: 4 },
    violating: { Low: 10 },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.lines.includes(
      "finding Low: 4 states (recorded 4), 10 violating (recorded 10): Initial -> IncA -> IncA -> IncA",
    ),
    run.lines.join("\n"),
  );
});

test("a violating count under an ACTION_CONSTRAINT exits 2", () => {
  const run = check({
    spec: "Grid",
    config: "Grid.action",
    findings: { Low: 4 },
    violating: { Low: 10 },
  });
  assert.equal(run.status, 2);
  assert.equal(
    run.stderr,
    "check: violating counts states outside an ACTION_CONSTRAINT; Grid.action.cfg has one\n",
  );
});

test("a bound line naming no single rule exits 2 rather than dropping the bound", () => {
  const run = check({ spec: "Grid", config: "Grid.stacked", findings: {} });
  assert.equal(run.status, 2);
  assert.equal(
    run.stderr,
    'check: Grid.stacked.cfg: "CONSTRAINT" is not one keyword and one name; write one CONSTRAINT, ACTION_CONSTRAINT, SYMMETRY or VIEW line per name\n',
  );
});

test("a violating count for a rule that is not a finding exits 2", () => {
  const run = check({ findings: { NotTwo: 3 }, violating: { Bounded: 1 } });
  assert.equal(run.status, 2);
  assert.equal(run.stderr, "check: violating Bounded is not a finding\n");
  assert.deepEqual(run.lines, []);
});

test("a Java that cannot start exits 2", () => {
  const run = check({ findings: {} }, { JAVA: "/nonexistent/java" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^check: cannot run \/nonexistent\/java: /);
});

test("a cached jar with another hash is downloaded again, then reused", (t) => {
  const cache = mkdtempSync(join(tmpdir(), "formal-cache-"));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  mkdirSync(join(cache, "antelopejs-formal"));
  writeFileSync(
    join(cache, "antelopejs-formal", "tla2tools-1.7.4.jar"),
    "not a jar",
  );
  const first = check(
    { findings: { BelowThree: 4, NotTwo: 3 } },
    { XDG_CACHE_HOME: cache },
  );
  assert.equal(first.status, 0, first.stderr);
  assert.equal(
    first.lines[0],
    "Downloading https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar",
  );
  const second = check(
    { findings: { BelowThree: 4, NotTwo: 3 } },
    { XDG_CACHE_HOME: cache },
  );
  assert.equal(second.status, 0, second.stderr);
  assert.equal(
    second.lines[0],
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
  );
});

const MATCHING = { BelowThree: 4, NotTwo: 3 };
const NO_JAVA = { JAVA: "/nonexistent/java" };
const CANNOT_RUN = /^check: cannot run \/nonexistent\/java: /;
const REPLAYED =
  /^TLC result [0-9a-f]{12} replayed from the cache; ANTELOPEJS_FORMAL_CACHE=off reruns TLC$/;

function cacheOn() {
  return { ANTELOPEJS_FORMAL_CACHE: "on", XDG_CACHE_HOME: scratchCache() };
}

function fixturesCopy(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "formal-spec-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(FIXTURES, dir, { recursive: true });
  return dir;
}

interface Miss {
  input: string;
  edit?: (dir: string) => void;
  findings?: Record<string, number>;
  env?: Record<string, string>;
}

const MISSES: Miss[] = [
  {
    input: "the spec module",
    edit: (dir) => appendFileSync(join(dir, "Counter.tla"), "\n"),
  },
  {
    input: "a module the spec does not extend",
    edit: (dir) =>
      writeFileSync(join(dir, "Unused.tla"), "---- MODULE Unused ----\n====\n"),
  },
  {
    input: "a bound of the configuration",
    edit: (dir) =>
      writeFileSync(
        join(dir, "Counter.cfg"),
        "SPECIFICATION Spec\nCONSTANTS\n  Limit = 4\nCONSTRAINT Small\nINVARIANT Bounded\nINVARIANT BelowThree\nINVARIANT NotTwo\n",
      ),
  },
  {
    input: "a recorded counterexample length",
    findings: { BelowThree: 4, NotTwo: 5 },
  },
  { input: "the JVM options", env: { JAVA_TOOL_OPTIONS: "-Xss4m" } },
];

describe("a cached result", () => {
  const cache = cacheOn();
  let first: ReturnType<typeof check>;
  before(() => {
    first = check({ findings: MATCHING }, cache);
  });
  after(() => rmSync(cache.XDG_CACHE_HOME, { recursive: true, force: true }));

  test("replays from another folder with the same files without starting Java", (t) => {
    const replay = check(
      { dir: fixturesCopy(t), findings: MATCHING },
      { ...cache, ...NO_JAVA },
    );
    assert.equal(first.status, 0, first.stderr);
    assert.equal(replay.status, 0, replay.stderr);
    assert.match(replay.lines[0] ?? "", REPLAYED);
    assert.deepEqual(replay.lines.slice(1), rules(first.lines));
  });

  for (const { input, edit, findings = MATCHING, env = {} } of MISSES)
    test(`is not replayed after a change to ${input}`, (t) => {
      const dir = fixturesCopy(t);
      edit?.(dir);
      const run = check({ dir, findings }, { ...cache, ...env, ...NO_JAVA });
      assert.equal(run.status, 2, run.lines.join("\n"));
      assert.match(run.stderr, CANNOT_RUN);
    });

  test("is not replayed with ANTELOPEJS_FORMAL_CACHE=off", () => {
    const run = check(
      { findings: MATCHING },
      { ...cache, ...NO_JAVA, ANTELOPEJS_FORMAL_CACHE: "off" },
    );
    assert.equal(run.status, 2, run.lines.join("\n"));
    assert.match(run.stderr, CANNOT_RUN);
  });
});

test("a replayed CHANGED still exits 1", (t) => {
  const cache = cacheOn();
  t.after(() => rmSync(cache.XDG_CACHE_HOME, { recursive: true, force: true }));
  const findings = { BelowThree: 4, NotTwo: 5 };
  const first = check({ findings }, cache);
  const replay = check({ findings }, { ...cache, ...NO_JAVA });
  assert.equal(first.status, 1, first.stderr);
  assert.equal(replay.status, 1, replay.stderr);
  assert.match(replay.lines[0] ?? "", REPLAYED);
  assert.deepEqual(replay.lines.slice(1), rules(first.lines));
});

test("a corrupt cached result reruns TLC, which replaces it", (t) => {
  const cache = cacheOn();
  t.after(() => rmSync(cache.XDG_CACHE_HOME, { recursive: true, force: true }));
  assert.equal(check({ findings: MATCHING }, cache).status, 0);
  const entries = resultEntries(cache.XDG_CACHE_HOME);
  assert.equal(entries.length, 1);
  for (const entry of entries) writeFileSync(entry, '{"exit":0,"output":"TLC');
  const corrupt = check({ findings: MATCHING }, { ...cache, ...NO_JAVA });
  assert.equal(corrupt.status, 2, corrupt.lines.join("\n"));
  assert.match(corrupt.stderr, CANNOT_RUN);
  assert.equal(check({ findings: MATCHING }, cache).status, 0);
  const replay = check({ findings: MATCHING }, { ...cache, ...NO_JAVA });
  assert.equal(replay.status, 0, replay.stderr);
  assert.match(replay.lines[0] ?? "", REPLAYED);
});

/** Makes the result of a check impossible to write into `results`: mode 555 on POSIX, where the folder then refuses new files. Windows folder permission bits deny nothing, so there the one entry a first run wrote becomes a folder, which no later write can replace by a file. */
function blockResults(
  cache: Record<string, string>,
  results: string,
): string[] {
  if (process.platform !== "win32") {
    chmodSync(results, 0o555);
    return [];
  }
  const first = check({ findings: MATCHING }, cache);
  assert.equal(first.status, 0, first.stderr);
  const [entry] = resultEntries(cache.XDG_CACHE_HOME);
  assert.ok(entry);
  rmSync(entry);
  mkdirSync(entry);
  return [entry];
}

test("a cache that cannot be written still lets a passing check pass; a cache write that throws fails it", (t) => {
  const cache = cacheOn();
  const results = join(cache.XDG_CACHE_HOME, "antelopejs-formal", "results");
  mkdirSync(results, { recursive: true });
  const kept = blockResults(cache, results);
  t.after(() => {
    if (process.platform !== "win32") chmodSync(results, 0o755);
    rmSync(cache.XDG_CACHE_HOME, { recursive: true, force: true });
  });
  const run = check({ findings: MATCHING }, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(resultEntries(cache.XDG_CACHE_HOME), kept);
});

test("a results path that is a file still lets a passing check pass; a cleanup that throws inside the guard fails it", (t) => {
  const cache = cacheOn();
  const formal = join(cache.XDG_CACHE_HOME, "antelopejs-formal");
  mkdirSync(formal, { recursive: true });
  writeFileSync(join(formal, "results"), "not a folder\n");
  t.after(() => rmSync(cache.XDG_CACHE_HOME, { recursive: true, force: true }));
  const run = check({ findings: MATCHING }, cache);
  assert.equal(run.status, 0, run.stderr);
});

/** Runs {@link check} on a copy of the fixtures whose `Counter.cfg` ends with `rules` in place of its invariants. */
function checkRules(t: TestContext, rules: string, findings = {}) {
  const dir = mkdtempSync(join(tmpdir(), "formal-rules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(FIXTURES, dir, { recursive: true });
  writeFileSync(
    join(dir, "Counter.cfg"),
    `SPECIFICATION Spec\nCONSTANTS\n  Limit = 4\n${rules}`,
  );
  return check({ dir, findings });
}

for (const cfg of [
  "INVARIANTS\n  Bounded\n  BelowThree\n",
  "INVARIANT Bounded BelowThree\n",
  "  INVARIANT Bounded \\* the limit\n  INVARIANT BelowThree\n",
  "INVARIANT\n  Bounded (* the limit *)\n  BelowThree\n",
])
  test(`every invariant of ${JSON.stringify(cfg)} is checked, where a runner that reads one name after an INVARIANT at the start of a line passes a spec that breaks BelowThree`, (t) => {
    const run = checkRules(t, cfg);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(
      run.lines.includes("BROKEN BelowThree: Initial -> Inc -> Inc -> Inc"),
      run.lines.join("\n"),
    );
  });

test("an invariant a comment names is not checked, so a runner that reads names out of comments fails", (t) => {
  const run = checkRules(
    t,
    "INVARIANT Bounded \\* not BelowThree\n\\* INVARIANT NotTwo\n",
  );
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.lines.includes("holds  Bounded (5 states)"));
});

for (const comment of [
  "(*\nCONSTRAINT Small\n*)",
  "(*\n  Limit = 2\n*)",
  "\\* CONSTRAINT Small",
])
  test(`${JSON.stringify(comment)} changes nothing, where a runner that reads it bounds the model and passes a spec that breaks BelowThree`, (t) => {
    const run = checkRules(t, `${comment}\nINVARIANT BelowThree\n`);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(
      run.lines.includes("BROKEN BelowThree: Initial -> Inc -> Inc -> Inc"),
      run.lines.join("\n"),
    );
  });

test("a CONSTRAINT with a comment after its name bounds the model, where a runner that reads the comment as a second name exits 2", (t) => {
  const run = checkRules(
    t,
    "CONSTRAINT Small \\* keep it small\nINVARIANT BelowThree\n",
  );
  assert.equal(run.status, 0, run.stderr);
});

test("a temporal property exits 2, where a runner that drops the line passes a configuration it did not check", (t) => {
  const run = checkRules(t, "INVARIANT Bounded\nPROPERTY Live\n");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Counter\.cfg names a PROPERTY/);
});

test("a configuration that does not exist exits 2, where an uncaught read error exits 1 as a changed rule does", () => {
  const run = check({ config: "Missing", findings: {} });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^check: cannot read .*Missing\.cfg/m);
});

test("a finding the initial state breaks counts that one state, where a runner that reads only numbered states counts none", (t) => {
  const run = checkRules(t, "INVARIANT Started\n", { Started: 1 });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.lines.includes("finding Started: 1 states (recorded 1): Initial"),
    run.lines.join("\n"),
  );
});
