#!/usr/bin/env node
import { parseArgs } from "node:util";

import {
  CHECKS_SKIP_ENV,
  listChecks,
  runChecks,
} from "../guardrails/checks.ts";
import { runCliAsync } from "../guardrails/cli.ts";
import { CHECKS_CONCURRENCY_ENV } from "../guardrails/step-concurrency.ts";
import { repositoryRoot } from "../guardrails/files.ts";

const SIGNAL_EXIT = new Map<NodeJS.Signals, number>([
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
]);

runCliAsync(async () => {
  const { values } = parseArgs({
    options: {
      list: { type: "boolean" },
      "no-services": { type: "boolean" },
      registry: { type: "boolean" },
    },
  });
  if (values.list) {
    process.stdout.write(listChecks(repositoryRoot()));
    return 0;
  }
  const controller = new AbortController();
  let exitCode = 1;
  for (const [name, code] of SIGNAL_EXIT)
    process.on(name, () => {
      if (controller.signal.aborted) return;
      exitCode = code;
      controller.abort(name);
    });
  const result = await runChecks(repositoryRoot(), {
    skipSetting: process.env[CHECKS_SKIP_ENV],
    concurrencySetting: process.env[CHECKS_CONCURRENCY_ENV],
    registry: values.registry,
    services: !values["no-services"] && process.env.GITHUB_ACTIONS !== "true",
    ci: process.env.GITHUB_ACTIONS === "true",
    write: (text) => process.stdout.write(text),
    signal: controller.signal,
  });
  if (result.interrupted) return exitCode;
  return result.failed ? 1 : 0;
});
