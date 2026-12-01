import { renderRuleSection } from "./vale-style.ts";
import { UNSLOP_RULES } from "./unslop-rules.ts";

const HEAD: string =
  [
    "---",
    "name: unslop",
    'description: "Cut AI tells from any writing. Use when writing or editing prose: docs, comments, commit messages, PR descriptions."',
    "disable-model-invocation: true",
    "---",
    "",
    "# Unslop",
    "",
    "Edit text to remove AI patterns. Scan for the patterns below, then rewrite. Preserve meaning and match the intended tone.",
  ].join("\n") + "\n\n";

/** The unslop skill `antelopejs-sync` installs. Its rule section renders from `UNSLOP_RULES`, the table that also generates the Vale style. */
export const UNSLOP_SKILL: string = HEAD + renderRuleSection(UNSLOP_RULES);
