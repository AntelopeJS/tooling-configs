import { homedir } from "node:os";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { runCliAsync } from "../guardrails/cli.ts";
import {
  checkConsumers,
  discoverConsumers,
  enclosingNodeModules,
  packTarball,
  reportLines,
} from "./consumers.ts";
import { acquireLock } from "./lock.ts";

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
  mkdirSync(values.dir, { recursive: true });
  const dir = realpathSync(values.dir);
  const stray = enclosingNodeModules(dir);
  if (stray !== undefined)
    throw new Error(
      `${stray} would leak its packages into every consumer's typecheck and lint, which their CI checkouts do not have. Pass a --dir with no node_modules in it or above it.`,
    );
  const discovered = await discoverConsumers();
  const unknown = values.repo.filter((name) => !discovered.includes(name));
  if (unknown.length) throw new Error(`Not a consumer: ${unknown.join(", ")}.`);
  const consumers = values.repo.length
    ? discovered.filter((name) => values.repo.includes(name))
    : discovered;
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const release = acquireLock(dir);
  const onSignal = (signal: NodeJS.Signals) => {
    release();
    process.exit(128 + (signal === "SIGINT" ? 2 : 15));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let verdicts;
  try {
    const tarball = await packTarball(root);
    verdicts = await checkConsumers(consumers, dir, tarball);
    rmSync(dirname(tarball), { recursive: true, force: true });
  } finally {
    release();
  }
  const lines = reportLines(verdicts);
  if (lines.length) process.stdout.write(`${lines.join("\n")}\n`);
  return lines.length ? 1 : 0;
}

await runCliAsync(lintConsumers);
