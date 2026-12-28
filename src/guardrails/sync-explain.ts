import type { AgentsBlockContext } from "./agents-block.ts";
import { MANAGED_ARTIFACTS } from "./sync.ts";

type Profile = AgentsBlockContext["profile"];

const PROFILES: readonly Profile[] = ["full", "template"];

/** What sync writes at a path, per profile. */
type What = Readonly<Record<Profile, string>>;

/** `text` as what both profiles write. */
function same(text: string): What {
  return { full: text, template: text };
}

/** One path sync writes, as a path or a glob of paths, and what it writes there. */
interface Written {
  path: string;
  profiles: readonly Profile[];
  what: What;
}

const PRESET_WHAT = same(
  "A config that extends the preset, unless the file already imports it.",
);

/** What sync writes at each path of `MANAGED_ARTIFACTS`; the profiles come from the artifact, so a profile change shows here without an edit. */
const MANAGED_WHAT = new Map<string, What>([
  ["oxlint.config.ts", PRESET_WHAT],
  ["oxfmt.config.ts", PRESET_WHAT],
  ["knip.config.ts", PRESET_WHAT],
  [
    "lefthook.yml",
    same(
      "Pre-commit hooks on staged files: oxfmt, oxlint and, when package.json opts in to the Docs standard, the page length check.",
    ),
  ],
  [
    ".github/workflows/ci.yml",
    same(
      "The ci-node.yml and ci-renovate-sync.yml callers at @v2 on job `ci`, with the trunk triggers: pull_request, merge_group for the merge queue, push on main, a nightly schedule and workflow_dispatch.",
    ),
  ],
  [
    "package.json",
    {
      full: "`prepare` (installs lefthook) and the scripts `checks`, `ci:gates`, `size`, `suppressions`, `suppressions:update`, `sync` and `sync:check` set, `typecheck`, `lint`, `format`, `format:check` and `knip` added when missing, plus the lefthook and knip devDependencies, and `engines.node` raised to `>=24`.",
      template:
        "`checks`, `ci:gates`, `size`, `suppressions` and `suppressions:update` set, `typecheck`, `lint`, `format`, `format:check`, `knip`, `sync` and `sync:check` added when missing, the last two with `--profile template`, plus the knip devDependency and no hooks, and `engines.node` raised to `>=24`.",
    },
  ],
  [
    ".gitattributes",
    same(
      "`* text=auto eol=lf` as the first line, so text files check out with LF on Windows.",
    ),
  ],
  [".nvmrc", same("`24`.")],
  [
    ".agents/setup",
    {
      full: "The cloud session setup script: the .nvmrc Node, corepack for `packageManager`, a frozen-lockfile install.",
      template:
        "The cloud session setup script, only in the template source: the .nvmrc Node, corepack for `packageManager`, a frozen-lockfile install.",
    },
  ],
  [
    "AGENTS.md",
    same(
      "The managed guardrails block between its markers; the text outside stays.",
    ),
  ],
  [
    "CLAUDE.md",
    same("`@AGENTS.md`, after moving its own content into AGENTS.md."),
  ],
  [
    "guardrails.suppressions.json",
    same(
      "The current suppression counts when the file is missing, and `config` and `agentFiles` at today's counts when it predates them.",
    ),
  ],
]);

/** What sync writes outside `MANAGED_ARTIFACTS`, each planned by its own module. */
const PLANNED_WRITES: readonly Written[] = [
  {
    path: "renovate.json",
    profiles: PROFILES,
    what: {
      full: "A config extending `github>AntelopeJS/.github:renovate.json5` when no Renovate config exists.",
      template:
        "The same config, only in the template source, so a scaffold may keep, change or drop it.",
    },
  },
  {
    path: "**/pnpm-workspace.yaml",
    profiles: PROFILES,
    what: {
      full: "In each pnpm install root: `minimumReleaseAge`, `@antelopejs/*` under `minimumReleaseAgeExclude`, and `allowBuilds` for the packages sync declares in the root; in a nested root also `packages` with `.` and each sibling it links with `workspace:`.",
      template:
        "The same, without `allowBuilds`: `minimumReleaseAge`, `@antelopejs/*` under `minimumReleaseAgeExclude`, and in a nested root `packages` with `.` and each sibling it links with `workspace:`.",
    },
  },
  {
    path: ".github/workflows/release.yml",
    profiles: PROFILES,
    what: same(
      "The one workflow that gathers each caller of release-npm-public.yml or release-npm-private.yml, when a workflow calls one.",
    ),
  },
  {
    path: ".github/workflows/next-sync.yml",
    profiles: ["full"],
    what: same(
      "The next-sync.yml caller, only in a repository with an integration branch.",
    ),
  },
  {
    path: ".github/workflows/*.yml",
    profiles: PROFILES,
    what: same(
      "Removes a workflow whose jobs all call a retired shared workflow, and moves each shared-workflow call to the v2 tag.",
    ),
  },
  {
    path: "**/package.json",
    profiles: PROFILES,
    what: same(
      "Puts the test runs of a workspace member's scripts on the shared timeout, and raises `engines.node` to `>=24` in a member that is not private.",
    ),
  },
  {
    path: "**/build/backend-boundary.ts",
    profiles: PROFILES,
    what: same(
      "The backend boundary plugin of a DMS frontend layer that tracks one.",
    ),
  },
  {
    path: "**/README.md",
    profiles: ["full"],
    what: same(
      "The generated compatibility block of the README of each @antelopejs package.",
    ),
  },
  {
    path: ".agents/skills/**",
    profiles: PROFILES,
    what: {
      full: "The writing skills.",
      template: "The writing skills, only in the template source.",
    },
  },
  {
    path: ".claude/skills/**",
    profiles: PROFILES,
    what: {
      full: "The links to the writing skills.",
      template: "The links to the writing skills, only in the template source.",
    },
  },
  {
    path: ".gitignore",
    profiles: ["template"],
    what: same(
      "`.mcp.json` and `.codex/config.toml` added in a project template whose root holds `antelope.config.ts` and that neither tracks nor ignores them, so the runtime's first run leaves the work tree clean.",
    ),
  },
];

/** Every path sync may write, with its profiles and what it writes. */
export const WRITTEN: readonly Written[] = [
  ...MANAGED_ARTIFACTS.map(({ path, profiles }) => ({
    path,
    profiles,
    what: MANAGED_WHAT.get(path) ?? same(""),
  })),
  ...PLANNED_WRITES,
];

/**
 * What `antelopejs-sync` writes under `profile`, or under each profile when none is given: the `sync` and `sync:check`
 * scripts the profile carries, then one line per path.
 */
export function explainProfiles(profile?: Profile): string {
  const shown = profile === undefined ? PROFILES : [profile];
  return `${shown
    .map((name) => {
      const flag = name === "template" ? " --profile template" : "";
      const lines = WRITTEN.filter(({ profiles }) =>
        profiles.includes(name),
      ).map(({ path, what }) => `  ${path}: ${what[name]}`);
      return [
        `Profile ${name} (scripts "sync": "antelopejs-sync${flag}", "sync:check": "antelopejs-sync --check${flag}")`,
        ...lines,
      ].join("\n");
    })
    .join("\n\n")}\n`;
}
