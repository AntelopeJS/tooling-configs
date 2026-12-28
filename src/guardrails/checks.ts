import { readFileSync } from "node:fs";
import { join } from "node:path";

import { packageManager, parseManifest } from "./package.ts";
import {
  checkRepositoryRanges,
  hasDependencyRanges,
} from "./dependency-ranges-sync.ts";
import { checkBudgets, hasBudgetWork } from "./budgets.ts";
import { checkAntelopejsPeers } from "./antelopejs-peers.ts";
import { checkFrozenLockfiles, frozenLockRoots } from "./frozen-lockfiles.ts";
import { checkGitIdentity, isGitCheckout } from "./git-identity.ts";
import { checkModulePeers, hasModulePeers } from "./module-peers.ts";
import { checkEngines, hasEngines } from "./engines.ts";
import { checkConfigVersions, projectConfigs } from "./config-versions.ts";
import { checkOneRange } from "./one-range.ts";
import { checkReleaseAge, releaseAgeFolders } from "./pnpm-release-age.ts";
import { checkPublishedTypes, typedPackages } from "./published-types.ts";
import { checkReadmeVersion, readmeExamples } from "./readme-version.ts";
import { runCommand } from "./run-command.ts";
import {
  type ServicesPlan,
  planServices,
  startServices,
  stopServices,
} from "./services.ts";
import { checkSingletonPackages, pnpmLockfiles } from "./singleton-packages.ts";
import { CHECKS_CONCURRENCY_ENV, stepConcurrency } from "./step-concurrency.ts";
import { checkTestScript } from "./test-script.ts";
import { typecheckWrites } from "./typecheck-writes.ts";

/** The step running the shared CI gates a CI run leaves to its own jobs. */
const CI_GATES_STEP = "ci:gates";

/** Every step `antelopejs-checks` knows, in the order it reports them. */
export const CHECK_STEPS = [
  "typecheck",
  "lint",
  "format:check",
  "knip",
  "test",
  "test:runs",
  "size",
  "suppressions",
  "budgets",
  "sync:check",
  "lockfile:frozen",
  "lockfile:singletons",
  "lockfile:antelopejs-peers",
  "lockfile:module-peers",
  "pnpm:release-age",
  "dependency:ranges",
  "dependency:one-range",
  "dependency:engines",
  "dependency:config-versions",
  "git:identity",
  "readme:version",
  "published:types",
  CI_GATES_STEP,
];

/** What a step `antelopejs-checks` runs itself reports: what failed, empty when it passed, and notes printed either way. */
interface StepReport {
  failure: string;
  notes: string;
}

type OwnStep = (
  root: string,
  signal: AbortSignal | undefined,
) => Promise<StepReport>;

function failureOnly(
  check: (root: string, signal: AbortSignal | undefined) => Promise<string>,
): OwnStep {
  return async (root, signal) => ({
    failure: await check(root, signal),
    notes: "",
  });
}

/** Steps `antelopejs-checks` runs itself, no package.json script behind them. */
const OWN_STEPS = new Map<string, OwnStep>([
  ["lockfile:frozen", failureOnly(checkFrozenLockfiles)],
  [
    "lockfile:singletons",
    failureOnly((root) => Promise.resolve(checkSingletonPackages(root))),
  ],
  [
    "lockfile:antelopejs-peers",
    failureOnly((root) => Promise.resolve(checkAntelopejsPeers(root))),
  ],
  ["lockfile:module-peers", failureOnly(checkModulePeers)],
  [
    "pnpm:release-age",
    failureOnly((root) => Promise.resolve(checkReleaseAge(root))),
  ],
  ["dependency:ranges", failureOnly(checkRepositoryRanges)],
  [
    "dependency:one-range",
    failureOnly((root) => Promise.resolve(checkOneRange(root))),
  ],
  [
    "dependency:engines",
    failureOnly((root) => Promise.resolve(checkEngines(root))),
  ],
  [
    "dependency:config-versions",
    failureOnly((root) => Promise.resolve(checkConfigVersions(root))),
  ],
  ["budgets", failureOnly(checkBudgets)],
  ["test:runs", failureOnly((root) => Promise.resolve(checkTestScript(root)))],
  ["git:identity", failureOnly(checkGitIdentity)],
  ["readme:version", failureOnly(checkReadmeVersion)],
  ["published:types", checkPublishedTypes],
]);

function hasWork(
  root: string,
  step: string,
  manifest: ReturnType<typeof parseManifest>,
): boolean {
  if (step === CI_GATES_STEP) return Boolean(manifest.scripts?.[CI_GATES_STEP]);
  if (step === "test:runs") return Boolean(manifest.scripts?.test);
  if (step === "lockfile:frozen") return frozenLockRoots(root).length > 0;
  if (step === "lockfile:singletons" || step === "lockfile:antelopejs-peers")
    return pnpmLockfiles(root).length > 0;
  if (step === "lockfile:module-peers") return hasModulePeers(root);
  if (step === "pnpm:release-age") return releaseAgeFolders(root).length > 0;
  if (step === "dependency:ranges" || step === "dependency:one-range")
    return isGitCheckout(root) && hasDependencyRanges(root);
  if (step === "dependency:engines") return hasEngines(root);
  if (step === "dependency:config-versions")
    return projectConfigs(root).length > 0;
  if (step === "budgets") return isGitCheckout(root) && hasBudgetWork(root);
  if (step === "git:identity") return isGitCheckout(root);
  if (step === "readme:version") return readmeExamples(root).length > 0;
  if (step === "published:types") return typedPackages(root).length > 0;
  return true;
}

/** A command that runs a package script: the package manager, an optional `run`, then the script name. */
const SCRIPT_RUN =
  /^(?:pnpm|npm|yarn|bun)\s+(?:run(?:-script)?\s+)?([^\s-]\S*)/;

/**
 * The steps of `script`, a `checks` script sync replaces, that `antelopejs-checks` does not run: each command between
 * `&&`, `||` and `;` that is neither `antelopejs-checks` itself, a run of one of its steps or of `checks:prepare`, nor
 * the very command one of those holds in `scripts`, the scripts sync writes. A run of another package script is named
 * by that script, any other command by its text.
 */
function stepsNotRun(
  script: string,
  scripts: Readonly<Record<string, string>>,
): string[] {
  const run = new Set([...CHECK_STEPS, PREPARE]);
  const held = new Set(
    [...run].flatMap((step) =>
      Object.hasOwn(scripts, step) ? [scripts[step]] : [],
    ),
  );
  return script
    .split(/&&|\|\||;/)
    .map((command) => command.trim())
    .filter(
      (command) =>
        command &&
        !/(?:^|\s)antelopejs-checks$/.test(command) &&
        !held.has(command),
    )
    .flatMap((command) => {
      const name = SCRIPT_RUN.exec(command)?.[1];
      if (name !== undefined && run.has(name)) return [];
      return name !== undefined && Object.hasOwn(scripts, name)
        ? [name]
        : [command];
    });
}

/** The sync note naming the steps of the `checks` script in the package.json text `current` that the one in `synced`, the text sync writes, replaces and does not run; none when the script is kept or loses no step. */
export function droppedChecksSteps(
  current: string | undefined,
  synced: string,
): string[] {
  const previous = parseManifest(current ?? "{}").scripts?.checks;
  const scripts = parseManifest(synced).scripts ?? {};
  const command = scripts.checks;
  if (previous === undefined || previous === command) return [];
  const dropped = stepsNotRun(previous, scripts);
  if (!dropped.length) return [];
  return [
    `package.json: the checks script now runs ${command}, which does not run ${dropped.map((step) => `"${step}"`).join(", ")} from the replaced script. Call each from one of its steps, such as test or lint, or it no longer runs in checks.`,
  ];
}

/**
 * The steps that run after the others, each alone and in this order: `lockfile:frozen` makes pnpm write a temporary
 * `pnpm-lock.yaml.<n>` and rename it over the lockfile, so a step that lists the folder, as `lint` does, would fail to read it;
 * `suppressions` lints with type information, which a step regenerating the types a tsconfig extends, as a DMS `lint` does, would empty under it; tests often hold time limits
 * that CPU contention would break; `published:types` packs each package, whose `prepack` rebuilds the output other
 * steps and tests read; and `ci:gates` runs the `extra` gate, whose builds must not race the other steps.
 */
const RUNS_ALONE = [
  "lockfile:frozen",
  "suppressions",
  "test",
  "published:types",
  CI_GATES_STEP,
];

/** The step that runs before the others when it writes files, such as a workspace package's `dist`, that they read. */
const RUNS_FIRST = "typecheck";

/** The groups of steps that run one after another, the steps of a group at the same time. */
function phases(root: string, steps: readonly string[]): string[][] {
  const first =
    steps.includes(RUNS_FIRST) && typecheckWrites(root) ? [RUNS_FIRST] : [];
  const alone = RUNS_ALONE.filter((step) => steps.includes(step));
  const together = steps.filter(
    (step) => !first.includes(step) && !alone.includes(step),
  );
  return [first, together, ...alone.map((step) => [step])].filter(
    (phase) => phase.length > 0,
  );
}

/** The environment variable naming, comma-separated, the steps `runChecks` leaves to another CI job. */
export const CHECKS_SKIP_ENV = "ANTELOPEJS_CHECKS_SKIP";

/** The steps that read the npm registry. A default run never runs them, and a registry run runs only them, so a release of another package cannot fail an ordinary run. */
export const REGISTRY_STEPS = [
  "lockfile:module-peers",
  "dependency:ranges",
  "readme:version",
  "published:types",
];

function ciSkips(ci: boolean | undefined): string[] {
  return ci ? [CI_GATES_STEP] : [];
}

function skippedNames(setting: string): string[] {
  return setting
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

/** Options of `runChecks`: the `ANTELOPEJS_CHECKS_SKIP` and `ANTELOPEJS_CHECKS_CONCURRENCY` values, whether this is the registry run, whether to manage the compose services, whether the run is in CI, where to write the output as it comes, and an abort signal whose reason is the signal name that interrupted the run. */
export interface ChecksOptions {
  skipSetting?: string;
  concurrencySetting?: string;
  write?: (text: string) => void;
  /** Whether to run the `REGISTRY_STEPS` and no other step, instead of every step but those. */
  registry?: boolean;
  services?: boolean;
  /** Whether CI runs this, where the shared workflow runs the `ci:gates` gates in jobs of its own: `ci:gates` is then skipped and counted as skipped. */
  ci?: boolean;
  signal?: AbortSignal;
}

/** A step's report and its exit code: the script's exit status, 0 or 1 for a step `antelopejs-checks` runs itself, `undefined` when an abort kept it from running. */
interface StepOutcome extends StepReport {
  exit: number | undefined;
}

/** The `gate <name>: ...` line of a step that ran: `pass (exit 0)`, or `fail (exit N)`. */
function gateLine(step: string, exit: number): string {
  return `gate ${step}: ${exit === 0 ? "pass" : "fail"} (exit ${exit})\n`;
}

/** How `runSteps` runs: at most `concurrency` steps at once, writing each step's output through `write` as it ends, until `signal` aborts. */
interface StepRun {
  concurrency: number;
  write: (text: string) => void;
  signal: AbortSignal | undefined;
}

/** Runs each phase of `steps`, at most `concurrency` of its steps at once, and writes each step's notes, failure and gate line through `write` as it ends. Returns how many failed. */
async function runSteps(
  root: string,
  manifest: ReturnType<typeof parseManifest>,
  steps: string[],
  { concurrency, write, signal }: StepRun,
): Promise<number> {
  const manager = packageManager(manifest);
  const runStep = async (step: string): Promise<StepOutcome> => {
    if (signal?.aborted) return { failure: "", notes: "", exit: undefined };
    const own = OWN_STEPS.get(step);
    if (own) {
      const { failure, notes } = await own(root, signal);
      return {
        failure: failure && `[${step}]\n${failure}`,
        notes: notes && `[${step}]\n${notes}`,
        exit: failure ? 1 : 0,
      };
    }
    const scripts = manifest.scripts;
    if (!scripts || !Object.hasOwn(scripts, step) || !scripts[step])
      return {
        failure: `[${step}] Missing package.json script "${step}". Run antelopejs-sync.\n`,
        notes: "",
        exit: 1,
      };
    const result = await runCommand(manager, ["run", step], {
      cwd: root,
      env: { ...process.env, CI: "1" },
      signal,
    });
    return {
      failure: result.status === 0 ? "" : `[${step}]\n${result.output}`,
      notes: "",
      exit: result.status ?? 1,
    };
  };
  let failed = 0;
  for (const phase of phases(root, steps)) {
    const queue = [...phase];
    const worker = async () => {
      for (let step = queue.shift(); step !== undefined; step = queue.shift()) {
        const { failure, notes, exit } = await runStep(step);
        if (failure) failed += 1;
        const report = `${notes}${failure}`;
        if (exit !== undefined)
          write(
            `${report}${report && !report.endsWith("\n") ? "\n" : ""}${gateLine(step, exit)}`,
          );
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
  return failed;
}

/** The optional package script run once before the steps, to build what several steps read, such as a workspace package's `dist`. */
const PREPARE = "checks:prepare";

/** Runs `checks:prepare` when the manifest has it: the run's result when it failed or `signal` aborted it, else undefined. */
async function prepare(
  root: string,
  manifest: ReturnType<typeof parseManifest>,
  signal: AbortSignal | undefined,
) {
  if (!manifest.scripts?.[PREPARE]) return undefined;
  const result = await runCommand(packageManager(manifest), ["run", PREPARE], {
    cwd: root,
    env: { ...process.env, CI: "1" },
    signal,
  });
  const failure =
    result.status === 0
      ? ""
      : `[${PREPARE}]\n${result.output}${gateLine(PREPARE, result.status ?? 1)}`;
  if (signal?.aborted)
    return {
      failed: failure ? 1 : 0,
      interrupted: true,
      output: `${failure}Checks interrupted by ${String(signal.reason)}.\n`,
    };
  if (failure)
    return {
      failed: 1,
      interrupted: false,
      output: `${failure}Checks: 0 passed, 1 failed.\n`,
    };
  return undefined;
}

function summary(failed: number, passed: number, skipped: number): string {
  return `Checks: ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}.\n`;
}

/**
 * The `antelopejs-checks --list` text: a line per gate the repository at `root` has, in the order a run reports them,
 * `<name>: <command>`, where the command is the package script `antelopejs-checks` runs, or built into it. `checks:prepare`
 * comes first when the manifest has it, and a gate only the `--registry` run runs says so.
 */
export function listChecks(root: string): string {
  const manifest = parseManifest(
    readFileSync(join(root, "package.json"), "utf8"),
  );
  const manager = packageManager(manifest);
  const scripts = manifest.scripts ?? {};
  const script = (step: string) =>
    Object.hasOwn(scripts, step) && scripts[step]
      ? `${manager} run ${step} (${scripts[step]})`
      : `missing package.json script "${step}"; run antelopejs-sync`;
  const prepared = scripts[PREPARE]
    ? [`${PREPARE}: ${script(PREPARE)}, before the gates`]
    : [];
  const gates = CHECK_STEPS.filter((step) => hasWork(root, step, manifest)).map(
    (step) => {
      const command = OWN_STEPS.has(step)
        ? "built into antelopejs-checks"
        : script(step);
      const registry = REGISTRY_STEPS.includes(step)
        ? ", in the --registry run only"
        : "";
      return `${step}: ${command}${registry}`;
    },
  );
  return [...prepared, ...gates].map((line) => `${line}\n`).join("");
}

/**
 * Runs the `checks:prepare` package script first when it exists and a step will run, and stops there if it fails.
 * Then runs `typecheck` first when it writes files the other steps read (see `typecheckWrites`), every other check step
 * except `lockfile:frozen`, `suppressions`, `test`, `published:types` and `ci:gates`, then each of those alone. At most `concurrencySetting`
 * steps run at once, else as many as the memory allows (see `stepConcurrency`). As each step ends, its gate line and,
 * when it failed or has notes, its output are written through `write`, so a run killed midway still shows what ended;
 * the returned `output` holds all of it. `skipSetting` is the comma-separated value of
 * `ANTELOPEJS_CHECKS_SKIP`: the steps it names are not run and are counted as skipped, never as passed, and a name that
 * is not a step fails the run before any step starts so a typo cannot skip nothing. A run has one mode: by default every
 * step but the `REGISTRY_STEPS`, which read the npm registry and so never fail a run because another package released,
 * whatever the CI tier or the diff; with `registry` set, only the `REGISTRY_STEPS`. A step of the other mode is neither run nor counted as skipped. Unless `services` is false, the
 * services of `.github/compose.yml` are started before the steps when `test` runs, and removed after them if the run created them, also when a step fails or
 * `signal` aborts the run; an aborted run stops every running step and reports `interrupted`. The `ci:gates` step runs the
 * `ci:gates` package script, the shared CI gates other than `checks`, and only when the manifest has that script; with `ci` set, CI
 * runs those gates in jobs of its own and the step is skipped and counted as skipped.
 */
export async function runChecks(root: string, options: ChecksOptions = {}) {
  const {
    skipSetting = "",
    concurrencySetting,
    registry,
    services = true,
    ci,
    signal,
  } = options;
  let output = "";
  const write = (text: string) => {
    output += text;
    options.write?.(text);
  };
  const end = (failed: number, interrupted: boolean, text: string) => {
    write(text);
    return { failed, interrupted, output };
  };
  const requested = skippedNames(skipSetting);
  const unknown = requested.filter((name) => !CHECK_STEPS.includes(name));
  if (unknown.length)
    return end(
      1,
      false,
      `[${CHECKS_SKIP_ENV}]\nUnknown step ${unknown.map((name) => `"${name}"`).join(", ")}. Valid steps: ${CHECK_STEPS.join(", ")}.\nChecks: 0 passed, 1 failed.\n`,
    );
  const concurrency = stepConcurrency(concurrencySetting);
  if (concurrency === undefined)
    return end(
      1,
      false,
      `[${CHECKS_CONCURRENCY_ENV}]\n${JSON.stringify(concurrencySetting)} is not a positive integer.\nChecks: 0 passed, 1 failed.\n`,
    );
  requested.push(...ciSkips(ci));
  const manifest = parseManifest(
    readFileSync(join(root, "package.json"), "utf8"),
  );
  const present = CHECK_STEPS.filter(
    (step) =>
      REGISTRY_STEPS.includes(step) === Boolean(registry) &&
      hasWork(root, step, manifest),
  );
  const steps = present.filter((step) => !requested.includes(step));
  const skipped = present.length - steps.length;
  const plan: ServicesPlan =
    services && steps.includes("test")
      ? await planServices(root)
      : { kind: "none" };
  if (plan.kind === "unavailable")
    return end(
      1,
      false,
      `[services]\n${plan.output}Checks: 0 passed, 1 failed.\n`,
    );
  const unprepared = steps.length
    ? await prepare(root, manifest, signal)
    : undefined;
  if (unprepared)
    return end(unprepared.failed, unprepared.interrupted, unprepared.output);
  const started =
    plan.kind === "start"
      ? await startServices(root, signal)
      : { failure: "", owned: false };
  let failed = 0;
  let stopped = "";
  try {
    if (started.failure) {
      write(`[services]\n${started.failure}`);
      failed = 1;
    } else
      failed = await runSteps(root, manifest, steps, {
        concurrency,
        write,
        signal,
      });
  } finally {
    if (started.owned) stopped = await stopServices(root);
  }
  const passed = started.failure ? 0 : steps.length - failed;
  if (stopped) {
    write(`[services]\n${stopped}`);
    failed += 1;
  }
  const interrupted = signal?.aborted ?? false;
  return end(
    failed,
    interrupted,
    interrupted
      ? `Checks interrupted by ${String(signal?.reason)}.\n`
      : summary(failed, passed, skipped),
  );
}
