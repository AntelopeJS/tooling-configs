import { docsSkillPaths } from "../guardrails/docs-skills.ts";

/** The folders `ajs dms prepare-types` writes: `.dms-types`, and the `.dms-types.next.<pid>` and `.dms-types.previous.<pid>` a run stages beside it. */
export const PREPARED_TYPES_PATTERNS = [
  "**/.dms-types/**",
  "**/.dms-types.*/**",
];

/**
 * Paths every AntelopeJS project generates or vendors, and that no linter should read.
 * `.github/ISSUE_TEMPLATE/**` holds GitHub's legacy issue templates: Markdown with
 * YAML frontmatter saved under a .yml extension, which a YAML formatter cannot parse.
 * `build/**` and `output/**` match only at the repository root: a directory with
 * either name under `src/` or another authored root is source, not build output.
 */
export const IGNORE_PATTERNS = [
  "**/node_modules/**",
  "**/dist/**",
  "**/coverage/**",
  "**/.antelope/**",
  "**/.nuxt/**",
  "**/.output/**",
  ...PREPARED_TYPES_PATTERNS,
  "build/**",
  "output/**",
  "**/i18n-registry.generated.ts",
  ".github/ISSUE_TEMPLATE/**",
];

/** Agent tooling directories: assets we install, not source we own. */
export const AGENT_IGNORE_PATTERNS = [
  ".agent/**",
  ".agents/**",
  ".claude/**",
  ".codex/**",
  ".cursor/**",
  ".gemini/**",
  ".opencode/**",
  ".windsurf/**",
];

/** What `antelopejs-sync` writes under the agent directories, from the list it syncs; the repository's own files there stay linted. */
export const SYNCED_AGENT_PATTERNS = docsSkillPaths().flatMap((path) => [
  path,
  `${path}/**`,
]);
