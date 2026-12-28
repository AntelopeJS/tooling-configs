import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  assertCompilers,
  consumer,
  installs,
  assertKeepsTypeScript,
  run,
} from "./helpers/pack-consumer.ts";
import { packedPack } from "./helpers/packed-pack.ts";

test("a project keeps the tsc of the typescript it pins after installing the packed pack, antelopejs-tsc runs TypeScript 7 and the pack's modules import TypeScript 6, under npm and in an npm workspace; fails when the pack installs an aliased package that ships a tsc, which npm links over the project's when its name sorts first", async (t) => {
  const { tarball } = await packedPack(t);
  const scratch = dirname(tarball);
  const commands = installs(scratch);
  await assertKeepsTypeScript(t, tarball, "npm");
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
});
