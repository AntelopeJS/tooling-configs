#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { runCliAsync } from "../guardrails/cli.ts";
import { checkExports } from "../module-checks/exports.ts";

await runCliAsync(async () => {
  const { positionals } = parseArgs({ allowPositionals: true });
  const failures = await checkExports(resolve(positionals[0] ?? "."));
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  return failures.length ? 1 : 0;
});
