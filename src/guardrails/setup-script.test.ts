import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";

import { onPath } from "./helpers/shell.ts";
import { put, read } from "./helpers/test-repo.ts";
import { SETUP_SCRIPT } from "./templates.ts";

/** A `node` that answers the three `node -p` calls of the script: its own path, the `.nvmrc` major and the pin. */
const NODE = `#!/usr/bin/env bash
case "$2" in
  process.execPath) printf '%s/node\\n' "$(cd "$(dirname "$0")" && pwd)" ;;
  *versions*) echo 24 ;;
  *packageManager*) echo pnpm@10.0.0 ;;
esac
`;

/** A `corepack` whose plain `enable` succeeds, as where the Node bin directory is writable, and that logs every call. */
const COREPACK = `#!/usr/bin/env bash
echo "$*" >> "$HOME/corepack.log"
if [[ "$1" == enable && "$2" == --install-directory ]]; then
  printf '#!/usr/bin/env bash\\necho "shim pnpm $*"\\n' > "$3/pnpm"
  chmod +x "$3/pnpm"
fi
`;

/** The Node bin directory of the `.nvmrc` Node: the tools setup links, by name. */
const TOOLS = {
  node: NODE,
  npm: "#!/usr/bin/env bash\necho npm\n",
  npx: "#!/usr/bin/env bash\necho npx\n",
  corepack: COREPACK,
};

const WINDOWS = process.platform === "win32";

/** Where the script finds `tr`, `mkdir`, `ln` and `env`: on Windows, Git Bash's own `usr/bin`, which also holds its `bash.exe`. */
const SYSTEM_BIN = WINDOWS ? [dirname(onPath("tr"))] : ["/usr/bin", "/bin"];

/** The Node bin directory of a Node that ships no corepack, as Node 25 and later: its `npm` installs one under `~/.local`. */
const TOOLS_WITHOUT_COREPACK = {
  node: NODE,
  npm: `#!/usr/bin/env bash
echo "$*" >> "$HOME/npm.log"
cp "$HOME/corepack-package" "$HOME/.local/bin/corepack"
chmod +x "$HOME/.local/bin/corepack"
`,
  npx: "#!/usr/bin/env bash\necho npx\n",
};

/** Runs `.agents/setup` in a repository whose `.agents/setup.local` is `local` with `mode`, with only `tools` and the system tools on `PATH`, by path where its shebang runs, else with Git Bash. */
function runSetup(
  t: test.TestContext,
  local: string,
  mode: number,
  tools: Readonly<Record<string, string>> = TOOLS,
) {
  const root = mkdtempSync(join(tmpdir(), "antelope-setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const home = join(root, "home");
  const nodeBin = join(root, "node-bin");
  put(repo, ".agents/setup", SETUP_SCRIPT);
  put(repo, ".agents/setup.local", local);
  chmodSync(join(repo, ".agents/setup"), 0o755);
  chmodSync(join(repo, ".agents/setup.local"), mode);
  put(repo, ".nvmrc", "24\n");
  put(repo, "package.json", '{ "packageManager": "pnpm@10.0.0" }\n');
  for (const [name, body] of Object.entries(tools)) {
    put(nodeBin, name, body);
    chmodSync(join(nodeBin, name), 0o755);
  }
  put(home, "corepack-package", COREPACK);
  const env = { HOME: home, PATH: [nodeBin, ...SYSTEM_BIN].join(delimiter) };
  const result = WINDOWS
    ? spawnSync(join(dirname(onPath("tr")), "bash.exe"), [".agents/setup"], {
        cwd: repo,
        encoding: "utf8",
        env: { ...process.env, ...env },
      })
    : spawnSync(join(repo, ".agents/setup"), { encoding: "utf8", env });
  return { result, home, nodeBin };
}

test("setup links the .nvmrc Node's node, npm, npx and corepack into ~/.local/bin, installs through the corepack shim there even when a plain corepack enable works, then runs an executable .agents/setup.local, so a setup that leaves later shells on another Node, skips the home shim or ignores setup.local fails", (t) => {
  const { result, home, nodeBin } = runSetup(
    t,
    '#!/usr/bin/env bash\necho "local setup"\n',
    0o755,
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(
    result.stdout,
    "shim pnpm install --frozen-lockfile\nlocal setup\n",
  );
  const shims = join(home, ".local/bin");
  for (const name of Object.keys(TOOLS)) {
    if (WINDOWS) assert.equal(read(shims, name), read(nodeBin, name), name);
    else
      assert.equal(
        realpathSync(join(shims, name)),
        realpathSync(join(nodeBin, name)),
        name,
      );
  }
  assert.match(
    read(home, "corepack.log"),
    /^enable --install-directory \S*\.local[/\\]bin$/m,
  );
});

test("a .agents/setup.local that is not executable is not run, so a setup that runs any file of that name fails", (t) => {
  const { result } = runSetup(t, "echo local setup\n", 0o644);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "shim pnpm install --frozen-lockfile\n");
});

test("setup on a Node that ships no corepack installs it with npm into ~/.local and then the dependencies, where a setup that links and calls a corepack the Node lacks exits 127", (t) => {
  const { result, home } = runSetup(
    t,
    "echo local setup\n",
    0o644,
    TOOLS_WITHOUT_COREPACK,
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "shim pnpm install --frozen-lockfile\n");
  assert.match(
    read(home, "npm.log"),
    /^install --global --prefix \S*home[/\\]\.local .*corepack@/m,
  );
});
