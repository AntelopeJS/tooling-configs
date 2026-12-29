#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { runCli } from "../guardrails/cli.ts";
import { checkExports } from "../module-checks/exports.ts";

await runCli(async () => {
  const { positionals } = parseArgs({ allowPositionals: true });
  const failures = await checkExports(resolve(positionals[0] ?? "."));
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  return failures.length ? 1 : 0;
});
