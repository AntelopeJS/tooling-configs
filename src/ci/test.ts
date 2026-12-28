#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "../guardrails/cli.ts";

/**
 * Runs `node --test` with the arguments it gets, its processes sharing one folder of compiled modules, which it then
 * deletes. Most tests start this repository's CLIs from source, and each process would otherwise compile the same
 * modules again, TypeScript's own 9 MB one included.
 */
function runTests(): number {
  const cache = mkdtempSync(join(tmpdir(), "test-compile-cache-"));
  try {
    const { status } = spawnSync(
      process.execPath,
      ["--test", ...process.argv.slice(2)],
      { env: { ...process.env, NODE_COMPILE_CACHE: cache }, stdio: "inherit" },
    );
    return status ?? 1;
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
}

runCli(runTests);
