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
  type ConsumerPool,
  checkConsumers,
  discoverConsumers,
  enclosingNodeModules,
  ownRegistryVerdict,
  packTarball,
  parseConcurrency,
  reportLines,
  rolloutLines,
  type Verdict,
} from "./consumers.ts";
import { acquireLock } from "./lock.ts";

const SIGNAL_EXIT = new Map<NodeJS.Signals, number>([
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
]);

function defaultDirectory(): string {
  const cache = process.env["XDG_CACHE_HOME"];
  const base = cache ? cache : join(homedir(), ".cache");
  return join(base, "antelopejs-consumers");
}

/** The verdicts of `consumers`, checked under `dir` against a pack of `root` that it removes after, or undefined when `pool.signal` aborts the run. */
async function packedVerdicts(
  root: string,
  consumers: string[],
  dir: string,
  mode: ConsumerMode,
  pool: ConsumerPool,
): Promise<Verdict[] | undefined> {
  const aborted = () => pool.signal?.aborted === true;
  let tarball: string | undefined;
  try {
    tarball = await packTarball(root, pool.signal);
    const verdicts = await checkConsumers(consumers, dir, tarball, mode, pool);
    if (mode === "registry" && !aborted())
      verdicts.unshift(
        await ownRegistryVerdict("tooling-configs", root, pool.signal),
      );
    return aborted() ? undefined : verdicts;
  } catch (error) {
    if (aborted()) return undefined;
    throw error;
  } finally {
    if (tarball !== undefined)
      rmSync(dirname(tarball), { recursive: true, force: true });
  }
}

/** Checks every repo of the AntelopeJS org that depends on this package against the packed, unreleased build, in the lint run, with `--registry` the registry run, or with `--rollout` the rollout run; exits non-zero when one is not clean or, in the rollout run, when a rule needs attention. On SIGHUP, SIGINT or SIGTERM it stops, waits for the installs it started, removes its pack and lock, and exits 129, 130 or 143. */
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
  const release = await acquireLock(dir);
  const controller = new AbortController();
  let interrupted: number | undefined;
  for (const [name, code] of SIGNAL_EXIT)
    process.on(name, () => {
      if (controller.signal.aborted) return;
      interrupted = code;
      controller.abort(name);
    });
  const { signal } = controller;
  let mode: ConsumerMode = "lint";
  if (values.registry) mode = "registry";
  if (values.rollout) mode = "rollout";
  let verdicts;
  try {
    verdicts = await packedVerdicts(root, consumers, dir, mode, {
      concurrency,
      signal,
    });
  } finally {
    release();
  }
  if (verdicts === undefined) return interrupted ?? 1;
  const today = new Date().toISOString().slice(0, 10);
  const lines =
    mode === "rollout"
      ? rolloutLines(verdicts, today)
      : reportLines(verdicts, mode);
  if (lines.length) process.stdout.write(`${lines.join("\n")}\n`);
  return lines.length ? 1 : 0;
}

await runCliAsync(checkAllConsumers);
