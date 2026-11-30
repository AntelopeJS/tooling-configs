import assert from "node:assert/strict";
import { test } from "node:test";
import { antelopeKnipConfig } from "./knip.ts";

test("the default project and entry cover .ts, .mts and .mjs scripts", () => {
  const config = JSON.stringify(antelopeKnipConfig());
  const glob = "scripts/**/*.{ts,mts,mjs}";
  assert.equal(config.split(glob).length - 1, 2);
});

test("a caller sets a plugin key on the result without a cast", () => {
  const config = antelopeKnipConfig();
  config.vitest = { config: ["vitest.config.ts"] };
  assert.deepEqual(config.vitest, { config: ["vitest.config.ts"] });
});
