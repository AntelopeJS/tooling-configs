import { VERDICT_CONTEXT, VERDICT_JOB_ID } from "./ci-verdict.ts";
import { CI_CONTEXT } from "./ci-workflow.ts";

/** The status contexts a synced repository reports: the verdict call, then the ci caller. */
export const SYNCED_CONTEXTS = [VERDICT_CONTEXT, CI_CONTEXT] as const;

/**
 * The status contexts a default branch may require, the check of a synced verdict first. The inline `verdict` job of a
 * repository that has not synced and `ci / checks` stay accepted while repositories migrate.
 */
export const REQUIRED_CONTEXTS = [
  VERDICT_CONTEXT,
  VERDICT_JOB_ID,
  CI_CONTEXT,
] as const;

/** {@link REQUIRED_CONTEXTS} as prose, for findings and messages. */
export const REQUIRED_CONTEXTS_TEXT = `${REQUIRED_CONTEXTS.slice(0, -1).join(", ")} or ${REQUIRED_CONTEXTS.at(-1)}`;
