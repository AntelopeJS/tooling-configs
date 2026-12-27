#!/usr/bin/env node
import { runCliAsync } from "../guardrails/cli.ts";
import { parseCaptureArgs } from "../capture/demo.ts";
import { capture } from "../capture/run.ts";
import { repositoryRoot } from "../guardrails/files.ts";

const SIGNAL_EXIT = new Map<NodeJS.Signals, number>([
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
]);

void runCliAsync(async () => {
  const args = parseCaptureArgs(process.argv.slice(2));
  const controller = new AbortController();
  let exitCode = 1;
  for (const [name, code] of SIGNAL_EXIT)
    process.on(name, () => {
      if (controller.signal.aborted) return;
      exitCode = code;
      controller.abort(name);
    });
  try {
    const failures = await capture(repositoryRoot(), args, controller.signal);
    for (const failure of failures) process.stderr.write(`${failure}\n`);
    return failures.length ? 1 : 0;
  } catch (error) {
    if (controller.signal.aborted) return exitCode;
    throw error;
  }
});
