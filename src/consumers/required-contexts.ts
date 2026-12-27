import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { lostContexts, reportedContexts } from "../guardrails/ci-contexts.ts";
import { readRequiredContexts } from "../guardrails/ci-gate-ruleset.ts";
import { CI_PATH } from "../guardrails/ci-workflow.ts";
import { syncRepository } from "../guardrails/sync.ts";
import { consumerEnv } from "./install.ts";

/** The checks the rulesets of the default branch of the repo checked out in `dir` require, or undefined when they cannot be read. */
export type ReadRequired = (dir: string) => ReadonlySet<string> | undefined;

function ciText(dir: string): string {
  const path = join(dir, CI_PATH);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/** The text of ci.yml after the sync of this build, or the lines saying why the sync cannot say. */
function syncedCi(dir: string): { text: string } | { problems: string[] } {
  try {
    const { artifacts } = syncRepository(dir, {
      check: true,
      env: consumerEnv(dirname(dir)),
    });
    const planned = artifacts.filter(({ path }) => path === CI_PATH);
    const errors = planned.flatMap((artifact) =>
      artifact.kind === "error" ? [artifact.message] : [],
    );
    if (errors.length) return { problems: errors };
    const written = planned.find(
      (artifact) => artifact.kind === "write" || artifact.kind === "migrated",
    );
    if (written !== undefined && "content" in written)
      return { text: written.content };
    return {
      text: planned.some(({ kind }) => kind === "remove") ? "" : ciText(dir),
    };
  } catch (error) {
    return {
      problems: [error instanceof Error ? error.message : String(error)],
    };
  }
}

/**
 * The lines naming each check the ruleset of the repo checked out in `dir` requires, that its ci.yml reports now and
 * the ci.yml this build would sync no longer reports, so every pull request would wait on a check that never comes.
 * Empty when none is lost. A ruleset or a sync that cannot be read is a line too: a release never passes on a check it
 * could not make.
 */
export function requiredContextProblems(
  dir: string,
  read: ReadRequired = readRequiredContexts,
): string[] {
  const required = read(dir);
  if (required === undefined)
    return [
      "The required checks of its default branch could not be read with gh. Sign in with a token that reads repository rules.",
    ];
  const after = syncedCi(dir);
  if ("problems" in after)
    return after.problems.map((problem) => `${CI_PATH}: ${problem}`);
  const lost = lostContexts(
    required,
    reportedContexts(ciText(dir)),
    reportedContexts(after.text),
  );
  return lost.map(
    (context) =>
      `${context}: required by its ruleset and reported by ${CI_PATH} now, but not by the ${CI_PATH} this build syncs. Change the ruleset to require what the synced CI reports before the release, or no pull request merges.`,
  );
}
