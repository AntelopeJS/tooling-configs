import { authoredSizes } from "./files.ts";
import {
  revisionSuppressions,
  worktreeSuppressions,
  type Suppression,
} from "./suppressions.ts";

const DMS_FIX =
  "The finding is fixed, never disabled: use the atom, token or class its message names.";

function disableFailure(suppression: Suppression): string | undefined {
  if (suppression.kind === "rule" && suppression.rule === "*")
    return `${suppression.file}:${suppression.line}: \`${suppression.directive}\` without a rule list disables every rule, the comment ban included. Name the rule(s) and give a reason, for example: oxlint-disable-next-line no-debugger -- debugging this operation.`;
  if (
    (suppression.kind === "rule" || suppression.kind === "config") &&
    suppression.rule.startsWith("dms/")
  ) {
    const by =
      suppression.kind === "rule"
        ? `\`${suppression.directive}\``
        : "the lint config";
    return `${suppression.file}:${suppression.line}: ${by} disables ${suppression.rule}. ${DMS_FIX}`;
  }
  return undefined;
}

/**
 * Reports the suppressions no reason can excuse, in one scan of the authored
 * files: a disable directive without a rule list, which oxlint honours before
 * any rule runs so it also silences no-comments, and any directive or lint
 * config entry that disables a `dms/*` rule of `@antelopejs/dms-eslint-plugin`.
 */
export function checkDisables(
  root: string,
  files?: string[],
  staged = false,
): string[] {
  const authored = [...authoredSizes(root, files, staged).keys()];
  const suppressions = staged
    ? revisionSuppressions(root, "", authored)
    : worktreeSuppressions(root, authored);
  return suppressions.flatMap((suppression) => {
    const failure = disableFailure(suppression);
    return failure === undefined ? [] : [failure];
  });
}
