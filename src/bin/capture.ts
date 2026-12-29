#!/usr/bin/env node
import { abortOnSignals, runCli } from "../guardrails/cli.ts";
import { parseCaptureArgs } from "../capture/demo.ts";
import { capture } from "../capture/run.ts";
import { repositoryRoot } from "../guardrails/files.ts";

void runCli(async () => {
  const args = parseCaptureArgs(process.argv.slice(2));
  const { signal, exitCode } = abortOnSignals();
  try {
    const failures = await capture(repositoryRoot(), args, signal);
    for (const failure of failures) process.stderr.write(`${failure}\n`);
    return failures.length ? 1 : 0;
  } catch (error) {
    if (signal.aborted) return exitCode();
    throw error;
  }
});
