#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { createApi, ghToken } from "../garden/api.ts";
import { object, parseJson, time } from "../garden/json.ts";
import { failureLines, garden } from "../garden/run.ts";
import { runCli } from "../guardrails/cli.ts";

/** Reads `{ "<finding key>": "<ISO time>" }`; a value that is not a time fails the run. */
function cutoffsOf(file: string | undefined): Map<string, number> {
  if (file === undefined) return new Map();
  const source = object(parseJson(readFileSync(file, "utf8")), file);
  return new Map(Object.keys(source).map((key) => [key, time(source, key)]));
}

await runCli(async () => {
  const { values } = parseArgs({
    options: {
      json: { type: "boolean" },
      apply: { type: "boolean" },
      "apply-prunes": { type: "boolean" },
      "flaky-cutoffs": { type: "string" },
    },
  });
  const outcome = await garden(
    createApi(ghToken(), process.env.GARDEN_ORG_TOKEN),
    {
      apply: values.apply === true,
      applyPrunes: values["apply-prunes"] === true,
      cutoffs: cutoffsOf(values["flaky-cutoffs"]),
    },
  );
  if (values.json)
    process.stdout.write(`${JSON.stringify(outcome.report, null, 2)}\n`);
  else
    for (const line of failureLines(outcome)) process.stdout.write(`${line}\n`);
  return outcome.failures.length ? 1 : 0;
});
