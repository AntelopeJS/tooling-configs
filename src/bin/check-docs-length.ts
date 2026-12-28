#!/usr/bin/env node
import { runCli } from "../guardrails/cli.ts";
import { longPages } from "../guardrails/docs-length.ts";
import { repositoryRoot } from "../guardrails/files.ts";

runCli(() => {
  const failures = longPages(repositoryRoot(), process.argv.slice(2));
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  return failures.length ? 1 : 0;
});
