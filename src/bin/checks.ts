#!/usr/bin/env node
import { parseArgs } from "node:util";

import {
  CHECKS_SKIP_ENV,
  listChecks,
  runChecks,
} from "../guardrails/checks.ts";
import { abortOnSignals, runCli } from "../guardrails/cli.ts";
import { CHECKS_CONCURRENCY_ENV } from "../guardrails/step-concurrency.ts";
import { repositoryRoot } from "../guardrails/files.ts";

runCli(async () => {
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
  const { signal, exitCode } = abortOnSignals();
  const result = await runChecks(repositoryRoot(), {
    skipSetting: process.env[CHECKS_SKIP_ENV],
    concurrencySetting: process.env[CHECKS_CONCURRENCY_ENV],
    registry: values.registry,
    services: !values["no-services"] && process.env.GITHUB_ACTIONS !== "true",
    ci: process.env.GITHUB_ACTIONS === "true",
    write: (text) => process.stdout.write(text),
    signal,
  });
  if (result.interrupted) return exitCode();
  return result.failed ? 1 : 0;
});
