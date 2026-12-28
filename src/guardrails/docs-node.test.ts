import assert from "node:assert/strict";
import test from "node:test";

import {
  bin,
  formatCheck,
  linkOxlint,
  put,
  read,
  testRepo,
} from "./helpers/test-repo.ts";

const START = "<!-- antelopejs-docs-node:start -->";
const END = "<!-- antelopejs-docs-node:end -->";
const BLOCK = `${START}\n\nThis package requires Node.js \`>=24.3.0\`.\n${END}`;

interface FixtureManifest {
  name: string;
  type: string;
  packageManager: string;
  engines?: { node: string };
  antelopeJs?: { docs: { standard: boolean } };
}

function repo(
  t: test.TestContext,
  options: { standard?: boolean; engines?: string | null } = {},
): string {
  const standard = options.standard ?? true;
  const engines = options.engines === undefined ? ">=24.3.0" : options.engines;
  const root = testRepo(t);
  linkOxlint(root);
  put(
    root,
    "oxlint.config.ts",
    'import type {} from "@antelopejs/tooling-configs/oxc/lint";\nexport default {};\n',
  );
  const manifest: FixtureManifest = {
    name: "fixture",
    type: "module",
    packageManager: "npm@11.0.0",
  };
  if (engines !== null) manifest.engines = { node: engines };
  if (standard) manifest.antelopeJs = { docs: { standard: true } };
  put(root, "package.json", JSON.stringify(manifest));
  return root;
}

test("sync adds a Requirements section with the generated Node block from engines", (t) => {
  const root = repo(t);
  put(root, "README.md", "# Fixture\n\nIntro.\n");
  const result = bin(root, "sync");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    read(root, "README.md"),
    `# Fixture\n\nIntro.\n\n## Requirements\n\n${BLOCK}\n`,
  );
});

test("sync rewrites a stale block in place and --check reports it as drift", (t) => {
  const root = repo(t);
  put(
    root,
    "README.md",
    `# Fixture\n\n${START}\nThis package requires Node.js \`>=20\`.\n${END}\n\nMore.\n`,
  );
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 1);
  assert.match(check.stdout, /Drift: README\.md; run antelopejs-sync\n/);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(read(root, "README.md"), `# Fixture\n\n${BLOCK}\n\nMore.\n`);
  assert.equal(
    bin(root, "sync", ["--check"]).stdout,
    "Guardrails are in sync.\n",
  );
});

test("sync places the block under an existing Requirements heading", (t) => {
  const root = repo(t);
  put(
    root,
    "README.md",
    "# Fixture\n\n## Requirements\n\n## Usage\n\nRun it.\n",
  );
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(
    read(root, "README.md"),
    `# Fixture\n\n## Requirements\n\n${BLOCK}\n\n## Usage\n\nRun it.\n`,
  );
});

test("sync leaves the README alone without the opt-in and without a README, and without engines states the range it writes", (t) => {
  const plain = repo(t, { standard: false });
  put(plain, "README.md", "# Fixture\n");
  assert.equal(bin(plain, "sync").status, 0);
  assert.equal(read(plain, "README.md"), "# Fixture\n");
  const noEngines = repo(t, { engines: null });
  put(noEngines, "README.md", "# Fixture\n");
  assert.equal(bin(noEngines, "sync").status, 0);
  assert.match(
    read(noEngines, "README.md"),
    /This package requires Node\.js `>=24`\./,
  );
  const noReadme = repo(t);
  assert.equal(bin(noReadme, "sync").status, 0);
  assert.equal(
    bin(noReadme, "sync", ["--check"]).stdout,
    "Guardrails are in sync.\n",
  );
});

test("the generated Node block is unchanged by oxfmt and sync --check passes on the formatted README", (t) => {
  const root = repo(t);
  put(root, "README.md", "# Fixture\n\nIntro.\n");
  assert.equal(bin(root, "sync").status, 0);
  const check = formatCheck(root, ["README.md"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.equal(
    read(root, "README.md"),
    `# Fixture\n\nIntro.\n\n## Requirements\n\n${BLOCK}\n`,
  );
  assert.equal(
    bin(root, "sync", ["--check"]).stdout,
    "Guardrails are in sync.\n",
  );
});

test("the unformatted block of earlier packs is rewritten to the formatted shape", (t) => {
  const root = repo(t);
  put(
    root,
    "README.md",
    `# Fixture\n\n${START}\nThis package requires Node.js \`>=24.3.0\`.\n${END}\n`,
  );
  assert.equal(bin(root, "sync", ["--check"]).status, 1);
  assert.equal(bin(root, "sync").status, 0);
  assert.equal(formatCheck(root, ["README.md"]).status, 0);
});

test("an orphan Node start marker above a valid pair fails sync and the README stays, where a placement that pairs the first start with the first end deletes the prose between them", (t) => {
  const root = repo(t);
  const readme = `# Fixture\n\n${START}\n\nKeep me.\n\n${BLOCK}\n`;
  put(root, "README.md", readme);
  const result = bin(root, "sync");
  assert.equal(result.status, 1);
  assert.match(
    result.stdout + result.stderr,
    /README\.md: invalid antelopejs-docs-node markers/u,
  );
  assert.equal(read(root, "README.md"), readme);
});

test("one sync settles a package with an @antelopejs dependency and no README, where a plan that skips the Node block of the README it creates leaves drift", (t) => {
  const root = repo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      ...JSON.parse(read(root, "package.json")),
      peerDependencies: { "@antelopejs/interface-core": ">=0.2.4 <1.0.0" },
    }),
  );
  bin(root, "sync");
  assert.ok(
    read(root, "README.md").startsWith(
      `## Requirements\n\n${BLOCK}\n\n## Compatibility\n`,
    ),
  );
  assert.doesNotMatch(bin(root, "sync", ["--check"]).stdout, /README\.md/u);
});
