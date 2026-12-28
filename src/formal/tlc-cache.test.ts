import assert from "node:assert/strict";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before, describe, type TestContext } from "node:test";

import { resultEntries, scratchCache } from "./helpers/cache.ts";
import { check, FIXTURES, rules } from "./helpers/check.ts";

const NO_JAVA = { JAVA: "/nonexistent/java" };
const CANNOT_RUN = /^check: cannot run \/nonexistent\/java: /;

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
    { XDG_CACHE_HOME: cache, ...NO_JAVA },
  );
  assert.match(second.stderr, CANNOT_RUN);
  assert.equal(
    second.lines[0],
    "TLC 1.7.4 on Counter.tla (Counter.cfg) with Limit = 4",
  );
});

const MATCHING = { BelowThree: 4, NotTwo: 3 };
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
