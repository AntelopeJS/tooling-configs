import { isMap, parseDocument } from "yaml";

import {
  execCommand,
  type PackageManager,
  type repositoryTools,
} from "./package.ts";

/** A preset config file `antelopejs-sync` writes once and then leaves to the repository. */
interface PresetConfig {
  path: keyof ReturnType<typeof repositoryTools>["presets"];
  legacy: string[];
  specifier: string;
  content: string;
  /** Earlier templates, replaced as they stand. */
  previous?: string[];
}

export const PRESET_CONFIGS = [
  {
    path: "oxlint.config.ts",
    legacy: [".oxlintrc.json"],
    specifier: "@antelopejs/tooling-configs/oxc/lint",
    content:
      'import { defineConfig } from "oxlint";\nimport {\n  ANTELOPE_IGNORE_PATTERNS,\n  antelopePreset,\n} from "@antelopejs/tooling-configs/oxc/lint";\n\nexport default defineConfig({\n  extends: [antelopePreset()],\n  ignorePatterns: ANTELOPE_IGNORE_PATTERNS,\n  options: { typeAware: true },\n});\n',
    previous: [
      'import { defineConfig } from "oxlint";\nimport { antelopePreset } from "@antelopejs/tooling-configs/oxc/lint";\n\nexport default defineConfig({\n  extends: [antelopePreset()],\n  options: { typeAware: true },\n});\n',
    ],
  },
  {
    path: "oxfmt.config.ts",
    legacy: [".oxfmtrc.json"],
    specifier: "@antelopejs/tooling-configs/oxc/fmt",
    content:
      'import { antelopeFmtPreset } from "@antelopejs/tooling-configs/oxc/fmt";\n\nexport default antelopeFmtPreset();\n',
  },
  {
    path: "knip.config.ts",
    legacy: ["knip.json", "knip.jsonc", ".knip.json"],
    specifier: "@antelopejs/tooling-configs/knip",
    content:
      'import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";\n\nexport default antelopeKnipConfig();\n',
  },
] satisfies PresetConfig[];

export function presetConfig(
  current: string | undefined,
  preset: PresetConfig,
  tools: ReturnType<typeof repositoryTools>,
): string {
  const target = tools.presets[preset.path];
  const specifier = target.replaceAll("/", "\\/").replaceAll(".", "\\.");
  const imported = new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*)["']${specifier}["']`,
  );
  const fresh = preset.content.replace(preset.specifier, target);
  if (
    current === undefined ||
    preset.previous?.some(
      (previous) => previous.replace(preset.specifier, target) === current,
    )
  )
    return fresh;
  if (imported.test(current)) return current;
  const importLine = preset.content
    .split("\n")
    .filter((line) => line.includes(preset.specifier))
    .join("\n")
    .replace(preset.specifier, target);
  throw new Error(
    `${preset.path} does not import its preset. Add \`${importLine}\` and extend that preset, then rerun antelopejs-sync. The file was not replaced.`,
  );
}

/** Commands earlier pack releases wrote into `lefthook.yml`; CI runs their checks now, so sync removes them. */
const RETIRED_HOOK_COMMANDS = [
  ["pre-commit", "antelopejs-ratchet"],
  ["pre-commit", "antelopejs-size"],
  ["pre-commit", "antelopejs-suppressions"],
  ["pre-push", "antelopejs-typecheck"],
] as const;

/** The hook command that counts the words of the staged pages. */
const DOCS_LENGTH_HOOK = "antelopejs-docs-length";

/** Merges the pack's commit hook, which formats and lints the staged files and, in a repository on the Docs standard, counts the words of the staged pages, into `current`. */
export function lefthook(
  current: string | undefined,
  manager: PackageManager,
  tools: ReturnType<typeof repositoryTools>,
): string {
  const exec = execCommand(manager);
  const document = parseDocument(current ?? "{}\n");
  if (document.errors.length)
    throw new Error(
      `lefthook.yml: ${document.errors.map(({ message }) => message).join("; ")}`,
    );
  if (!isMap(document.contents))
    throw new Error(
      "lefthook.yml must contain a YAML mapping. Merge the guardrail hooks manually and rerun antelopejs-sync.",
    );
  if (current === undefined) document.contents.flow = false;
  const glob = "*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,vue}";
  const hooks = {
    "pre-commit": {
      "antelopejs-format": {
        run: `${exec} oxfmt --no-error-on-unmatched-pattern {staged_files}`,
        stage_fixed: true,
      },
      "antelopejs-lint": {
        glob,
        run: `${tools.lintHook} {staged_files}`,
      },
      ...(tools.docsLengthHook && {
        [DOCS_LENGTH_HOOK]: {
          glob: "*.{md,mdc}",
          run: `${tools.docsLengthHook} {staged_files}`,
        },
      }),
    },
  };
  const removed = tools.docsLengthHook
    ? RETIRED_HOOK_COMMANDS
    : [...RETIRED_HOOK_COMMANDS, ["pre-commit", DOCS_LENGTH_HOOK]];
  for (const [hook, key] of removed) {
    const commands = document.getIn([hook, "commands"]);
    if (!isMap(commands) || !commands.delete(key)) continue;
    if (commands.items.length === 0) document.deleteIn([hook, "commands"]);
    const rest = document.getIn([hook]);
    if (isMap(rest) && rest.items.length === 0) document.deleteIn([hook]);
  }
  for (const [hook, commands] of Object.entries(hooks)) {
    for (const path of [[hook], [hook, "commands"]]) {
      if (!document.hasIn(path)) document.setIn(path, document.createNode({}));
      if (!isMap(document.getIn(path)))
        throw new Error(
          `lefthook.yml: ${path.join(".")} must be a mapping. Preserve the existing hook and merge its commands before rerunning antelopejs-sync.`,
        );
    }
    for (const [key, command] of Object.entries(commands))
      document.setIn([hook, "commands", key], document.createNode(command));
  }
  return document.toString({ lineWidth: 0 });
}

/**
 * `.agents/setup`: installs the `.nvmrc` Node major through fnm or nvm, links its `node`, `npm`, `npx` and `corepack`
 * into `~/.local/bin`, where npm installs corepack for a Node that ships none, with the package manager's corepack shim, so a later shell of an orb, which keeps files under `~`
 * but not what setup exports, runs that Node, then installs the dependencies and runs an executable
 * `.agents/setup.local`, the repository's own setup, which sync never writes.
 */
export const SETUP_SCRIPT = `#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$BASH_SOURCE")/.."
export CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
major="$(tr -d 'v[:space:]' < .nvmrc)"
if [[ "$(node -p 'process.versions.node.split(".")[0]')" != "$major" ]]; then
  if command -v fnm >/dev/null 2>&1; then
    eval "$(fnm env --shell bash)"
    fnm install "$major"
    fnm use "$major"
  else
    export NVM_DIR="\${NVM_DIR:-$HOME/.nvm}"
    if [[ ! -s "$NVM_DIR/nvm.sh" ]]; then
      git clone --quiet --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$NVM_DIR"
    fi
    source "$NVM_DIR/nvm.sh" --no-use
    nvm install "$major"
    nvm use "$major"
  fi
fi
node_bin="$(dirname "$(node -p process.execPath)")"
shims="$HOME/.local/bin"
mkdir -p "$shims"
for t in node npm npx; do ln -sfn "$node_bin/$t" "$shims/$t"; done
export PATH="$shims:$PATH"
if [[ -x "$node_bin/corepack" ]]; then
  ln -sfn "$node_bin/corepack" "$shims/corepack"
else
  rm -f "$shims/corepack"
  npm install --global --prefix "$HOME/.local" --no-audit --no-fund corepack@latest
fi
pin="$(node -p 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8")).packageManager || "pnpm"')"
manager="\${pin%%@*}"
corepack enable --install-directory "$shims"
if [[ "$pin" == *@* ]]; then
  corepack prepare "$pin" --activate
fi
case "$manager" in
  pnpm) pnpm install --frozen-lockfile ;;
  yarn) YARN_ENABLE_IMMUTABLE_INSTALLS=true yarn install --frozen-lockfile ;;
  npm) npm ci ;;
  bun) bun install --frozen-lockfile ;;
  *) printf 'Unsupported package manager %s\\n' "$manager" >&2; exit 1 ;;
esac
if [[ -x .agents/setup.local ]]; then
  .agents/setup.local
fi
`;
