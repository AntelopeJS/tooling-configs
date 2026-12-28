import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { checkEntryOnlyConfiguration } from "./entry-only.ts";
import { gitFiles, trackedNamed } from "./files.ts";
import { put, testRepo } from "./helpers/test-repo.ts";

test("a repository whose file list passes 1 MiB is listed whole, where a git call with the default output buffer fails with ENOBUFS", (t) => {
  const root = testRepo(t, false);
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: root,
    input: "",
    encoding: "utf8",
  }).trim();
  const entries = Array.from(
    { length: 12_000 },
    (_, index) =>
      `100644 ${blob}\tpackages/${"a".repeat(90)}/${index}/package.json\n`,
  );
  execFileSync("git", ["update-index", "--index-info"], {
    cwd: root,
    input: entries.join(""),
  });
  assert.equal(trackedNamed(root, "package.json").length, 12_001);
  assert.equal(gitFiles(root).length, 12_002);
  put(root, ".dependency-cruiser.cjs", "module.exports = { forbidden: [] };\n");
  assert.deepEqual(checkEntryOnlyConfiguration(root), {
    errors: [],
    advisories: [],
  });
});
