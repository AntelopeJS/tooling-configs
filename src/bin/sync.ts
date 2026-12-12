#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { runCliAsync } from "../guardrails/cli.ts";
import { SYNCED_CONTEXTS } from "../guardrails/ci-contexts.ts";
import { callsVerdictWorkflow } from "../guardrails/ci-verdict.ts";
import { CI_PATH } from "../guardrails/ci-workflow.ts";
import {
  dropRequiredGates,
  legacyVerdictAdvisories,
  readRequiredContexts,
} from "../guardrails/ci-gate-ruleset.ts";
import { repositoryRoot } from "../guardrails/files.ts";
import { ENABLE_BRANCH_CLEANUP, initRepository } from "../guardrails/init.ts";
import {
  moveDependencyRanges,
  type RangeMoves,
  shippedPreviews,
} from "../guardrails/dependency-ranges-sync.ts";
import { syncRepository } from "../guardrails/sync.ts";
import { explainProfiles } from "../guardrails/sync-explain.ts";
import { profileContradiction } from "../guardrails/sync-profile.ts";

type SyncResult = ReturnType<typeof syncRepository>;

/** The sync result with the interface range moves that ran before it, or the moves alone when relocking them failed. */
function withRangeMoves(
  ranges: RangeMoves,
  result: SyncResult | undefined,
): SyncResult {
  if (!result)
    return {
      artifacts: [],
      paths: [],
      removed: [],
      errors: ranges.errors,
      notes: ranges.notes,
      advisories: [],
      dependenciesAdded: false,
    };
  return {
    ...result,
    paths: result.errors.length
      ? []
      : [...new Set([...ranges.paths, ...result.paths])],
    notes: [...ranges.notes, ...result.notes],
  };
}

/**
 * `advisories` checked against the rulesets of the default branch, read only when a `Gate:` advisory names a check or
 * ci.yml calls ci-verdict.yml: a Gate advisory whose check is required goes, and a required bare `verdict` that the
 * call never reports gets one. Unchanged when the rulesets cannot be read.
 */
function againstRuleset(advisories: readonly string[]): readonly string[] {
  const gated = advisories.some((advisory) => advisory.startsWith("Gate: "));
  const ci = join(repositoryRoot(), CI_PATH);
  const thin = existsSync(ci) && callsVerdictWorkflow(readFileSync(ci, "utf8"));
  const required =
    gated || thin ? readRequiredContexts(repositoryRoot()) : undefined;
  if (!required) return advisories;
  return [
    ...dropRequiredGates(advisories, required),
    ...(thin ? legacyVerdictAdvisories(required) : []),
  ];
}

function printSync(
  result: SyncResult,
  { check, installed }: { check: boolean; installed: boolean },
): number {
  for (const note of result.notes)
    process.stdout.write(
      `Note: ${check || result.errors.length ? "Planned migration. " : ""}${note}\n`,
    );
  for (const advisory of againstRuleset(result.advisories))
    process.stdout.write(`${advisory}\n`);
  for (const error of result.errors) process.stderr.write(`${error}\n`);
  if (result.errors.length) return 1;
  for (const path of result.paths)
    process.stdout.write(
      check
        ? `Drift: ${path}; run antelopejs-sync\n`
        : `${result.removed.includes(path) ? "Removed" : "Updated"}: ${path}\n`,
    );
  if (!result.paths.length) process.stdout.write("Guardrails are in sync.\n");
  if (!check && !installed && result.dependenciesAdded)
    process.stdout.write(
      "Added devDependencies. Run install with your package manager before using the hooks or checks.\n",
    );
  return check && result.paths.length ? 1 : 0;
}

function init(): number {
  const result = initRepository(repositoryRoot());
  const reportedBySync =
    result.sync && !result.sync.errors.length ? result.sync.paths : [];
  for (const path of result.paths)
    if (!reportedBySync.includes(path))
      process.stdout.write(`Updated: ${path}\n`);
  for (const path of result.removed) process.stdout.write(`Removed: ${path}\n`);
  const synced = result.sync
    ? printSync(result.sync, { check: false, installed: true })
    : 0;
  if (result.untypedDocs.length)
    process.stdout.write(
      `Note: ${result.untypedDocs.join(", ")} hold TypeScript fences or docs-api pages the docs check typechecks. Set docs-typescript-project in ${CI_PATH} to a tsconfig whose program resolves their imports, or mark illustrative fences \`fragment\`. Without it the check uses the root tsconfig.json and fails when there is none.\n`,
    );
  if (result.failure !== undefined) process.stderr.write(`${result.failure}\n`);
  const failed = synced !== 0 || result.failure !== undefined;
  if (failed)
    process.stderr.write(
      "Fix the errors above, then rerun antelopejs-sync --init.\n",
    );
  else
    process.stdout.write(
      `Commit and push to the default branch so ${SYNCED_CONTEXTS.join(" and ")} are reported.\n`,
    );
  const cleanup = result.branchCleanup;
  if (cleanup.kind === "enabled")
    process.stdout.write("Updated: delete_branch_on_merge on GitHub\n");
  if (cleanup.kind === "unavailable")
    process.stderr.write(
      `delete_branch_on_merge is not on (${cleanup.reason}). Run: ${ENABLE_BRANCH_CLEANUP}\n`,
    );
  return failed || cleanup.kind === "unavailable" ? 1 : 0;
}

runCliAsync(async () => {
  const { values } = parseArgs({
    options: {
      check: { type: "boolean" },
      init: { type: "boolean" },
      explain: { type: "boolean" },
      profile: { type: "string" },
    },
  });
  const profile = values.profile ?? "full";
  if (profile !== "full" && profile !== "template")
    throw new Error("--profile must be full or template.");
  if (values.explain) {
    if (values.check || values.init)
      throw new Error("--explain cannot be combined with --check or --init.");
    process.stdout.write(
      explainProfiles(values.profile === undefined ? undefined : profile),
    );
    return 0;
  }
  if (values.init && (values.check || profile === "template"))
    throw new Error(
      "--init sets up a full-profile repository; it cannot be combined with --check or --profile template.",
    );
  if (values.init) return init();
  const root = repositoryRoot();
  const contradiction = profileContradiction(root, profile);
  if (contradiction !== undefined) throw new Error(contradiction);
  const check = Boolean(values.check);
  const ranges = moveDependencyRanges(root, check, await shippedPreviews(root));
  const result = ranges.errors.length
    ? undefined
    : syncRepository(root, { check, profile });
  return printSync(withRangeMoves(ranges, result), {
    check,
    installed: false,
  });
});
