import assert from "node:assert/strict";
import test from "node:test";

import manifest from "../../package.json" with { type: "json" };
import { agentsBlock } from "./agents-block.ts";
import { bin, put, read, testRepo } from "./helpers/test-repo.ts";

/** Every agent session in every synced repository reads the block, so it stays near 2 KB. */
const MAX_BLOCK_BYTES = 2400;

const SYNCED_VERIFY = [".agents/skills/verify-changes"];

test("the managed block stays within its byte cap for every profile and repository shape", () => {
  for (const profile of ["full", "template"] as const)
    for (const glossary of [undefined, "docs/GLOSSARY.md"]) {
      const block = agentsBlock({
        profile,
        glossary,
        verifySkills: SYNCED_VERIFY,
        budgets: true,
      });
      assert.ok(
        Buffer.byteLength(block) <= MAX_BLOCK_BYTES,
        `${profile}: ${Buffer.byteLength(block)} bytes`,
      );
    }
});

test("the full block sends the full checks to CI", () => {
  const block = agentsBlock({
    profile: "full",
    glossary: undefined,
    verifySkills: SYNCED_VERIFY,
    budgets: false,
  });
  assert.match(block, /CI runs `pnpm run checks` in full/);
  assert.doesNotMatch(block, /Finish every change with `pnpm run checks`/);
});

test("the full block points to every verification skill the repository wrote instead of the synced one", () => {
  const block = agentsBlock({
    profile: "full",
    glossary: undefined,
    verifySkills: [".agents/skills/verify-api", ".claude/skills/verify-web"],
    budgets: false,
  });
  assert.match(
    block,
    /as the \[`verify-api`\]\(\.agents\/skills\/verify-api\/SKILL\.md\) and \[`verify-web`\]\(\.claude\/skills\/verify-web\/SKILL\.md\) skills say\./,
  );
  assert.doesNotMatch(block, /verify-changes/);
});

test("only the full block keeps working public surface that none of our repos uses", () => {
  const rule =
    /Never remove a public option, export, prop, route or feature that works because none of our repos uses it\./;
  const context = {
    glossary: undefined,
    verifySkills: SYNCED_VERIFY,
    budgets: false,
  };
  assert.match(agentsBlock({ ...context, profile: "full" }), rule);
  assert.doesNotMatch(agentsBlock({ ...context, profile: "template" }), rule);
});

test("a block of any profile names only commands the pack ships", () => {
  const shipped = new Set(Object.keys(manifest.bin));
  const removed = /ratchet|body-check|proof stamp|verify:lockfiles/i;
  for (const profile of ["full", "template"] as const) {
    const block = agentsBlock({
      profile,
      glossary: "docs/GLOSSARY.md",
      verifySkills: SYNCED_VERIFY,
      budgets: true,
    });
    assert.doesNotMatch(block, removed, profile);
    for (const [name] of block.matchAll(/antelopejs-[a-z-]+/g))
      if (name !== "antelopejs-sync" && name !== "antelopejs-guardrails")
        assert.ok(shipped.has(name), `${profile}: ${name} is not shipped`);
  }
});

test("AGENTS.md describes guardrails.budgets.json only while the file exists, so a sync that always writes the section names a file the repository lacks", (t) => {
  const root = testRepo(t);
  put(root, "package.json", '{ "name": "fixture" }\n');
  assert.equal(bin(root, "sync").status, 0);
  assert.doesNotMatch(read(root, "AGENTS.md"), /budget-raise|budgets\.json/i);
  put(root, "guardrails.budgets.json", '{ "requests": 3 }\n');
  assert.equal(bin(root, "sync").status, 0);
  assert.match(read(root, "AGENTS.md"), /### Budgets\n\n`guardrails\.budgets/);
});
