import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { packedPack } from "./helpers/packed-pack.ts";

test("checkDependencyRanges imports from the packed package's guardrails/dependency-ranges subpath with its declarations, where a package that bundles it only into checks-*.mjs fails to resolve it", async (t) => {
  const { packed } = await packedPack(t);
  assert.ok(
    existsSync(join(packed, "dist/guardrails/dependency-ranges.d.mts")),
  );
  const script = `
    const { checkDependencyRanges } = await import("@antelopejs/tooling-configs/guardrails/dependency-ranges");
    const violations = checkDependencyRanges({ dependencies: { "@antelopejs/interface-core": "^1.2.3" } });
    console.log(JSON.stringify(violations.map(({ name, spec }) => ({ name, spec }))));
  `;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    { cwd: packed, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [
    { name: "@antelopejs/interface-core", spec: "^1.2.3" },
  ]);
});
