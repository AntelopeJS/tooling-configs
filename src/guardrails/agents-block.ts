/** What the managed AGENTS.md block needs to know about the repository. */
export interface AgentsBlockContext {
  profile: "full" | "template";
  /** Repository-relative path of GLOSSARY.md, when one exists. */
  glossary: string | undefined;
  /** Repository-relative folder of each verification skill the full block points to. */
  verifySkills: readonly string[];
  /** Whether the repository has a guardrails.budgets.json, which the full block then describes. */
  budgets: boolean;
}

export const AGENTS_BLOCK_START = "<!-- antelopejs-guardrails:start -->";
export const AGENTS_BLOCK_END = "<!-- antelopejs-guardrails:end -->";

function iteration(context: AgentsBlockContext): string {
  const skills = new Intl.ListFormat("en", { type: "conjunction" }).format(
    context.verifySkills.map(
      (folder) =>
        `[\`${folder.slice(folder.lastIndexOf("/") + 1)}\`](${folder}/SKILL.md)`,
    ),
  );
  return `CI runs \`pnpm run checks\` in full on every pull request and reports what failed. The commit hook formats and lints the staged files. Locally, check only what you touched, one test file and not the suite, as the ${skills} skill${context.verifySkills.length > 1 ? "s say" : " says"}.`;
}

const COMMENTS = `### Comments

Say it in code: a constraint in a type, a lint rule or a test, a public item's contract in TSDoc. Other comments are lint directives naming their rules, \`@ts-expect-error <reason>\`, \`SAFETY: <reason>\` above a type assertion, and license or tool directives. A reason states what the code does now.`;

const TESTS = `### Tests

Each test names the wrong implementation it fails on, or is deleted. Drive behaviour through the public interface. An invariant over many files is a lint rule.`;

const REVIEW = `### Review

No tool checks these:

- A type guard checks the nested elements and values it claims.
- A no-upward import rule rejects same-tier peers; probe it with an import.
- A finding only an evasion or a patched internal can trigger goes under Attention and never blocks.`;

const PUBLIC_SURFACE = `### Public surface

Never remove a public option, export, prop, route or feature that works because none of our repos uses it. Only a true duplicate or something with no effect may go, at a breaking version with an upgrade note.`;

const SUPPRESSIONS = `### Suppressions

\`guardrails.suppressions.json\` caps lint directives, \`@ts-expect-error\`, \`SAFETY:\` comments and rules a lint config turns off. Over a cap, fix the code or remove another suppression of that kind; only the operator raises a number. After removing suppressions, run \`pnpm run suppressions:update\` and commit the file.`;

const BUDGETS = `### Budgets

\`guardrails.budgets.json\` holds performance budgets, every number a ceiling the tests read. Bring a measurement back under its budget; a pull request that raises one fails \`checks\` unless a commit message or the pull request body has a \`Budget-Raise: <reason>\` line. A \`perf\` pull request adds or lowers a number, a count sooner than milliseconds, or its body has a \`Budget: none, <reason>\` line.`;

function pointers(context: AgentsBlockContext): string[] {
  const lines: string[] = [];
  if (context.glossary !== undefined) {
    lines.push(
      `Name things with the terms in [\`${context.glossary}\`](${context.glossary}).`,
    );
  }
  return lines;
}

function sections(...parts: string[]): string[] {
  return parts.flatMap((part, index) => (index === 0 ? [part] : ["", part]));
}

function fullBody(context: AgentsBlockContext): string[] {
  return sections(
    "## Guardrails",
    iteration(context),
    ...pointers(context),
    COMMENTS,
    TESTS,
    REVIEW,
    PUBLIC_SURFACE,
    SUPPRESSIONS,
    ...(context.budgets ? [BUDGETS] : []),
  );
}

function templateBody(context: AgentsBlockContext): string[] {
  return sections(
    "## Guardrails",
    "Lint with `oxlint` and format with `oxfmt`; both read the configs at the repository root. Fix every finding: no rule warns.",
    ...pointers(context),
    COMMENTS,
    TESTS,
    REVIEW,
  );
}

/** The managed block, markers included, ending with a newline. */
export function agentsBlock(context: AgentsBlockContext): string {
  const body =
    context.profile === "full" ? fullBody(context) : templateBody(context);
  return [
    AGENTS_BLOCK_START,
    "<!-- Managed by @antelopejs/tooling-configs. `antelopejs-sync` rewrites everything between these markers; write repository-specific guidance outside them. -->",
    "",
    ...body,
    "",
    AGENTS_BLOCK_END,
    "",
  ].join("\n");
}
