import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { bin, put, testRepo } from "./helpers/test-repo.ts";

const words = (count: number) => `${"word ".repeat(count)}\n`;

/** A repository whose CI checks `README.md`, `docs` and `packages/a/docs/grill.md`, holding `pages`. */
function documented(
  t: TestContext,
  pages: Readonly<Record<string, string>>,
): string {
  const root = testRepo(t);
  put(
    root,
    ".github/workflows/ci.yml",
    "jobs:\n  ci:\n    uses: AntelopeJS/.github/.github/workflows/ci-node.yml@v2\n    with:\n      docs-files: |\n        README.md\n        ./docs/\n        packages/a/docs/grill.md\n",
  );
  for (const [path, text] of Object.entries(pages)) put(root, path, text);
  return root;
}

const check = (root: string, pages: Readonly<Record<string, string>>) => {
  const { status, stderr } = bin(root, "check-docs-length", Object.keys(pages));
  return { status, stderr };
};

test("each named page above 3000 words fails with its count, in a listed folder or listed by name, where a count of the raw file also fails the page whose fence or frontmatter passes the limit", (t) => {
  const pages = {
    "README.md": words(3001),
    "docs/guide/long.md": `---\ntitle: Long\n---\n\n${words(3002)}`,
    "docs/limit.md": `---\ntitle: ${words(9)}---\n\n${words(2999)}\n- item\n\n  \`\`\`text\n  ${words(50)}  \`\`\`\n`,
    "packages/a/docs/grill.md": words(3003),
  };
  const advice =
    "shorten the page to 3000 words or fewer; split it only if it covers two subjects";
  assert.deepEqual(check(documented(t, pages), pages), {
    status: 1,
    stderr: `README.md: 3001 words, ${advice}\ndocs/guide/long.md: 3002 words, ${advice}\npackages/a/docs/grill.md: 3003 words, ${advice}\n`,
  });
});

test("a long page CI does not check passes, where a hook that counts every staged Markdown file blocks a changelog, a design note or a skill", (t) => {
  const pages = {
    "CHANGELOG.md": words(3001),
    "docs-old/page.md": words(3001),
    "docs/design/notes.md": words(3001),
    "docs/api/grill-log.md": words(3001),
    ".agents/skills/a/SKILL.md": words(3001),
  };
  assert.deepEqual(check(documented(t, pages), pages), {
    status: 0,
    stderr: "",
  });
});
