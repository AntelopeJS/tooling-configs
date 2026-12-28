import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  assertCompilers,
  consumer,
  installs,
  run,
} from "./helpers/pack-consumer.ts";
import { packedPack } from "./helpers/packed-pack.ts";

test("the pack names the exemption when a project's override forces another typescript on it, and gets TypeScript 6 back with it", async (t) => {
  const { tarball } = await packedPack(t);
  const scratch = dirname(tarball);
  const commands = installs(scratch);
  await t.test(
    "npm, an override of typescript to 7.0.2: the pack's commands name the override and its exemption instead of failing on TypeScript 7's missing API, and the exemption gives the pack TypeScript 6 again",
    () => {
      const forced = join(scratch, "npm-override");
      consumer(forced, tarball, "7.0.2", {
        overrides: { typescript: "7.0.2" },
      });
      assert.equal(run(forced, "npm", commands.npm).status, 0);
      const refused = run(forced, "npx", [
        "--no-install",
        "antelopejs-api-diff",
        "HEAD",
      ]);
      assert.notEqual(refused.status, 0);
      assert.match(
        refused.output,
        /needs TypeScript 6 for its analyses, but the typescript it resolves is 7\.0\.2/,
      );
      assert.match(
        refused.output,
        /"@antelopejs\/tooling-configs": \{ "typescript": "\^6\.0\.2" \}/,
      );
      assert.doesNotMatch(refused.output, /TypeError/);
      const exempt = join(scratch, "npm-override-exempt");
      consumer(exempt, tarball, "7.0.2", {
        overrides: {
          typescript: "7.0.2",
          "@antelopejs/tooling-configs": { typescript: "^6.0.2" },
        },
      });
      assert.equal(run(exempt, "npm", commands.npm).status, 0);
      assertCompilers(exempt, "npm", "7.0.2");
    },
  );
  await t.test(
    "yarn, a resolution of typescript to 7.0.2 after the pack's exemption, as the message words it: the pack keeps TypeScript 6; yarn 1 applies the first matching key, so an exemption listed second is ignored",
    () => {
      const exempt = join(scratch, "yarn-resolution-exempt");
      consumer(exempt, tarball, "7.0.2", {
        resolutions: {
          "**/@antelopejs/tooling-configs/typescript": "^6.0.2",
          typescript: "7.0.2",
        },
      });
      assert.equal(run(exempt, "yarn", commands.yarn).status, 0);
      assertCompilers(exempt, "yarn", "7.0.2");
    },
  );
});
