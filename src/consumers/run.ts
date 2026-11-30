import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { runCliAsync } from "../guardrails/cli.ts";
import {
  checkConsumers,
  discoverConsumers,
  packTarball,
  reportLines,
} from "./consumers.ts";

function defaultDirectory(): string {
  const cache = process.env["XDG_CACHE_HOME"];
  const base = cache ? cache : join(homedir(), ".cache");
  return join(base, "antelopejs-consumers");
}

/** Lints every repo of the AntelopeJS org that depends on this package against the packed, unreleased build; exits non-zero when one is not clean. */
async function lintConsumers(): Promise<number> {
  const { values } = parseArgs({
    options: {
      dir: { type: "string", default: defaultDirectory() },
      repo: { type: "string", multiple: true, default: [] },
    },
  });
  const discovered = await discoverConsumers();
  const unknown = values.repo.filter((name) => !discovered.includes(name));
  if (unknown.length) throw new Error(`Not a consumer: ${unknown.join(", ")}.`);
  const consumers = values.repo.length
    ? discovered.filter((name) => values.repo.includes(name))
    : discovered;
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const tarball = await packTarball(root);
  const verdicts = await checkConsumers(consumers, values.dir, tarball);
  const lines = reportLines(verdicts);
  if (lines.length) process.stdout.write(`${lines.join("\n")}\n`);
  return lines.length ? 1 : 0;
}

await runCliAsync(lintConsumers);
