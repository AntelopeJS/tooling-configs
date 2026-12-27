import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { parse } from "yaml";

import { parseManifest } from "./package.ts";
import { bin, commit, put, read, testRepo } from "./helpers/test-repo.ts";

const TEMPLATE = ["--profile", "template"];
const RELEASE_AGE = {
  minimumReleaseAge: 1440,
  minimumReleaseAgeExclude: ["@antelopejs/*"],
};
const RELEASE_AGE_YAML =
  'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@antelopejs/*"\n';
const NESTED = { packages: ["."], ...RELEASE_AGE };
const PLAYGROUND_LOCK = "playground/pnpm-lock.yaml";
const PLAYGROUND_WORKSPACE = "playground/pnpm-workspace.yaml";

function pinnedRepo(
  t: TestContext,
  packageManager: string | undefined,
): string {
  const root = testRepo(t);
  const manifest = parseManifest(read(root, "package.json"));
  put(
    root,
    "package.json",
    `${JSON.stringify({ ...manifest, packageManager }, null, 2)}\n`,
  );
  return root;
}

function withPlayground(root: string): void {
  put(root, "playground/package.json", '{ "private": true }\n');
  put(root, PLAYGROUND_LOCK, "lockfileVersion: '9.0'\n");
}

function synced(root: string, args: string[] = []): void {
  const result = bin(root, "sync", args);
  assert.equal(result.status, 0, result.stderr + result.stdout);
}

test("sync lists the interface pattern in the pnpm-workspace.yaml of a nested folder with its own pnpm-lock.yaml, then reports no drift, where a sync that writes only the root file leaves pnpm 11 installing that folder as its own workspace without the exclusion and locking two copies of an interface released less than a day ago", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  withPlayground(root);
  synced(root);
  assert.deepEqual(parse(read(root, PLAYGROUND_WORKSPACE)), NESTED);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync lists the interface pattern in the pnpm-workspace.yaml of a playground that has no lockfile yet, then reports no drift, where a sync that keys on lockfiles alone lets its first pnpm 11 install lock two copies of an interface released less than a day ago", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, "playground/package.json", '{ "private": true }\n');
  synced(root);
  assert.deepEqual(parse(read(root, PLAYGROUND_WORKSPACE)), NESTED);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync lists the interface pattern in a playground's pnpm-workspace.yaml in one run under an empty root pnpm-workspace.yaml, where a sync that reads an empty file as a workspace that may list the playground needs a second run", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, "pnpm-workspace.yaml", "");
  put(root, "playground/package.json", '{ "private": true }\n');
  synced(root);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync writes no pnpm-workspace.yaml in a playground the root workspace lists, where a sync that writes one makes it a workspace of its own that loses the root's workspace packages", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, "pnpm-workspace.yaml", "packages:\n  - playground\n");
  put(root, "playground/package.json", '{ "private": true }\n');
  synced(root);
  assert.equal(existsSync(join(root, PLAYGROUND_WORKSPACE)), false);
});

test("sync adds the interface pattern to the pnpm-workspace.yaml pnpm 11 wrote in a nested folder and keeps its entries, where a sync that replaces the file drops the packages pnpm excluded for that install", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  withPlayground(root);
  put(
    root,
    PLAYGROUND_WORKSPACE,
    "minimumReleaseAgeExclude:\n  - '@antelopejs/dms@0.20.0'\n",
  );
  synced(root);
  assert.deepEqual(parse(read(root, PLAYGROUND_WORKSPACE)), {
    packages: ["."],
    minimumReleaseAge: 1440,
    minimumReleaseAgeExclude: ["@antelopejs/dms@0.20.0", "@antelopejs/*"],
  });
});

test("sync holds the root and the playground of a pnpm 10 repository to the release age, each in its own pnpm-workspace.yaml, where a sync that writes only the root makes pnpm 10 install the playground into the repository root", (t) => {
  const root = pinnedRepo(t, "pnpm@10.33.0");
  withPlayground(root);
  synced(root);
  assert.deepEqual(parse(read(root, "pnpm-workspace.yaml")), {
    allowBuilds: { lefthook: false },
    ...RELEASE_AGE,
  });
  assert.deepEqual(parse(read(root, PLAYGROUND_WORKSPACE)), NESTED);
});

test("sync keeps the builds it declares in the root pnpm-workspace.yaml of a repository with a root pnpm-lock.yaml and a nested one, where a sync that also plans the root as a nested folder overwrites them with the interface pattern alone", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  withPlayground(root);
  synced(root);
  const workspace: unknown = parse(read(root, "pnpm-workspace.yaml"));
  assert.deepEqual(workspace, {
    allowBuilds: { lefthook: false },
    ...RELEASE_AGE,
  });
});

test("sync writes no pnpm-workspace.yaml beside a pnpm-lock.yaml that .gitignore leaves out, where a sync that walks ignored folders writes into node_modules", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, "node_modules/dep/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  synced(root);
  assert.equal(
    existsSync(join(root, "node_modules/dep/pnpm-workspace.yaml")),
    false,
  );
});

test("sync --check passes while ajs dms prepare-types stages .dms-types.next and .dms-types.previous in a module that git-ignores only .dms-types, where a scan that walks the staged folders reports their pnpm-workspace.yaml as drift", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, ".gitignore", "node_modules\nfrontend-vue/.dms-types\n");
  synced(root);
  for (const staged of [".dms-types.next", ".dms-types.previous"]) {
    const dir = `frontend-vue/${staged}/frontend-modules/m/.dms-types`;
    put(
      root,
      `${dir}/package.json`,
      '{ "name": "staged", "dependencies": { "sibling": "workspace:*" } }\n',
    );
    put(root, `${dir}/pnpm-lock.yaml`, "lockfileVersion: '9.0'\n");
    put(root, `${dir}/pnpm-workspace.yaml`, "packages: []\n");
  }
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync --profile template writes a pnpm-workspace.yaml that holds only the interface pattern, then reports no drift, where a template sync that writes no file lets a fresh install lock two copies of an interface released less than a day ago and one that decides lefthook declares a build the template does not install", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  synced(root, TEMPLATE);
  assert.deepEqual(parse(read(root, "pnpm-workspace.yaml")), RELEASE_AGE);
  const check = bin(root, "sync", [...TEMPLATE, "--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync --profile template asks a pnpm 11 pin below 11.27.1 to rise and writes no root file, where a sync that writes it makes that pnpm install a nested project into the repository root", (t) => {
  const root = pinnedRepo(t, "pnpm@11.27.0");
  const result = bin(root, "sync", TEMPLATE);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stdout + result.stderr,
    /to lock one copy of an interface[^\n]*pnpm@11\.27\.1/,
  );
  assert.equal(existsSync(join(root, "pnpm-workspace.yaml")), false);
});

test("sync lists the interface pattern in the pnpm-workspace.yaml of a pnpm-locked playground in an npm repository and writes no root file, then reports no drift, where a sync that skips every folder of a non-pnpm root lets that playground's pnpm 11 install lock two copies of an interface released less than a day ago", (t) => {
  const root = pinnedRepo(t, "npm@10.9.0");
  withPlayground(root);
  synced(root);
  assert.deepEqual(parse(read(root, PLAYGROUND_WORKSPACE)), NESTED);
  assert.equal(existsSync(join(root, "pnpm-workspace.yaml")), false);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync writes no pnpm-workspace.yaml in an unlocked playground below a package-lock.json, where a sync that writes one in every playground of an npm repository adds a pnpm file to a folder npm installs", (t) => {
  const root = pinnedRepo(t, "npm@10.9.0");
  put(root, "package-lock.json", '{ "lockfileVersion": 3 }\n');
  put(root, "playground/package.json", '{ "private": true }\n');
  synced(root);
  assert.equal(existsSync(join(root, PLAYGROUND_WORKSPACE)), false);
});

test("sync writes no pnpm-workspace.yaml in a playground of an npm repository that holds its own package-lock.json, where a sync that reads only the folders above writes a pnpm file in a folder npm installs", (t) => {
  const root = pinnedRepo(t, "npm@10.9.0");
  put(root, "playground/package.json", '{ "private": true }\n');
  put(root, "playground/package-lock.json", '{ "lockfileVersion": 3 }\n');
  synced(root);
  assert.equal(existsSync(join(root, PLAYGROUND_WORKSPACE)), false);
});

test("sync writes no root pnpm-workspace.yaml in a repository that pins no package manager and holds a package-lock.json, where a sync that counts every unpinned root as pnpm's adds a pnpm file beside npm's lockfile", (t) => {
  const root = pinnedRepo(t, undefined);
  put(root, "package-lock.json", '{ "lockfileVersion": 3 }\n');
  synced(root);
  assert.equal(existsSync(join(root, "pnpm-workspace.yaml")), false);
});

test("sync lists the interface pattern in the root pnpm-workspace.yaml of a repository that pins no package manager and holds no lockfile, where a sync that counts every unpinned root as npm's lets its first pnpm 11 install lock two copies of an interface released less than a day ago", (t) => {
  const root = pinnedRepo(t, undefined);
  synced(root);
  assert.deepEqual(
    parse(read(root, "pnpm-workspace.yaml")).minimumReleaseAgeExclude,
    RELEASE_AGE.minimumReleaseAgeExclude,
  );
});

test("sync writes no root pnpm-workspace.yaml in a repository that pins no package manager and holds a yarn.lock, where a sync that looks only for package-lock.json adds a pnpm file to a yarn repository", (t) => {
  const root = pinnedRepo(t, undefined);
  put(root, "yarn.lock", "# yarn lockfile v1\n");
  synced(root);
  assert.equal(existsSync(join(root, "pnpm-workspace.yaml")), false);
});

test('sync gives a nested pnpm-workspace.yaml a packages field and keeps one the repository wrote, where a sync that writes only the release-age keys makes pnpm 10.33 fail `pnpm --dir <folder>` with "packages field missing or empty"', (t) => {
  const root = pinnedRepo(t, "pnpm@10.33.0");
  withPlayground(root);
  put(root, "nested/package.json", '{ "private": true }\n');
  put(root, "nested/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  put(root, "nested/pnpm-workspace.yaml", "packages:\n  - sub\n");
  synced(root);
  assert.deepEqual(parse(read(root, PLAYGROUND_WORKSPACE)), NESTED);
  assert.deepEqual(parse(read(root, "nested/pnpm-workspace.yaml")), {
    packages: ["sub"],
    ...RELEASE_AGE,
  });
  assert.equal(parse(read(root, "pnpm-workspace.yaml")).packages, undefined);
});

const FRONTEND = "frontend-vue";
const FRONTEND_WORKSPACE = `${FRONTEND}/pnpm-workspace.yaml`;

function nestedRepo(t: TestContext): string {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(root, `${FRONTEND}/pnpm-lock.yaml`, "lockfileVersion: '9.0'\n");
  return root;
}

function syncedClean(root: string): void {
  synced(root);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
}

test("sync writes a nested pnpm-workspace.yaml in single quotes under a .prettierrc that sets singleQuote, where a sync that always writes double quotes fails the folder's prettier --check", (t) => {
  const root = nestedRepo(t);
  put(
    root,
    `${FRONTEND}/.prettierrc`,
    '{ "singleQuote": true, "useTabs": true }\n',
  );
  syncedClean(root);
  assert.equal(
    read(root, FRONTEND_WORKSPACE),
    "packages:\n  - '.'\nminimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - '@antelopejs/*'\n",
  );
});

test("sync adds the interface pattern in single quotes to a nested list under a package.json prettier key that sets singleQuote, where a sync that reads only .prettierrc adds it in double quotes", (t) => {
  const root = nestedRepo(t);
  put(
    root,
    `${FRONTEND}/package.json`,
    '{ "private": true, "prettier": { "singleQuote": true } }\n',
  );
  put(
    root,
    FRONTEND_WORKSPACE,
    "packages:\n  - '.'\nminimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - '@antelopejs/dms@0.20.0'\n",
  );
  syncedClean(root);
  assert.equal(
    read(root, FRONTEND_WORKSPACE),
    "packages:\n  - '.'\nminimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - '@antelopejs/dms@0.20.0'\n  - '@antelopejs/*'\n",
  );
});

test("sync keeps double quotes in a nested pnpm-workspace.yaml under a .prettierrc that sets singleQuote false, where a sync that always writes single quotes fails that folder's prettier --check", (t) => {
  const root = nestedRepo(t);
  put(root, `${FRONTEND}/.prettierrc`, '{ "singleQuote": false }\n');
  syncedClean(root);
  assert.equal(
    read(root, FRONTEND_WORKSPACE),
    'packages:\n  - "."\nminimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - "@antelopejs/*"\n',
  );
});

test("sync writes single quotes in a nested pnpm-workspace.yaml under a root .prettierrc that sets singleQuote, past a folder package.json without a prettier key, so a lookup that reads only the folder or stops at any package.json writes double quotes", (t) => {
  const root = nestedRepo(t);
  put(root, ".prettierrc", "singleQuote: true\n");
  put(root, `${FRONTEND}/package.json`, '{ "private": true }\n');
  syncedClean(root);
  assert.equal(
    read(root, FRONTEND_WORKSPACE),
    "packages:\n  - '.'\nminimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - '@antelopejs/*'\n",
  );
});

const MAILING = "packages/dms-mailing";
const MAILING_WORKSPACE = `${MAILING}/pnpm-workspace.yaml`;

/** dms-mailing's layout: a module folder that is its own pnpm install root and links the interface folder beside it with `workspace:~`. */
function mailingRepo(t: TestContext, linked = true): string {
  const root = pinnedRepo(t, "pnpm@11.27.1");
  put(
    root,
    `${MAILING}/package.json`,
    `${JSON.stringify({ name: "@antelopejs/dms-mailing", dependencies: linked ? { "@antelopejs/interface-dms-mailing": "workspace:~" } : {} })}\n`,
  );
  put(root, `${MAILING}/pnpm-lock.yaml`, "lockfileVersion: '9.0'\n");
  put(
    root,
    "packages/interface-dms-mailing/package.json",
    `${JSON.stringify({ name: "@antelopejs/interface-dms-mailing" })}\n`,
  );
  commit(root);
  return root;
}

test("sync lists each workspace: sibling of a nested install root beside its own folder, then reports no drift, where a sync that writes a bare packages: ['.'] leaves pnpm 11 and Renovate failing the install with ERR_PNPM_WORKSPACE_PKG_NOT_FOUND", (t) => {
  const root = mailingRepo(t);
  synced(root);
  assert.deepEqual(parse(read(root, MAILING_WORKSPACE)), {
    packages: [".", "../interface-dms-mailing"],
    ...RELEASE_AGE,
  });
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("sync adds the missing sibling to the packages of a nested pnpm-workspace.yaml sync wrote before, keeps its other entries, and --check names the sibling, the link and the relock, where a sync that adds packages only to a file without them leaves the bare list in place", (t) => {
  const root = mailingRepo(t);
  put(
    root,
    MAILING_WORKSPACE,
    `packages:\n  - "."\n  - other\n${RELEASE_AGE_YAML}`,
  );
  commit(root);
  const check = bin(root, "sync", ["--check"]);
  assert.equal(check.status, 1);
  assert.match(
    check.stdout,
    /packages\/dms-mailing\/pnpm-workspace\.yaml: packages lacks \.\.\/interface-dms-mailing, which packages\/dms-mailing\/package\.json links with workspace:~; run antelopejs-sync, then pnpm --dir packages\/dms-mailing install --lockfile-only\n/,
  );
  synced(root);
  assert.deepEqual(parse(read(root, MAILING_WORKSPACE)), {
    packages: [".", "other", "../interface-dms-mailing"],
    ...RELEASE_AGE,
  });
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});

test("sync lists no sibling for a nested install root that links none with workspace:, where a sync that lists every other package of the repository widens the install", (t) => {
  const root = mailingRepo(t, false);
  synced(root);
  assert.deepEqual(parse(read(root, MAILING_WORKSPACE)), NESTED);
});

test("sync lists the workspace: sibling of a nested install root and not a test fixture that copies its name, where a sync that keeps the last manifest of a name installs the fixture", (t) => {
  const root = mailingRepo(t);
  put(
    root,
    "tests/fixtures/interface/package.json",
    `${JSON.stringify({ name: "@antelopejs/interface-dms-mailing" })}\n`,
  );
  commit(root);
  synced(root);
  assert.deepEqual(parse(read(root, MAILING_WORKSPACE)).packages, [
    ".",
    "../interface-dms-mailing",
  ]);
});

test("sync fills an empty packages key of a nested pnpm-workspace.yaml, where a sync that takes the key for a list reports the missing sibling once and then no drift", (t) => {
  const root = mailingRepo(t);
  put(root, MAILING_WORKSPACE, `packages:\n${RELEASE_AGE_YAML}`);
  commit(root);
  synced(root);
  assert.deepEqual(parse(read(root, MAILING_WORKSPACE)), {
    packages: [".", "../interface-dms-mailing"],
    ...RELEASE_AGE,
  });
  assert.equal(bin(root, "sync", ["--check"]).status, 0);
});
