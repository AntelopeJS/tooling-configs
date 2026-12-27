import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { bin, put, read, testRepo } from "../guardrails/helpers/test-repo.ts";

function moduleRepo(t: TestContext, version: string, readme: string): string {
  const root = testRepo(t);
  put(root, "pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
  put(
    root,
    "packages/mail/package.json",
    JSON.stringify({ name: "@acme/mail", version }),
  );
  put(root, "README.md", readme);
  return root;
}

const example = (range: string) =>
  `source: { type: "package", package: "@acme/mail", version: "${range}" }\n`;

for (const [version, range, status] of [
  ["0.7.2", "^0.7.0", 0],
  ["0.7.2", "^0.6.9", 1],
  ["1.4.0", "^1.2.0", 0],
  ["1.4.0", "1.4.0", 1],
  ["1.4.0", "latest", 1],
  ["1.4.0-next.1", "^1.4.0", 1],
  ["1.4.0", "~1.4.0", 0],
  ["0.7.2", "~0.7.0", 0],
  ["1.4.0", "~1.3.0", 1],
] as const)
  test(`${range} for ${version} exits ${status}`, (t) => {
    const root = moduleRepo(t, version, example(range));
    assert.equal(
      bin(root, "check-docs-version", ["packages/mail"]).status,
      status,
    );
  });

test("an example with quoted keys in the docs of a package is read", (t) => {
  const root = moduleRepo(t, "0.7.2", example("^0.7.0"));
  put(
    root,
    "packages/mail/docs/install.md",
    '# Install\n\n{ "package": "@acme/mail", "version": "^0.1.0" }\n',
  );
  const { status, stderr } = bin(root, "check-docs-version", ["packages/mail"]);
  assert.equal(status, 1);
  assert.match(stderr, /^packages\/mail\/docs\/install\.md:3: .*"~0\.7\.2"/u);
});

test("a repository without an example fails", (t) => {
  const root = moduleRepo(t, "0.7.2", "# Mail\n");
  const { status, stderr } = bin(root, "check-docs-version", ["packages/mail"]);
  assert.equal(status, 1);
  assert.match(stderr, /no config example/u);
});

test("--write replaces a wrong range with a tilde and keeps a right one, where a fix to a caret fails readme:version from 1.0", (t) => {
  const root = moduleRepo(t, "0.7.2", example("^0.7.0") + example("^0.6.0"));
  assert.equal(
    bin(root, "check-docs-version", ["packages/mail", "--write"]).status,
    0,
  );
  assert.equal(read(root, "README.md"), example("^0.7.0") + example("~0.7.2"));
});
