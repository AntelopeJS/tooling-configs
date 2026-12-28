import assert from "node:assert/strict";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import test from "node:test";

import { AGENTS_BLOCK_START } from "./agents-block.ts";
import {
  managedPackage,
  parseManifest,
  PREPARE_INSTALL,
  toolingVersions,
} from "./package.ts";
import { syncRepository } from "./sync.ts";
import {
  onPath,
  runScript,
  SCRIPT_SHELLS,
  writeTool,
} from "./helpers/shell.ts";
import { bin, put, read, testRepo } from "./helpers/test-repo.ts";

const LEGACY =
  "- Explain non-obvious constraints and decisions in comments; avoid restating the code. Document public contracts with TSDoc.";

function readyRepo(t: Parameters<typeof testRepo>[0]): string {
  const root = testRepo(t);
  put(
    root,
    ".github/workflows/ci.yml",
    "jobs:\n  checks:\n    steps:\n      - run: pnpm run checks\n",
  );
  return root;
}

for (const shell of SCRIPT_SHELLS) {
  test(`${shell}: prepare is a silent no-op without git metadata, git, or lefthook, and installs only in a work tree`, (t) => {
    const root = readyRepo(t);
    const manifest = parseManifest(
      managedPackage(read(root, "package.json"), toolingVersions()),
    );
    const prepare = manifest.scripts?.prepare;
    assert.ok(prepare);
    const detached = join(root, "detached");
    mkdirSync(detached);
    const nodeOnly = join(root, "node-only");
    mkdirSync(nodeOnly);
    symlinkSync(process.execPath, join(nodeOnly, basename(process.execPath)));
    const invoke = (cwd: string, ...directories: string[]) =>
      runScript(
        prepare,
        cwd,
        [],
        {
          PATH: [...directories, nodeOnly].join(delimiter),
          GIT_CEILING_DIRECTORIES: root,
        },
        shell,
      );
    const git = onPath("git");
    const empty = invoke(detached);
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(empty.stdout + empty.stderr, "");
    const scripts = join(root, "stub-bin");
    mkdirSync(scripts);
    writeTool(
      scripts,
      "lefthook",
      'if (process.argv[2] !== "version") process.getBuiltinModule("node:fs").appendFileSync("installed", `${process.argv.slice(2).join(" ")}\\n`);',
    );
    const noGit = invoke(root, scripts);
    assert.equal(noGit.status, 0, noGit.stderr);
    assert.equal(noGit.stdout + noGit.stderr, "");
    assert.equal(existsSync(join(root, "installed")), false);
    const noRepo = invoke(detached, scripts, dirname(git));
    assert.equal(noRepo.status, 0, noRepo.stderr);
    assert.equal(noRepo.stdout + noRepo.stderr, "");
    assert.equal(existsSync(join(detached, "installed")), false);
    const gitOnly = join(root, "git-only");
    mkdirSync(gitOnly);
    symlinkSync(git, join(gitOnly, basename(git)));
    const noLefthook = invoke(root, gitOnly);
    assert.equal(noLefthook.status, 0, noLefthook.stderr);
    assert.equal(noLefthook.stdout + noLefthook.stderr, "");
    const installed = invoke(root, scripts, dirname(git));
    assert.equal(installed.status, 0, installed.stderr);
    assert.equal(read(root, "installed"), "install\n");
  });
}

test("prepare preserves a command mentioning lefthook and upgrades the previous managed install", (t) => {
  const root = readyRepo(t);
  put(
    root,
    "package.json",
    '{"scripts":{"prepare":"echo lefthook install"}}\n',
  );
  const mention = parseManifest(
    managedPackage(read(root, "package.json"), toolingVersions()),
  );
  assert.equal(
    mention.scripts?.prepare,
    `echo lefthook install && ${PREPARE_INSTALL}`,
  );
  put(
    root,
    "package.json",
    '{"scripts":{"prepare":"printf existing && pnpm exec lefthook install"}}\n',
  );
  const upgraded = parseManifest(
    managedPackage(read(root, "package.json"), toolingVersions()),
  );
  assert.equal(
    upgraded.scripts?.prepare,
    `printf existing && ${PREPARE_INSTALL}`,
  );
});

for (const [file, target, specifier] of [
  [
    ".oxlintrc.json",
    "oxlint.config.ts",
    "@antelopejs/tooling-configs/oxc/lint",
  ],
  [".oxfmtrc.json", "oxfmt.config.ts", "@antelopejs/tooling-configs/oxc/fmt"],
  ["knip.json", "knip.config.ts", "@antelopejs/tooling-configs/knip"],
  ["knip.jsonc", "knip.config.ts", "@antelopejs/tooling-configs/knip"],
  [".knip.json", "knip.config.ts", "@antelopejs/tooling-configs/knip"],
]) {
  test(`sync blocks ${file} before any write and explains the migration in normal and check mode`, (t) => {
    const root = readyRepo(t);
    put(root, file, "{}\n");
    const before = read(root, "package.json");
    for (const args of [[], ["--check"]]) {
      const result = bin(root, "sync", args);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.ok(result.stderr.includes(file), result.stderr);
      assert.ok(result.stderr.includes(target), result.stderr);
      assert.ok(result.stderr.includes(specifier), result.stderr);
      assert.match(result.stderr, /[Dd]elete.*rerun/);
      assert.equal(read(root, "package.json"), before);
      assert.equal(existsSync(join(root, "AGENTS.md")), false);
    }
  });
}

for (const [file, specifier] of [
  ["oxlint.config.ts", "@antelopejs/tooling-configs/oxc/lint"],
  ["oxfmt.config.ts", "@antelopejs/tooling-configs/oxc/fmt"],
  ["knip.config.ts", "@antelopejs/tooling-configs/knip"],
]) {
  test(`sync never replaces an unrecognized ${file}`, (t) => {
    const root = readyRepo(t);
    put(root, file, "export default { custom: true };\n");
    for (const args of [[], ["--check"]]) {
      const result = bin(root, "sync", args);
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(file), result.stderr);
      assert.ok(result.stderr.includes(specifier), result.stderr);
      assert.equal(read(root, file), "export default { custom: true };\n");
      assert.equal(existsSync(join(root, "lefthook.yml")), false);
    }
  });
}

test("lefthook merges managed commands without losing other commands, hooks, options, or key order", (t) => {
  const root = readyRepo(t);
  put(
    root,
    "lefthook.yml",
    "commit-msg:\n  commands:\n    subject:\n      run: check-subject {1}\npre-commit:\n  parallel: true\n  commands:\n    custom:\n      run: echo custom\npre-push:\n  commands:\n    integration:\n      run: npm test\n",
  );
  const first = bin(root, "sync");
  assert.equal(first.status, 0, first.stderr);
  const merged = read(root, "lefthook.yml");
  assert.match(merged, /run: check-subject \{1\}/);
  assert.match(merged, /parallel: true/);
  assert.match(merged, /run: echo custom/);
  assert.match(merged, /run: npm test/);
  assert.match(merged, /antelopejs-format:[\s\S]*antelopejs-lint:/);
  assert.ok(merged.indexOf("commit-msg:") < merged.indexOf("pre-commit:"));
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(read(root, "lefthook.yml"), merged);
});

test("sync writes the page length hook only while the repository opts in to the Docs standard, where a hook every repository gets blocks a page its CI accepts", (t) => {
  const root = readyRepo(t);
  const manifest = read(root, "package.json");
  const hook =
    /antelopejs-docs-length:\n {6}glob: "\*\.\{md,mdc\}"\n {6}run: npm exec -- antelopejs-check-docs-length \{staged_files\}\n/;
  assert.equal(bin(root, "sync").status, 0);
  assert.doesNotMatch(read(root, "lefthook.yml"), /docs-length/);
  put(
    root,
    "package.json",
    manifest.replace("{", '{"antelopeJs":{"docs":{"standard":true}},'),
  );
  assert.equal(bin(root, "sync").status, 0);
  assert.match(read(root, "lefthook.yml"), hook);
  put(root, "package.json", manifest);
  assert.equal(bin(root, "sync").status, 0);
  assert.doesNotMatch(read(root, "lefthook.yml"), /docs-length/);
});

test("sync removes the size, suppressions and typecheck hooks earlier releases wrote, keeps the repository's own, and drops a hook left empty", (t) => {
  const root = readyRepo(t);
  const legacy = (prePush: string) =>
    `pre-commit:\n  commands:\n    custom:\n      run: echo custom\n    antelopejs-size:\n      run: pnpm exec antelopejs-check-size --staged {staged_files}\n    antelopejs-suppressions:\n      run: pnpm exec antelopejs-suppressions --staged\npre-push:\n  commands:\n    antelopejs-typecheck:\n      run: pnpm run typecheck\n${prePush}`;
  put(root, "lefthook.yml", legacy(""));
  assert.equal(bin(root, "sync").status, 0);
  const alone = read(root, "lefthook.yml");
  assert.doesNotMatch(
    alone,
    /antelopejs-(size|suppressions|typecheck)|pre-push/,
  );
  assert.match(
    alone,
    /run: echo custom[\s\S]*antelopejs-format:[\s\S]*antelopejs-lint:/,
  );
  put(root, "lefthook.yml", legacy("    integration:\n      run: npm test\n"));
  assert.equal(bin(root, "sync").status, 0);
  const shared = read(root, "lefthook.yml");
  assert.doesNotMatch(shared, /antelopejs-typecheck/);
  assert.match(
    shared,
    /pre-push:\n  commands:\n    integration:\n      run: npm test\n/,
  );
});

test("sync migrates CLAUDE prose into handwritten AGENTS and removes only the exact legacy comment instruction", (t) => {
  const root = readyRepo(t);
  put(
    root,
    "AGENTS.md",
    `# Project\n\nKeep me.\n${LEGACY}\nA related instruction stays.\n`,
  );
  put(root, "CLAUDE.md", "# Additional guidance\n\nPreserve this contract.\n");
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  const agents = read(root, "AGENTS.md");
  assert.match(agents, /Keep me/);
  assert.match(agents, /A related instruction stays/);
  assert.doesNotMatch(agents, /Explain non-obvious constraints/);
  assert.ok(
    agents.indexOf("Preserve this contract") <
      agents.indexOf(AGENTS_BLOCK_START),
  );
  assert.equal(read(root, "CLAUDE.md"), "@AGENTS.md\n");
  assert.match(result.stdout, /Note:.*CLAUDE.md.*AGENTS.md/);
  assert.match(result.stdout, /Note:.*legacy.*AGENTS.md/);
  const second = bin(root, "sync");
  assert.equal(second.status, 0, second.stderr);
  assert.equal(read(root, "AGENTS.md"), agents);
  assert.doesNotMatch(second.stdout, /Note:/);
});

test("sync recognizes the consumer's single-line CLAUDE pointer without copying it", (t) => {
  const root = readyRepo(t);
  put(
    root,
    "CLAUDE.md",
    "See [AGENTS.md](./AGENTS.md) for code conventions and guidelines.\n",
  );
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(read(root, "CLAUDE.md"), "@AGENTS.md\n");
  assert.doesNotMatch(read(root, "AGENTS.md"), /See \[AGENTS.md\]/);
});

test("sync moves the prose of a CLAUDE.md that also imports AGENTS.md without the import, where a sync that moves the file whole makes AGENTS.md import itself", (t) => {
  const root = readyRepo(t);
  put(root, "CLAUDE.md", "@AGENTS.md\n\nPrefer small commits.\n");
  assert.equal(bin(root, "sync").status, 0);
  const agents = read(root, "AGENTS.md");
  assert.match(agents, /Prefer small commits/);
  assert.doesNotMatch(agents, /^@AGENTS\.md$/mu);
  assert.equal(read(root, "CLAUDE.md"), "@AGENTS.md\n");
});

test("missing checks CI is a note on sync and a failure on check; real run and reusable uses are accepted", (t) => {
  const root = testRepo(t, false);
  put(
    root,
    ".github/workflows/ci.yml",
    "jobs:\n  lint:\n    steps:\n      - run: pnpm lint\n",
  );
  const sync = bin(root, "sync");
  assert.equal(sync.status, 0, sync.stderr);
  assert.match(sync.stdout, /Note:.*workflow.*pnpm run checks/);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 1);
  assert.match(check.stderr, /workflow.*pnpm run checks/);
  put(
    root,
    ".github/workflows/ci.yaml",
    'jobs:\n  ci:\n    steps:\n      - run: echo "pnpm run checks"\n',
  );
  assert.equal(bin(root, "sync", ["--check"]).status, 1);
  for (const command of ["pnpm run checks", "pnpm checks"]) {
    put(
      root,
      ".github/workflows/ci.yaml",
      `jobs:\n  ci:\n    steps:\n      - run: |\n          pnpm install\n          ${command}\n`,
    );
    assert.equal(bin(root, "sync", ["--check"]).status, 0);
  }
  put(
    root,
    ".github/workflows/ci.yaml",
    "jobs:\n  ci:\n    uses: AntelopeJS/.github/.github/workflows/ci-node.yml@v2\n",
  );
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("type-aware configs install the matching tsgolint version and Nuxt gets its own default typecheck", (t) => {
  const root = readyRepo(t);
  put(root, "nuxt.config.ts", "export default {};\n");
  assert.equal(bin(root, "sync").status, 0);
  const manifest = parseManifest(read(root, "package.json"));
  assert.equal(manifest.scripts?.typecheck, "nuxi typecheck");
  const own = parseManifest(read(process.cwd(), "package.json"));
  assert.ok(own.devDependencies?.["oxlint-tsgolint"]);
  assert.equal(
    manifest.devDependencies?.["oxlint-tsgolint"],
    own.devDependencies?.["oxlint-tsgolint"],
  );
  const other = readyRepo(t);
  put(other, "package.json", '{"dependencies":{"nuxt":"^4.0.0"}}\n');
  assert.equal(bin(other, "sync").status, 0);
  assert.equal(
    parseManifest(read(other, "package.json")).scripts?.typecheck,
    "nuxi typecheck",
  );
});

test("self sync accepts source presets and runs source bins before a build", (t) => {
  const root = readyRepo(t);
  put(root, "package.json", '{"name":"@antelopejs/tooling-configs"}\n');
  put(
    root,
    "oxlint.config.ts",
    'import { antelopePreset } from "./src/oxc/lint.ts";\nexport default antelopePreset({ typeAware: false });\n',
  );
  const result = syncRepository(root);
  assert.ok(result.paths.includes("package.json"));
  assert.match(read(root, "oxlint.config.ts"), /typeAware: false/);
  const manifest = parseManifest(read(root, "package.json"));
  assert.equal(manifest.scripts?.checks, "node src/bin/checks.ts");
  assert.equal(
    manifest.scripts?.["sync:check"],
    "node src/bin/sync.ts --check",
  );
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("type-aware oxlint adds tsgolint for both generated and existing configs, but not when disabled", (t) => {
  for (const config of [
    undefined,
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default { options: { "typeAware": true } };\n',
  ]) {
    const root = readyRepo(t);
    if (config) put(root, "oxlint.config.ts", config);
    assert.equal(bin(root, "sync").status, 0);
    assert.match(
      parseManifest(read(root, "package.json")).devDependencies?.[
        "oxlint-tsgolint"
      ] ?? "",
      /\d+\.\d+\.\d+/,
    );
  }
  const root = readyRepo(t);
  put(
    root,
    "oxlint.config.ts",
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default { options: { typeAware: false } };\n',
  );
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(
    parseManifest(read(root, "package.json")).devDependencies?.[
      "oxlint-tsgolint"
    ],
    undefined,
  );
});

test("invalid hook mappings block the complete sync plan without losing files", (t) => {
  for (const content of [
    "not a mapping\n",
    "pre-commit:\n  commands: [one, two]\n",
    "pre-push: [broken\n",
  ]) {
    const root = readyRepo(t);
    put(root, "lefthook.yml", content);
    const before = read(root, "package.json");
    for (const args of [[], ["--check"]]) {
      const result = bin(root, "sync", args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /lefthook.yml/);
      assert.equal(read(root, "lefthook.yml"), content);
      assert.equal(read(root, "package.json"), before);
      assert.equal(existsSync(join(root, "AGENTS.md")), false);
    }
  }
});
