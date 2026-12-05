import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { matchesGlob, join } from "node:path";
import test from "node:test";

import {
  bin,
  commit,
  markTemplateSource,
  put,
  testRepo,
} from "./helpers/test-repo.ts";
import { MANAGED_ARTIFACTS } from "./sync.ts";
import { WRITTEN } from "./sync-explain.ts";

const PROFILES = ["full", "template"] as const;

test("--explain lists the paths and scripts of each profile and runs outside a repository, where an explain that reads the repository's own files fails in a checkout nobody synced", (t) => {
  const outside = mkdtempSync(join(tmpdir(), "antelope-explain-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const both = bin(outside, "sync", ["--explain"]);
  assert.equal(both.status, 0, both.stderr);
  assert.match(
    both.stdout,
    /^Profile full \(scripts "sync": "antelopejs-sync", "sync:check": "antelopejs-sync --check"\)$/m,
  );
  assert.match(
    both.stdout,
    /^Profile template \(scripts "sync": "antelopejs-sync --profile template", "sync:check": "antelopejs-sync --check --profile template"\)$/m,
  );
});

test("--explain --profile template omits what only the full profile writes and lists what only the template profile writes, where an explain that prints every artifact for every profile misleads a template repository", (t) => {
  const outside = mkdtempSync(join(tmpdir(), "antelope-explain-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const template = bin(outside, "sync", ["--explain", "--profile", "template"]);
  assert.equal(template.status, 0, template.stderr);
  assert.doesNotMatch(template.stdout, /^Profile full/m);
  assert.doesNotMatch(template.stdout, /lefthook\.yml/);
  assert.match(template.stdout, /^ {2}\.gitignore: /m);
  const full = bin(outside, "sync", ["--explain", "--profile", "full"]);
  assert.match(full.stdout, /^ {2}lefthook\.yml: /m);
  assert.doesNotMatch(full.stdout, /^ {2}\.gitignore: /m);
});

test("--explain refuses --check and --init, where an explain that falls through runs a sync", (t) => {
  const root = testRepo(t);
  for (const flag of ["--check", "--init"]) {
    const result = bin(root, "sync", ["--explain", flag]);
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr,
      "--explain cannot be combined with --check or --init.\n",
    );
  }
});

test("every managed artifact has an explanation for each profile it is written under, where a new artifact added without one prints an empty line in --explain", () => {
  for (const { path, profiles } of MANAGED_ARTIFACTS) {
    const written = WRITTEN.find((entry) => entry.path === path);
    assert.ok(written, `${path} is missing from --explain`);
    for (const profile of profiles)
      assert.notEqual(written.what[profile], "", `${path} under ${profile}`);
  }
});

for (const profile of PROFILES)
  test(`every file a ${profile}-profile sync writes is listed by --explain under that profile, where a writer added without an entry leaves its output undocumented`, (t) => {
    const root = testRepo(t);
    put(root, "antelope.config.ts", "export default {};\n");
    put(root, "packages/mod/package.json", '{ "name": "mod" }\n');
    put(root, "packages/mod/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    markTemplateSource(root);
    commit(root);
    const args = profile === "template" ? ["--profile", "template"] : [];
    assert.equal(bin(root, "sync", args).status, 0);
    const written = execFileSync("git", ["status", "--porcelain", "-uall"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3));
    assert.ok(written.length > 0);
    const listed = WRITTEN.filter(({ profiles }) => profiles.includes(profile));
    for (const path of written)
      assert.ok(
        listed.some((entry) => matchesGlob(path, entry.path)),
        `${path} is written under ${profile} and --explain does not list it`,
      );
  });
