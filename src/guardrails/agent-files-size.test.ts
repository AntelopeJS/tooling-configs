import assert from "node:assert/strict";
import test from "node:test";

import { MAX_FILE_BYTES } from "./ceilings.ts";
import { bin, commit, put, testRepo } from "./helpers/test-repo.ts";

const OVERSIZE = "x".repeat(MAX_FILE_BYTES + 1);

function agentRepo(t: Parameters<typeof testRepo>[0]): string {
  const root = testRepo(t);
  put(root, ".agents/probes/backend-boundaries.cjs", OVERSIZE);
  put(root, ".agents/skills/unslop/SKILL.md", OVERSIZE);
  put(root, ".agents/probes/fixtures/large.ts", OVERSIZE);
  commit(root);
  return root;
}

test("dms .agents/probes: the size guard fails an oversize repository-authored agent file, not the files sync writes", (t) => {
  const root = agentRepo(t);
  const result = bin(root, "check-size");
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /^\.agents\/probes\/backend-boundaries\.cjs: 20001 bytes, 1 bytes over the 20000-byte ceiling\./mu,
  );
  assert.doesNotMatch(result.stderr, /unslop|fixtures/u);
});
