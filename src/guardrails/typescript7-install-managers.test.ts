import test from "node:test";

import { assertKeepsTypeScript } from "./helpers/pack-consumer.ts";
import { packedPack } from "./helpers/packed-pack.ts";

test("a project installed with pnpm, yarn or bun keeps the tsc of the typescript it pins, antelopejs-tsc runs TypeScript 7 and the pack's modules import TypeScript 6", async (t) => {
  const { tarball } = await packedPack(t);
  for (const manager of ["pnpm", "yarn", "bun"] as const)
    await assertKeepsTypeScript(t, tarball, manager);
});
