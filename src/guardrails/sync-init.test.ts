import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import {
  conformance,
  deleteBranchOnMerge,
} from "../garden/checks/conformance.ts";
import type { CheckResult } from "../garden/types.ts";
import { fakeTools } from "./helpers/fake-tools.ts";
import { bareRepo, pushedWorld, workingTree } from "./helpers/init-repo.ts";
import { bin, put, read } from "./helpers/test-repo.ts";
import { ENABLE_BRANCH_CLEANUP } from "./init.ts";
import { parseManifest } from "./package.ts";

function subjects(result: CheckResult): string[] {
  assert.equal(result.kind, "findings");
  return result.kind === "findings"
    ? result.findings.map(({ subject }) => subject)
    : [];
}

function patches(calls: string[]): string[] {
  return calls.filter((call) => call.startsWith("gh") && /PATCH/.test(call));
}

test("the garden reports a bare repository's missing workflow, Renovate config and pack devDependency, so a clean result after --init is not an empty world", async (t) => {
  const root = bareRepo(t);
  const before = await conformance.run(pushedWorld(root, false).context());
  assert.deepEqual(subjects(before).toSorted(), [
    "ci-caller",
    "renovate-config",
    "tooling-configs",
  ]);
});

test("one --init run leaves a bare repository with no conformance finding and says the push reports verdict / verdict and ci / checks; a run that skips the devDependency, the ignore file or the gh write leaves one, and advice naming the inline verdict instead of verdict / verdict names a check a synced repository does not report", async (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(
    result.stdout,
    /^Commit and push to the default branch so verdict \/ verdict and ci \/ checks are reported\.$/m,
  );
  assert.match(read(root, ".github/workflows/ci.yml"), /^ {2}verdict:$/m);
  const api = pushedWorld(root, tools.patched());
  assert.deepEqual(subjects(await conformance.run(api.context())), []);
  assert.deepEqual(subjects(await deleteBranchOnMerge.run(api.context())), []);
  assert.equal(read(root, ".gitignore"), "node_modules\n");
  assert.deepEqual(patches(tools.calls()), [ENABLE_BRANCH_CLEANUP]);
});

test("the last install of --init sees every tool the synced scripts and hooks call, where an init that skips the second install or leaves oxfmt undeclared breaks `pnpm install --frozen-lockfile` or `format`", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  assert.equal(bin(root, "sync", ["--init"], tools.env).status, 0);
  const last = tools.installs().at(-1) ?? [];
  for (const tool of [
    "@antelopejs/tooling-configs",
    "oxlint",
    "oxlint-tsgolint",
    "oxfmt",
    "knip",
    "lefthook",
  ])
    assert.ok(last.includes(tool), `${tool} is missing from ${last}`);
});

test("--init leaves package.json passing `oxfmt --check` and names it once, where an init that leaves the appended keys unsorted fails the repository's format:check and one that prints each writer's path lists it twice", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const check = spawnSync(
    process.execPath,
    [join(root, "node_modules/oxfmt/bin/oxfmt"), "--check", "package.json"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(result.stdout.split("Updated: package.json").length - 1, 1);
});

test("--init still turns delete_branch_on_merge on and exits 1 when an install fails, where an init that skips gh after a failure leaves the setting off", (t) => {
  for (const failingInstall of [1, 2]) {
    const root = bareRepo(t);
    const tools = fakeTools(t, { failingInstall });
    const result = bin(root, "sync", ["--init"], tools.env);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /ERR_PNPM_IGNORED_BUILDS/);
    assert.match(result.stderr, /rerun antelopejs-sync --init/);
    assert.deepEqual(patches(tools.calls()), [ENABLE_BRANCH_CLEANUP]);
    assert.equal(tools.patched(), true);
  }
});

test("--init tells the user to rerun itself when sync reports an error, where an init that repeats sync's advice sends them to plain sync and never reaches the second install or gh", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  put(root, "renovate.json", '{"extends":["config:recommended"]}\n');
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /rerun antelopejs-sync --init/);
  assert.deepEqual(patches(tools.calls()), [ENABLE_BRANCH_CLEANUP]);
  assert.equal(tools.installs().length, 1);
});

test("--init reports an oxfmt that cannot load its config and asks for a rerun, where an init that ignores oxfmt's exit leaves package.json unsorted and format:check red", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  put(
    root,
    "oxfmt.config.ts",
    'import { antelopeFmtPreset } from "@antelopejs/tooling-configs/oxc/fmt";\nimport "./missing.ts";\nexport default antelopeFmtPreset();\n',
  );
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /oxfmt failed/);
  assert.match(result.stderr, /rerun antelopejs-sync --init/);
});

test("--init finishes when the repository's oxfmt config ignores package.json, where an init that formats the file by name fails on every rerun", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  put(
    root,
    "oxfmt.config.ts",
    'import { antelopeFmtPreset } from "@antelopejs/tooling-configs/oxc/fmt";\nexport default antelopeFmtPreset({ ignorePatterns: ["package.json"] });\n',
  );
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

test("--init names package.json when only its oxfmt pass rewrites it, where an init that formats silently prints 'in sync' over a changed file", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  assert.equal(bin(root, "sync", ["--init"], tools.env).status, 0);
  const manifest = parseManifest(read(root, "package.json"));
  const { packageManager: pinned, ...rest } = manifest;
  put(
    root,
    "package.json",
    `${JSON.stringify({ packageManager: pinned, ...rest }, null, 2)}\n`,
  );
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^Updated: package\.json$/m);
});

test("--init with an unsupported package manager fails before it writes, where an init that checks it after the bootstrap leaves a half-onboarded repository", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  put(
    root,
    "package.json",
    '{\n  "name": "bare",\n  "packageManager": "deno@2"\n}\n',
  );
  const before = workingTree(root);
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unsupported package manager deno/);
  assert.deepEqual(workingTree(root), before);
});

test("a second --init run changes no file and makes no second PATCH, where a run that writes without reading delete_branch_on_merge patches twice", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  assert.equal(bin(root, "sync", ["--init"], tools.env).status, 0);
  const first = workingTree(root);
  const second = bin(root, "sync", ["--init"], tools.env);
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.deepEqual(workingTree(root), first);
  assert.equal(patches(tools.calls()).length, 1);
});

test("--init appends node_modules to an existing .gitignore and keeps the devDependencies it already declares, where an init that rewrites either loses the repository's own lines", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  put(root, ".gitignore", "dist");
  put(
    root,
    "package.json",
    '{\n  "name": "onboarded",\n  "type": "module",\n  "packageManager": "pnpm@10.20.0",\n  "devDependencies": {\n    "oxfmt": "^0.66.0",\n    "zod": "^4.0.0"\n  }\n}\n',
  );
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(read(root, ".gitignore"), "dist\nnode_modules\n");
  const declared = parseManifest(read(root, "package.json")).devDependencies;
  assert.equal(declared?.oxfmt, "^0.66.0");
  assert.equal(declared?.zod, "^4.0.0");
  assert.ok(declared?.["@antelopejs/tooling-configs"]);
});

test("--init prints the PATCH command and exits 1 after the file work when gh refuses, where an init that ignores the refusal exits 0", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t, { refusesPatch: true });
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /delete_branch_on_merge is not on/);
  assert.ok(result.stderr.includes(ENABLE_BRANCH_CLEANUP), result.stderr);
  assert.equal(result.stderr.trimEnd().split("\n").length, 1);
  assert.ok(existsSync(join(root, ".github/workflows/ci.yml")));
  assert.ok(
    parseManifest(read(root, "package.json")).devDependencies?.[
      "@antelopejs/tooling-configs"
    ],
  );
  assert.equal(tools.patched(), false);
});

test("--init rejects --check and --profile template before it touches the repository, where an init that ignores them runs a full sync", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  const before = workingTree(root);
  for (const flags of [["--check"], ["--profile", "template"]]) {
    const result = bin(root, "sync", ["--init", ...flags], tools.env);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--init .* cannot be combined/);
  }
  assert.deepEqual(workingTree(root), before);
  assert.deepEqual(tools.calls(), []);
});

test("--init names docs-typescript-project for the docs files whose TypeScript fences the docs check typechecks, where an init that stays silent leaves the first docs check red on fences the root tsconfig cannot resolve", (t) => {
  const root = bareRepo(t);
  const tools = fakeTools(t);
  put(
    root,
    ".github/workflows/ci.yml",
    "name: ci\non:\n  pull_request:\njobs:\n  ci:\n    uses: AntelopeJS/.github/.github/workflows/ci-node.yml@v1\n",
  );
  put(
    root,
    "README.md",
    '# onboarded\n\n```ts\nimport { value } from "onboarded";\n```\n',
  );
  put(root, "docs/guide.md", "# Guide\n\n```ts fragment\nvalue;\n```\n");
  put(root, "docs/api.md", "# API\n\n<!-- docs-api: ../src/index.ts -->\n");
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(read(root, ".github/workflows/ci.yml"), /docs-files:/);
  const note = result.stdout
    .split("\n")
    .filter((line) => line.includes("docs-typescript-project"));
  assert.equal(note.length, 1, result.stdout);
  assert.ok(note[0].includes("README.md"), note[0]);
  assert.ok(note[0].includes("docs/api.md"), note[0]);
  assert.ok(!note[0].includes("docs/guide.md"), note[0]);
  put(
    root,
    ".github/workflows/ci.yml",
    read(root, ".github/workflows/ci.yml").replace(
      "      docs-files: |",
      "      docs-typescript-project: tsconfig.json\n      docs-files: |",
    ),
  );
  const rerun = bin(root, "sync", ["--init"], tools.env);
  assert.equal(rerun.status, 0, rerun.stderr + rerun.stdout);
  assert.doesNotMatch(rerun.stdout, /docs-typescript-project/);
});

const MEMBER_MANIFEST = {
  name: "member",
  type: "module",
  scripts: { lint: "oxlint", "lint:fix": "oxlint --fix && oxfmt ." },
  devDependencies: {
    "@antelopejs/tooling-configs": "^0.4.0",
    oxfmt: "^0.66.0",
    oxlint: "1.81.0",
  },
};

const MEMBER_LINT_CONFIG = `import { antelopePreset } from "@antelopejs/tooling-configs/oxc/lint";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [antelopePreset()],
  options: { typeAware: true, maxWarnings: 0 },
  rules: { "eslint/no-console": "error" },
});
`;

/** A pnpm workspace whose `member` package pins older pack and oxfmt ranges and sets root-only oxlint options in its own config. */
function workspaceRepo(t: TestContext): string {
  const root = bareRepo(t);
  put(root, "pnpm-workspace.yaml", "packages:\n  - member\n");
  put(
    root,
    "member/package.json",
    `${JSON.stringify(MEMBER_MANIFEST, null, 2)}\n`,
  );
  put(root, "member/oxlint.config.ts", MEMBER_LINT_CONFIG);
  put(root, "member/src/index.ts", "export const value = 1;\n");
  return root;
}

test("--init on a workspace leaves root oxlint loading the member's config and the member on the root's tool ranges, where an init that keeps the member's options fails root oxlint and one that keeps its ranges installs the pack twice", (t) => {
  const root = workspaceRepo(t);
  const tools = fakeTools(t);
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const lint = spawnSync(
    process.execPath,
    [join(root, "node_modules/oxlint/bin/oxlint"), "-f", "json"],
    { cwd: root, encoding: "utf8" },
  );
  assert.doesNotMatch(lint.stdout + lint.stderr, /only supported in the root/);
  const rootDeclared = parseManifest(
    read(root, "package.json"),
  ).devDependencies;
  const member = parseManifest(read(root, "member/package.json"));
  for (const name of ["@antelopejs/tooling-configs", "oxfmt", "oxlint"])
    assert.equal(member.devDependencies?.[name], rootDeclared?.[name], name);
  assert.match(result.stdout, /^Updated: member\/oxlint\.config\.ts$/m);
});

test("--init moves a member's oxlint options to flags on the member's oxlint scripts, where an init that only deletes them drops type-aware rules and the warning limit from the member's own lint", (t) => {
  const root = workspaceRepo(t);
  const tools = fakeTools(t);
  assert.equal(bin(root, "sync", ["--init"], tools.env).status, 0);
  assert.deepEqual(parseManifest(read(root, "member/package.json")).scripts, {
    lint: "oxlint --type-aware --max-warnings=0",
    "lint:fix": "oxlint --type-aware --max-warnings=0 --fix && oxfmt .",
  });
  assert.equal(
    read(root, "member/oxlint.config.ts"),
    MEMBER_LINT_CONFIG.replace(
      "  options: { typeAware: true, maxWarnings: 0 },\n",
      "",
    ),
  );
});

test("--init leaves a member config whose only key was options formatted and flags each oxlint command of a script on its own, where an init that leaves an empty multi-line object fails format:check and one that checks flags per script drops --type-aware from the second command", (t) => {
  const root = workspaceRepo(t);
  const tools = fakeTools(t);
  put(
    root,
    "member/oxlint.config.ts",
    'import { defineConfig } from "oxlint";\n\nexport default defineConfig({\n  options: { typeAware: true },\n});\n',
  );
  put(
    root,
    "member/package.json",
    `${JSON.stringify({ ...MEMBER_MANIFEST, scripts: { lint: "oxlint --type-aware src && oxlint test" } }, null, 2)}\n`,
  );
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const check = spawnSync(
    process.execPath,
    [
      join(root, "node_modules/oxfmt/bin/oxfmt"),
      "--check",
      "member/oxlint.config.ts",
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(
    parseManifest(read(root, "member/package.json")).scripts?.lint,
    "oxlint --type-aware src && oxlint --type-aware test",
  );
});

test("--init stops before installing when a member's oxlint option has no command-line flag, where an init that drops it silently changes what the member's lint enforces", (t) => {
  const root = workspaceRepo(t);
  const tools = fakeTools(t);
  put(
    root,
    "member/oxlint.config.ts",
    "export default { options: { respectEslintDisableDirectives: true } };\n",
  );
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /member\/oxlint\.config\.ts/);
  assert.match(result.stderr, /respectEslintDisableDirectives/);
  assert.deepEqual(tools.installs(), []);
});

test("--init without a package.json fails and writes nothing, where an init that creates one hides a wrong directory", (t) => {
  const root = bareRepo(t);
  rmSync(join(root, "package.json"));
  const tools = fakeTools(t);
  const result = bin(root, "sync", ["--init"], tools.env);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /package\.json is missing/);
  assert.equal(existsSync(join(root, "package.json")), false);
  assert.equal(existsSync(join(root, ".gitignore")), false);
});
