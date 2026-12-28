import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  assertCompilers,
  consumer,
  installs,
  keepsPinnedTypeScript,
  run,
} from "./helpers/pack-consumer.ts";
import { packedPack } from "./helpers/packed-pack.ts";

test("a project installed with yarn keeps the tsc of the typescript it pins, antelopejs-tsc runs TypeScript 7 and the pack's modules import TypeScript 6", async (t) => {
  const { tarball } = await packedPack(t);
  const scratch = dirname(tarball);
  await keepsPinnedTypeScript(t, tarball, "yarn");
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
      assert.equal(run(exempt, "yarn", installs(scratch).yarn).status, 0);
      assertCompilers(exempt, "yarn", "7.0.2");
    },
  );
});
