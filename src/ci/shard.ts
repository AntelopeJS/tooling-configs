#!/usr/bin/env node
import { createWriteStream, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath } from "node:url";

import { runCli } from "../guardrails/cli.ts";
import fileDurations from "./file-reporter.ts";
import { parseWeights, shardFiles, testFiles } from "./shards.ts";

/**
 * Runs the test files of shard `SHARD` of `TOTAL` from the repository root, the longest first, and writes the seconds
 * each took to `durations.json` in `RUNNER_TEMP`. `node --test` would start them in path order, so a long file could
 * start last and run alone, and leaves one core idle, though a test mostly waits for the command it spawned. Exits 1
 * unless the summary of the whole run reports success.
 */
function runShard(): number {
  const { RUNNER_TEMP, SHARD, TOTAL } = process.env;
  if (!RUNNER_TEMP) throw new Error("RUNNER_TEMP is not set");
  const weightsPath = fileURLToPath(
    new URL("./test-weights.json", import.meta.url),
  );
  const weights = parseWeights(readFileSync(weightsPath, "utf8"), weightsPath);
  const files = shardFiles(testFiles(), weights, Number(SHARD), Number(TOTAL));
  const events = run({ files, concurrency: availableParallelism() });
  events.on("test:summary", ({ file, success }) => {
    if (file === undefined && success) process.exitCode = 0;
  });
  events.compose(spec).pipe(process.stdout);
  events
    .compose(fileDurations)
    .pipe(createWriteStream(join(RUNNER_TEMP, "durations.json")));
  return 1;
}

runCli(runShard);
