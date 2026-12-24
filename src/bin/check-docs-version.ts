#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { runCli } from "../guardrails/cli.ts";
import { repositoryRoot } from "../guardrails/files.ts";
import { checkDocsVersion } from "../module-checks/docs-version.ts";

runCli(() => {
  const { values, positionals } = parseArgs({
    options: { write: { type: "boolean" } },
    allowPositionals: true,
  });
  const failures = checkDocsVersion(
    repositoryRoot(),
    resolve(positionals[0] ?? "."),
    values.write,
  );
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  return failures.length ? 1 : 0;
});
