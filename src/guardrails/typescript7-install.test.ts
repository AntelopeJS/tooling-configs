import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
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

test("a project keeps the tsc of the typescript it pins after installing the packed pack, antelopejs-tsc runs TypeScript 7 and the pack's modules import TypeScript 6, under npm, pnpm and bun and in an npm workspace; fails when the pack installs an aliased package that ships a tsc, which npm links over the project's when its name sorts first; and names the exemption when a project's override forces another typescript on the pack", async (t) => {
  const { tarball } = await packedPack(t);
  const scratch = dirname(tarball);
  const commands = installs(scratch);
  for (const manager of ["npm", "pnpm", "bun"] as const)
    await keepsPinnedTypeScript(t, tarball, manager);
  await t.test("npm workspace, typescript 5.9.3", () => {
    const root = join(scratch, "workspace");
    mkdirSync(root);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ private: true, workspaces: ["member"] }),
    );
    consumer(join(root, "member"), tarball, "5.9.3");
    const installed = run(root, "npm", commands.npm);
    assert.equal(installed.status, 0, installed.output);
    assertCompilers(join(root, "member"), "npm", "5.9.3");
  });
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
});
