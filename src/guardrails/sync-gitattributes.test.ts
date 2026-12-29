import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { tempDir } from "../helpers/temp-dir.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";

test("sync fails the check on a repository without the LF .gitattributes line, then writes it so a clone with core.autocrlf=true checks a shell script out with LF", (t) => {
  const root = testRepo(t);
  const drift = bin(root, "sync", ["--check"]);
  assert.equal(drift.status, 1);
  assert.match(drift.stdout, /^Drift: \.gitattributes; run antelopejs-sync$/m);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
  put(root, "start.sh", "#!/bin/sh\nset -eu\n");
  commit(root);
  const clone = tempDir(t, "antelope-gitattributes-");
  execFileSync(
    "git",
    ["-c", "core.autocrlf=true", "clone", "-q", root, clone],
    { stdio: "ignore" },
  );
  assert.equal(read(clone, "start.sh"), "#!/bin/sh\nset -eu\n");
});

test("sync puts the LF line before the patterns a .gitattributes already lists, so they still override it, and leaves a file that has the line as it is", (t) => {
  const root = testRepo(t);
  put(root, ".gitattributes", "*.png binary\n");
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(
    read(root, ".gitattributes"),
    "* text=auto eol=lf\n*.png binary\n",
  );
  put(root, ".gitattributes", "*.bat eol=crlf\n*   text=auto   eol=lf\n");
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(
    read(root, ".gitattributes"),
    "*.bat eol=crlf\n*   text=auto   eol=lf\n",
  );
});
