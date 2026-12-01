import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The files of one skill folder, keyed by path relative to the folder with `/` separators; `SKILL.md` is always there. */
export interface Skill {
  label: string;
  files: ReadonlyMap<string, string>;
}

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SKILL_FOLDERS = [".agents/skills", ".claude/skills"] as const;

/** Every `.md` file under a folder, keyed by path relative to it with `/` separators. */
function markdownFiles(folder: string, directory = ""): [string, string][] {
  return readdirSync(join(folder, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return markdownFiles(folder, path);
      return entry.name.endsWith(".md")
        ? [[path, readFileSync(join(folder, path), "utf8")]]
        : [];
    },
  );
}

/** The skill folders of the repository root under `.agents/skills` and `.claude/skills`, once per real path, with every `.md` file in each. */
export function shippedSkills(): Skill[] {
  const seen = new Set<string>();
  return SKILL_FOLDERS.flatMap((directory) =>
    readdirSync(join(REPO_ROOT, directory)).flatMap((name) => {
      const path = join(REPO_ROOT, directory, name);
      const real = realpathSync(path);
      if (seen.has(real) || !statSync(real).isDirectory()) return [];
      seen.add(real);
      return [
        {
          label: relative(REPO_ROOT, path).replaceAll("\\", "/"),
          files: new Map(markdownFiles(real)),
        },
      ];
    }),
  );
}
