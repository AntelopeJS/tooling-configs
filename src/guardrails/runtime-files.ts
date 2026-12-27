import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { AgentsBlockContext } from "./agents-block.ts";
import type { PlannedArtifact } from "./sync.ts";

const IGNORE_FILE = ".gitignore";

/** The file whose presence marks a repository as an AntelopeJS project, which the runtime writes files into on its first run. */
const PROJECT_CONFIG = "antelope.config.ts";

/** What the AntelopeJS runtime writes on its first run into a project that does not hold it yet. */
interface RuntimeFile {
  /** The path as `.gitignore` lists it; a trailing `/` names a folder. */
  path: string;
  /** A path inside the file or folder, to ask git whether `.gitignore` leaves it out. */
  probe: string;
  /** What sync does for one that is neither tracked nor ignored: write the ignore entry, or only report it because the project must commit it. */
  fix: "ignore" | "commit";
}

const RUNTIME_FILES: readonly RuntimeFile[] = [
  { path: "antelope-lock/", probe: "antelope-lock/lock.json", fix: "commit" },
  { path: ".mcp.json", probe: ".mcp.json", fix: "ignore" },
  {
    path: ".codex/config.toml",
    probe: ".codex/config.toml",
    fix: "ignore",
  },
];

function tracked(root: string, path: string): boolean {
  return (
    execFileSync("git", ["ls-files", "-z", "--", path], {
      cwd: root,
      encoding: "utf8",
    }) !== ""
  );
}

function ignored(root: string, probe: string): boolean {
  return (
    spawnSync("git", ["check-ignore", "-q", "--", probe], {
      cwd: root,
      stdio: "ignore",
    }).status === 0
  );
}

/** The files of `RUNTIME_FILES` the repository at `root` neither tracks nor ignores, so a first run leaves them untracked in the work tree. */
function loose(root: string): RuntimeFile[] {
  return RUNTIME_FILES.filter(
    ({ path, probe }) => !tracked(root, path) && !ignored(root, probe),
  );
}

/** Whether a run has written a file at `path` that git does not track. */
function written(root: string, path: string): boolean {
  return (
    execFileSync("git", ["ls-files", "-z", "--others", "--", path], {
      cwd: root,
      encoding: "utf8",
    }) !== ""
  );
}

/** Whether the repository at `root` has a commit, so a file it does not track is one the project left out of its history. */
function hasCommit(root: string): boolean {
  return (
    spawnSync("git", ["rev-parse", "--verify", "-q", "HEAD"], {
      cwd: root,
      stdio: "ignore",
    }).status === 0
  );
}

/** `text` with a line break after it when it lacks one. */
function terminated(text: string): string {
  return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}

/** What sync plans for the runtime's first-run files: the `.gitignore` write, and what only the project can commit. */
interface RuntimeFilePlan {
  artifacts: PlannedArtifact[];
  commit: string[];
}

/**
 * The template profile's answer to the files the runtime writes on a project's first run (`antelope-lock/`, `.mcp.json`,
 * `.codex/config.toml`), so a first boot leaves the work tree clean: in a template whose root holds `antelope.config.ts`,
 * sync adds `.mcp.json` and `.codex/config.toml` to `.gitignore` when the repository neither tracks nor ignores them. `antelope-lock/`
 * belongs in the repository beside `antelope.config.ts`, so sync only names it in `commit` while a run has written it and it is
 * neither tracked nor ignored, and only once the repository has a commit: a fresh scaffold has nothing tracked before its
 * first commit, and a project whose modules are all local never gets the folder. The full profile and a repository without `antelope.config.ts` are left alone.
 */
export function runtimeFileArtifacts(
  root: string,
  profile: AgentsBlockContext["profile"],
): RuntimeFilePlan {
  if (profile !== "template" || !existsSync(join(root, PROJECT_CONFIG)))
    return { artifacts: [], commit: [] };
  const missing = loose(root);
  const ignores = missing.filter(({ fix }) => fix === "ignore");
  const commit = (hasCommit(root) ? missing : [])
    .filter(({ path, fix }) => fix === "commit" && written(root, path))
    .map(
      ({ path }) =>
        `${path} is written by the AntelopeJS runtime on first run and is neither committed nor ignored: commit it (core says commit antelope-lock/ with antelope.config.ts) or add it to ${IGNORE_FILE}`,
    );
  if (!ignores.length) return { artifacts: [], commit };
  const current = existsSync(join(root, IGNORE_FILE))
    ? readFileSync(join(root, IGNORE_FILE), "utf8")
    : "";
  return {
    artifacts: [
      {
        kind: "migrated",
        path: IGNORE_FILE,
        content: `${terminated(current)}${ignores.map(({ path }) => `${path}\n`).join("")}`,
        mode: undefined,
        notes: ignores.map(
          ({ path }) =>
            `${path} is written by the AntelopeJS runtime on first run and is neither committed nor ignored; sync adds it to ${IGNORE_FILE}`,
        ),
      },
    ],
    commit,
  };
}
