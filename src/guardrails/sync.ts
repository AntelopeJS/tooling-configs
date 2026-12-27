import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  agentsBlock,
  AGENTS_BLOCK_END,
  AGENTS_BLOCK_START,
  type AgentsBlockContext,
} from "./agents-block.ts";
import {
  addedDevDependencies,
  managedPackage,
  packageManager,
  parseManifest,
  repositoryTools,
  templatePackage,
  toolingVersions,
  usesCaptures,
  usesNuxt,
  type PackageManager,
} from "./package.ts";
import { BUDGETS_FILE } from "./budgets.ts";
import { droppedChecksSteps } from "./checks.ts";
import { isExecutable, makeExecutable } from "./exec-bit.ts";
import { GITATTRIBUTES_ARTIFACT } from "./gitattributes.ts";
import { pnpmWorkspaceArtifacts } from "./pnpm-workspace.ts";
import { runtimeFileArtifacts } from "./runtime-files.ts";
import { renovateArtifacts } from "./renovate.ts";
import { adoptedBudget, SUPPRESSIONS_FILE } from "./suppression-budget.ts";
import {
  lefthook,
  PRESET_CONFIGS,
  presetConfig,
  SETUP_SCRIPT,
} from "./templates.ts";
import {
  ciNodeCallers,
  ciRenovateSyncCallers,
  hasChecksWorkflow,
  MISSING_CHECKS_WORKFLOW,
  retiredWorkflowArtifacts,
  sharedRefArtifacts,
} from "./workflow.ts";
import { CI_PATH, callerPlan, ciWorkflow, type CiPlan } from "./ci-workflow.ts";
import { verdictNotes } from "./ci-verdict.ts";
import { nextSyncArtifacts, releaseArtifacts } from "./release-workflow.ts";
import { backendBoundaryArtifacts } from "./backend-boundary.ts";
import { checkEntryOnlyConfiguration } from "./entry-only.ts";
import { planDocs, type DocsPlan } from "./docs-compat.ts";
import { supportedNodeManifest } from "./engines.ts";
import { memberManifestArtifacts } from "./member-manifests.ts";
import {
  isTemplateSource,
  planWritingSkills,
  templateRole,
} from "./template-agent-layer.ts";
import { applyDocsSkillActions, verifySkillFolders } from "./docs-skills.ts";
import { checkTypecheckCoverage } from "./typecheck-coverage.ts";
import {
  checkTestTimeouts,
  checkTimeoutCore,
  timedManifest,
} from "./test-timeout.ts";

export interface RepoContext extends AgentsBlockContext {
  manager: PackageManager;
  versions: ReturnType<typeof toolingVersions>;
  tools: ReturnType<typeof repositoryTools>;
  typeAware: boolean;
  nuxt: boolean;
  claude: string;
  suppressionBudget: string;
  /** Whether sync owns .github/workflows/ci.yml: it exists, or no other workflow runs the checks. */
  managesCi: boolean;
  /** The docs-compat READMEs and caller `docs-files` lines, planned under the full profile only. */
  docs: DocsPlan | undefined;
  /** What package.json tells the CI caller: whether its test job runs, and the repository's CI profile. */
  ci: CiPlan;
  /** Whether `docs/captures.ts` exists, so package.json declares the capture tool's peers. */
  captures: boolean;
}

interface ArtifactContent {
  content: string;
  notes: string[];
  /** What sync cannot fix in the file and only reports. */
  advisories?: string[];
}

interface ManagedArtifact {
  path: string;
  profiles: AgentsBlockContext["profile"][];
  desired: (
    current: string | undefined,
    context: RepoContext,
  ) => ArtifactContent;
  mode?: number;
}

/** The cloud session setup script. The template profile writes it only in the template source: a scaffold ships without `.agents/`. */
const AGENTS_SETUP = ".agents/setup";

const LEGACY_COMMENT_INSTRUCTION =
  "- Explain non-obvious constraints and decisions in comments; avoid restating the code. Document public contracts with TSDoc.";

function managedAgents(current = "", context: RepoContext): ArtifactContent {
  const start = current.indexOf(AGENTS_BLOCK_START);
  const end = current.indexOf(AGENTS_BLOCK_END);
  if ((start === -1) !== (end === -1) || end < start)
    throw new Error(
      "AGENTS.md has incomplete guardrails markers. Repair the markers before syncing.",
    );
  const notes: string[] = [];
  const clean = (text: string) =>
    text
      .split("\n")
      .filter((line) => {
        if (line.replace(/\r$/, "") !== LEGACY_COMMENT_INSTRUCTION) return true;
        notes.push(
          "Removed the legacy comment instruction from AGENTS.md's hand-written part.",
        );
        return false;
      })
      .join("\n");
  let before = clean(start === -1 ? current : current.slice(0, start));
  const after =
    start === -1 ? "" : clean(current.slice(end + AGENTS_BLOCK_END.length));
  if (context.claude)
    before = `${before.trimEnd()}${before.trim() ? "\n\n" : ""}${clean(context.claude).trimEnd()}\n\n`;
  const block = agentsBlock(context);
  return {
    content:
      start === -1
        ? `${before}${before && !before.endsWith("\n") ? "\n" : ""}${before && !before.endsWith("\n\n") ? "\n" : ""}${block}`
        : `${before}${block.trimEnd()}${after}`,
    notes,
  };
}

export const MANAGED_ARTIFACTS: readonly ManagedArtifact[] = [
  ...PRESET_CONFIGS.map((preset): ManagedArtifact => ({
    path: preset.path,
    profiles: ["full", "template"],
    desired: (current, context) => ({
      content: presetConfig(current, preset, context.tools),
      notes: [],
    }),
  })),
  {
    path: "lefthook.yml",
    profiles: ["full"],
    desired: (current, context) => ({
      content: lefthook(current, context.manager, context.tools),
      notes: [],
    }),
  },
  {
    path: CI_PATH,
    profiles: ["full", "template"],
    desired: (current, context) => {
      const { content, advisories } = ciWorkflow(
        current,
        current === undefined ? [] : ciNodeCallers(current),
        current === undefined ? [] : ciRenovateSyncCallers(current),
        { ...context.ci, docsFiles: context.docs },
      );
      return {
        content,
        notes: verdictNotes(CI_PATH, current, content),
        advisories,
      };
    },
  },
  {
    path: "package.json",
    profiles: ["full", "template"],
    desired: (current, context) => {
      const content = supportedNodeManifest(
        timedManifest(
          context.profile === "full"
            ? managedPackage(current, context.versions, context)
            : templatePackage(current, context.versions, context),
        ),
      );
      return { content, notes: droppedChecksSteps(current, content) };
    },
  },
  GITATTRIBUTES_ARTIFACT,
  {
    path: ".nvmrc",
    profiles: ["full"],
    desired: () => ({ content: "24\n", notes: [] }),
  },
  {
    path: AGENTS_SETUP,
    profiles: ["full", "template"],
    desired: () => ({ content: SETUP_SCRIPT, notes: [] }),
    mode: 0o755,
  },
  { path: "AGENTS.md", profiles: ["full", "template"], desired: managedAgents },
  {
    path: "CLAUDE.md",
    profiles: ["full"],
    desired: (_current, context) => ({
      content: "@AGENTS.md\n",
      notes: context.claude
        ? [
            "Moved CLAUDE.md content into AGENTS.md's hand-written part before the managed block.",
          ]
        : [],
    }),
  },
  {
    path: SUPPRESSIONS_FILE,
    profiles: ["full", "template"],
    desired: (_current, context) => ({
      content: context.suppressionBudget,
      notes: [],
    }),
  },
];

export type PlannedArtifact =
  | { kind: "unchanged"; path: string }
  | { kind: "write"; path: string; content: string; mode: number | undefined }
  | {
      kind: "migrated";
      path: string;
      content: string;
      mode: number | undefined;
      notes: string[];
    }
  | { kind: "remove"; path: string }
  | { kind: "error"; path: string; message: string };

interface PlannedSync {
  artifacts: PlannedArtifact[];
  advisories: string[];
}

function planSync(
  current: ReadonlyMap<string, string>,
  executables: ReadonlySet<string>,
  context: RepoContext,
): PlannedSync {
  const plan: PlannedArtifact[] = [];
  const advisories: string[] = [];
  for (const preset of PRESET_CONFIGS) {
    for (const file of preset.legacy) {
      if (current.has(file))
        plan.push({
          kind: "error",
          path: file,
          message: `${file}: move its settings into ${preset.path} extending "${context.tools.presets[preset.path]}". Delete ${file}, then rerun antelopejs-sync.`,
        });
    }
  }
  for (const artifact of MANAGED_ARTIFACTS) {
    if (!artifact.profiles.includes(context.profile)) continue;
    if (artifact.path === CI_PATH && !context.managesCi) continue;
    if (artifact.path === AGENTS_SETUP && context.ci.template === "scaffold")
      continue;
    try {
      const desired = artifact.desired(current.get(artifact.path), context);
      const { content, notes } = desired;
      advisories.push(...(desired.advisories ?? []));
      const changed =
        current.get(artifact.path) !== content ||
        (artifact.mode !== undefined &&
          (artifact.mode & 0o111) !== 0 &&
          !executables.has(artifact.path));
      if (notes.length)
        plan.push({
          kind: "migrated",
          path: artifact.path,
          content,
          mode: artifact.mode,
          notes,
        });
      else if (changed)
        plan.push({
          kind: "write",
          path: artifact.path,
          content,
          mode: artifact.mode,
        });
      else plan.push({ kind: "unchanged", path: artifact.path });
    } catch (error) {
      plan.push({
        kind: "error",
        path: artifact.path,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  plan.push(...plannedDocs(context.docs));
  return { artifacts: plan, advisories };
}

function plannedDocs(docs: DocsPlan | undefined): PlannedArtifact[] {
  if (!docs) return [];
  return [
    ...docs.errors.map((message): PlannedArtifact => ({
      kind: "error",
      path: "README.md",
      message,
    })),
    ...docs.readmes.map(({ path, current, content }): PlannedArtifact =>
      current === content
        ? { kind: "unchanged", path }
        : { kind: "write", path, content, mode: undefined },
    ),
  ];
}

function repositorySnapshot(root: string) {
  const current = new Map<string, string>();
  const executables = new Set<string>();
  for (const file of [
    ...MANAGED_ARTIFACTS.map(({ path }) => path),
    ...PRESET_CONFIGS.flatMap(({ legacy }) => legacy),
  ]) {
    const path = join(root, file);
    if (existsSync(path)) {
      current.set(file, readFileSync(path, "utf8"));
      if (isExecutable(root, file)) executables.add(file);
    }
  }
  return { current, executables };
}

function linksTo(root: string, link: string, target: string): boolean {
  const path = join(root, link);
  return (
    lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true &&
    resolve(root, readlinkSync(path)) === join(root, target)
  );
}

/** A CLAUDE.md line that only points at AGENTS.md: an `@AGENTS.md` import or a link to it. */
const AGENTS_POINTER =
  /^(?:@?(?:\.\/)?AGENTS\.md|(?:See |Refer to )?\[AGENTS\.md\]\((?:\.\/)?AGENTS\.md\)(?: for .*)?\.?)$/iu;

/** The prose of CLAUDE.md that sync moves into AGENTS.md, without the lines that point at AGENTS.md. */
function claudeProse(
  root: string,
  current: ReadonlyMap<string, string>,
): string {
  if (
    linksTo(root, "CLAUDE.md", "AGENTS.md") ||
    linksTo(root, "AGENTS.md", "CLAUDE.md")
  )
    return "";
  return (current.get("CLAUDE.md") ?? "")
    .split(/\r?\n/u)
    .filter((line) => !AGENTS_POINTER.test(line.trim()))
    .join("\n")
    .trim();
}

function repositoryContext(
  root: string,
  current: ReadonlyMap<string, string>,
  profile: AgentsBlockContext["profile"],
): RepoContext {
  const manifest = parseManifest(current.get("package.json") ?? "{}");
  const lint = PRESET_CONFIGS[0];
  const desiredLint = current.get(lint.path) ?? lint.content;
  const manager = packageManager(manifest);
  return {
    profile,
    manager,
    versions: toolingVersions(),
    tools: repositoryTools(manifest),
    typeAware: /\btypeAware["']?\s*:\s*true\b/.test(desiredLint),
    nuxt: usesNuxt(root, manifest),
    claude: profile === "full" ? claudeProse(root, current) : "",
    suppressionBudget: adoptedBudget(root, current.get(SUPPRESSIONS_FILE)),
    managesCi: current.has(CI_PATH) || !hasChecksWorkflow(root),
    glossary: ["GLOSSARY.md", "docs/GLOSSARY.md"].find((file) =>
      existsSync(join(root, file)),
    ),
    verifySkills: verifySkillFolders(root),
    budgets: existsSync(join(root, BUDGETS_FILE)),
    docs:
      profile === "full" && current.has("package.json")
        ? planDocs(root, manager)
        : undefined,
    ci: {
      ...callerPlan(root, manifest),
      template: templateRole(root, profile),
    },
    captures: usesCaptures(root),
  };
}

function writeArtifacts(
  root: string,
  artifacts: Extract<PlannedArtifact, { kind: "write" | "migrated" }>[],
): void {
  for (const artifact of artifacts) {
    const path = join(root, artifact.path);
    mkdirSync(dirname(path), { recursive: true });
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
      unlinkSync(path);
    writeFileSync(path, artifact.content);
    if (artifact.mode !== undefined)
      makeExecutable(root, artifact.path, artifact.mode);
  }
}

function removeArtifacts(root: string, paths: readonly string[]): void {
  for (const path of paths) unlinkSync(join(root, path));
}

function repositoryNotices(root: string, context: RepoContext): string[] {
  const notices: string[] = [];
  if (
    context.profile === "full" &&
    !hasChecksWorkflow(root) &&
    existsSync(join(root, CI_PATH))
  )
    notices.push(MISSING_CHECKS_WORKFLOW);
  return notices;
}

/**
 * Under the template profile the agent layer, the writing skills, is synced only in the template source,
 * marked by the folder of a writing skill, because a scaffold ships without `.agents/`.
 */
export function syncRepository(
  root: string,
  options: {
    check?: boolean;
    profile?: AgentsBlockContext["profile"];
    /** Whether to load `.dependency-cruiser.cjs` and check its entry-only rules, true by default. No artifact depends on it. */
    loadsConfig?: boolean;
  } = {},
) {
  const profile = options.profile ?? "full";
  const { current, executables } = repositorySnapshot(root);
  const manifest = parseManifest(current.get("package.json") ?? "{}");
  const writing = planWritingSkills(root, profile);
  const actions = writing.actions;
  const context = repositoryContext(root, current, profile);
  const { integrationBranch } = context.ci.profile ?? {};
  const runtime = runtimeFileArtifacts(root, profile);
  const standalone = [
    ...runtime.artifacts,
    ...backendBoundaryArtifacts(root),
    ...renovateArtifacts(
      root,
      manifest,
      profile === "full" || isTemplateSource(root, profile),
    ),
    ...pnpmWorkspaceArtifacts(root, manifest, profile),
    ...releaseArtifacts(root),
    ...(profile === "full" ? nextSyncArtifacts(root, integrationBranch) : []),
    ...retiredWorkflowArtifacts(root, integrationBranch !== undefined),
    ...memberManifestArtifacts(root),
  ];
  const planned = planSync(current, executables, context);
  const synced = [...planned.artifacts, ...standalone];
  const plan = [
    ...synced,
    ...sharedRefArtifacts(root, new Set(synced.map(({ path }) => path))),
  ];
  const errors = plan
    .filter((artifact) => artifact.kind === "error")
    .map(({ message }) => message);
  const entryOnly = checkEntryOnlyConfiguration(root, options.loadsConfig);
  const coverage = checkTypecheckCoverage(root, Boolean(options.check));
  errors.push(
    ...entryOnly.errors,
    ...writing.errors,
    ...checkTimeoutCore(root),
  );
  errors.push(...coverage.errors);
  if (options.check) errors.push(...runtime.commit);
  const notes = plan.flatMap((artifact) =>
    artifact.kind === "migrated" ? artifact.notes : [],
  );
  (options.check ? errors : notes).push(...repositoryNotices(root, context));
  const writes = plan.filter(
    (artifact) => artifact.kind === "write" || artifact.kind === "migrated",
  );
  const removals = plan.flatMap((artifact) =>
    artifact.kind === "remove" ? [artifact.path] : [],
  );
  if (!options.check && !errors.length) {
    writeArtifacts(root, writes);
    removeArtifacts(root, removals);
    applyDocsSkillActions(root, actions);
  }
  const timeouts = checkTestTimeouts(root, Boolean(options.check));
  errors.push(...timeouts.errors);
  const templateDependencies = ["knip"];
  if (context.typeAware) templateDependencies.push("oxlint-tsgolint");
  const dependenciesAdded =
    profile === "full"
      ? addedDevDependencies(manifest, context.versions, context).length > 0
      : templateDependencies.some((name) => !manifest.devDependencies?.[name]);
  return {
    artifacts: plan,
    paths: errors.length
      ? []
      : [
          ...writes.map(({ path }) => path),
          ...removals,
          ...actions.map(({ path }) => path),
        ],
    removed: removals,
    errors,
    notes,
    advisories: [
      ...planned.advisories,
      ...entryOnly.advisories,
      ...coverage.advisories,
      ...timeouts.advisories,
      ...(options.check ? [] : runtime.commit),
    ],
    dependenciesAdded,
  };
}
