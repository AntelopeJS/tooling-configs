import { homedir } from "node:os";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { runCliAsync } from "../guardrails/cli.ts";
import { warningRules } from "../oxc/rollout.ts";
import {
  CONCURRENCY_ENV,
  type ConsumerMode,
  checkConsumers,
  discoverConsumers,
  enclosingNodeModules,
  ownRegistryVerdict,
  packTarball,
  parseConcurrency,
  reportLines,
  rolloutLines,
} from "./consumers.ts";
import { acquireLock } from "./lock.ts";

function defaultDirectory(): string {
  const cache = process.env["XDG_CACHE_HOME"];
  const base = cache ? cache : join(homedir(), ".cache");
  return join(base, "antelopejs-consumers");
}

/** Checks every repo of the AntelopeJS org that depends on this package against the packed, unreleased build, in the lint run, with `--registry` the registry run, or with `--rollout` the rollout run; exits non-zero when one is not clean or, in the rollout run, when a rule needs attention. */
async function checkAllConsumers(): Promise<number> {
  const { values } = parseArgs({
    options: {
      registry: { type: "boolean", default: false },
      rollout: { type: "boolean", default: false },
      dir: { type: "string", default: defaultDirectory() },
      repo: { type: "string", multiple: true, default: [] },
      concurrency: { type: "string" },
    },
  });
  const concurrency = parseConcurrency(
    values.concurrency ?? process.env[CONCURRENCY_ENV],
  );
  if (values.registry && values.rollout)
    throw new Error("--registry and --rollout cannot run together.");
  if (values.rollout && !warningRules().length) return 0;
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
  let mode: ConsumerMode = "lint";
  if (values.registry) mode = "registry";
  if (values.rollout) mode = "rollout";
  let verdicts;
  try {
    const tarball = await packTarball(root);
    verdicts = await checkConsumers(consumers, dir, tarball, mode, concurrency);
    if (mode === "registry")
      verdicts.unshift(await ownRegistryVerdict("tooling-configs", root));
    rmSync(dirname(tarball), { recursive: true, force: true });
  } finally {
    release();
  }
  const today = new Date().toISOString().slice(0, 10);
  const lines =
    mode === "rollout"
      ? rolloutLines(verdicts, today)
      : reportLines(verdicts, mode);
  if (lines.length) process.stdout.write(`${lines.join("\n")}\n`);
  return lines.length ? 1 : 0;
}

await runCliAsync(checkAllConsumers);
