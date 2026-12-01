import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import test from "node:test";

import { isMap, parseDocument } from "yaml";

import { planDocsSkills } from "./docs-skills.ts";
import { shippedSkills, type Skill } from "./helpers/shipped-skills.ts";

/** A skill read once for every rule: the frontmatter fields the rules read, why the frontmatter did not parse, and the lines after it. */
interface Context {
  skill: Skill;
  text: string;
  name: unknown;
  description: unknown;
  frontmatterError: string | undefined;
  body: readonly string[];
}

/** One broken rule: the file it is in and what is wrong. */
interface Finding {
  file: string;
  detail: string;
}

/** A rule of Anthropic's skill best practices, by the id its messages carry. */
interface Rule {
  id: string;
  check(context: Context): Finding[];
}

const SKILL_FILE = "SKILL.md";
const MAX_BODY_LINES = 500;
const MAX_REFERENCE_LINES_WITHOUT_CONTENTS = 100;
const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;
const LINK = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const FIRST_PERSON_AND_SECOND_PERSON = /\b(?:me|my|we|our|us|you|your)\b/i;
const FIRST_PERSON_I = /\bI\b/;
const USE_WHEN = /\bUse (?:when|for|after|before|while|whenever)\b/;
const XML_TAG = /<[A-Za-z/][^>]*>/;
const CONTENTS_HEADING = /^(?:contents|table of contents)$/i;

function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** The number of lines in a text, not counting the empty piece after a final newline. */
function lineCount(lines: readonly string[]): number {
  return lines.at(-1) === "" ? lines.length - 1 : lines.length;
}

function readContext(skill: Skill): Context {
  const text = skill.files.get(SKILL_FILE) ?? "";
  const lines = text.split("\n");
  const close = lines.findIndex(
    (line, index) => index > 0 && line.trimEnd() === "---",
  );
  const unreadable = (frontmatterError: string, body: readonly string[]) => ({
    skill,
    text,
    name: undefined,
    description: undefined,
    frontmatterError,
    body,
  });
  if (lines[0]?.trimEnd() !== "---" || close === -1)
    return unreadable("has no frontmatter between two `---` lines", lines);
  const body = lines.slice(close + 1);
  const document = parseDocument(lines.slice(1, close).join("\n"));
  if (document.errors.length > 0)
    return unreadable(
      `frontmatter is not YAML: ${document.errors[0]?.message}`,
      body,
    );
  if (!isMap(document.contents))
    return unreadable("frontmatter is not a mapping", body);
  return {
    skill,
    text,
    name: document.get("name"),
    description: document.get("description"),
    frontmatterError: undefined,
    body,
  };
}

/** The path a link target names inside the skill folder, or undefined when it is a URL, an anchor, absolute or leaves the folder. */
function resolveInside(from: string, target: string): string | undefined {
  const path = target.split("#")[0] ?? "";
  if (path === "" || SCHEME.test(path) || path.startsWith("/"))
    return undefined;
  const resolved = posix.normalize(posix.join(posix.dirname(from), path));
  return resolved === ".." || resolved.startsWith("../") ? undefined : resolved;
}

/** The paths inside the skill folder that the Markdown links of a file name. */
function insideLinks(from: string, text: string): string[] {
  return [...text.matchAll(LINK)].flatMap((match) => {
    const resolved = resolveInside(from, match[1] ?? "");
    return resolved === undefined ? [] : [resolved];
  });
}

/** The reference files of a skill: the files `SKILL.md` links to that exist in the folder. */
function referenceFiles(context: Context): string[] {
  return [...new Set(insideLinks(SKILL_FILE, context.text))].filter(
    (path) => path !== SKILL_FILE && context.skill.files.has(path),
  );
}

function skillFinding(detail: string): Finding[] {
  return [{ file: SKILL_FILE, detail }];
}

function nameProblems({ name }: Context): Finding[] {
  if (!isString(name)) return skillFinding("`name` is not a string");
  const problems: string[] = [];
  if (!/^[a-z0-9-]+$/.test(name))
    problems.push("`name` must be lowercase letters, digits and hyphens");
  if (name.length > MAX_NAME_LENGTH)
    problems.push(`\`name\` is over ${MAX_NAME_LENGTH} characters`);
  if (/claude|anthropic/.test(name))
    problems.push("`name` contains `claude` or `anthropic`");
  return problems.flatMap(skillFinding);
}

function descriptionProblems({ description }: Context): Finding[] {
  if (!isString(description) || description.trim() === "")
    return skillFinding("`description` is not a non-empty string");
  const problems: string[] = [];
  if (description.length > MAX_DESCRIPTION_LENGTH)
    problems.push(
      `\`description\` is over ${MAX_DESCRIPTION_LENGTH} characters`,
    );
  if (XML_TAG.test(description))
    problems.push("`description` contains an XML tag");
  return problems.flatMap(skillFinding);
}

function descriptionPersonProblems({ description }: Context): Finding[] {
  if (!isString(description)) return [];
  const pronoun =
    FIRST_PERSON_I.exec(description) ??
    FIRST_PERSON_AND_SECOND_PERSON.exec(description);
  return pronoun
    ? skillFinding(
        `\`description\` is not in the third person: it says \`${pronoun[0]}\``,
      )
    : [];
}

function descriptionWhenProblems({ description }: Context): Finding[] {
  return isString(description) &&
    description.trim() !== "" &&
    !USE_WHEN.test(description)
    ? skillFinding(
        "`description` does not say when to use the skill (`Use when ...`)",
      )
    : [];
}

function bodyLengthProblems({ body }: Context): Finding[] {
  const lines = lineCount(body);
  return lines > MAX_BODY_LINES
    ? skillFinding(`the body has ${lines} lines, over ${MAX_BODY_LINES}`)
    : [];
}

function referenceContentsProblems(context: Context): Finding[] {
  return referenceFiles(context).flatMap((file) => {
    const lines = (context.skill.files.get(file) ?? "").split("\n");
    if (lineCount(lines) <= MAX_REFERENCE_LINES_WITHOUT_CONTENTS) return [];
    const heading = lines.find((line) => line.startsWith("## "));
    return heading !== undefined &&
      CONTENTS_HEADING.test(heading.slice(3).trim())
      ? []
      : [
          {
            file,
            detail: `the file has ${lineCount(lines)} lines and its first \`##\` heading is not \`Contents\``,
          },
        ];
  });
}

function referenceDepthProblems(context: Context): Finding[] {
  return referenceFiles(context).flatMap((file) =>
    insideLinks(file, context.skill.files.get(file) ?? "")
      .filter((target) => target !== SKILL_FILE && target !== file)
      .map((target) => ({
        file,
        detail: `the reference links to ${target}, a second level`,
      })),
  );
}

const RULES: readonly Rule[] = [
  {
    id: "frontmatter",
    check: ({ frontmatterError }) =>
      frontmatterError === undefined ? [] : skillFinding(frontmatterError),
  },
  { id: "name", check: nameProblems },
  { id: "description", check: descriptionProblems },
  { id: "description-person", check: descriptionPersonProblems },
  { id: "description-when", check: descriptionWhenProblems },
  { id: "body-length", check: bodyLengthProblems },
  { id: "reference-contents", check: referenceContentsProblems },
  { id: "reference-depth", check: referenceDepthProblems },
];

/** One message per broken rule of Anthropic's skill best practices, each naming the skill, the file and the rule. */
function skillProblems(skill: Skill): string[] {
  const context = readContext(skill);
  return RULES.flatMap((rule) =>
    rule
      .check(context)
      .map(
        ({ file, detail }) => `${skill.label}: ${file}: ${rule.id}: ${detail}`,
      ),
  );
}

/** The `label: file: rule` start of each message, to assert which rule broke without its wording. */
function brokenRules(skill: Skill): string[] {
  return skillProblems(skill).map((message) =>
    message.split(": ").slice(0, 3).join(": "),
  );
}

const GOOD_DESCRIPTION = "Extract text from PDF files. Use when reading PDFs.";

function skillWith(
  fields: { name?: string; description?: string; body?: string } = {},
  others: Record<string, string> = {},
): Skill {
  const {
    name = "demo",
    description = GOOD_DESCRIPTION,
    body = "# Demo\n",
  } = fields;
  return {
    label: "demo",
    files: new Map([
      [
        SKILL_FILE,
        `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n${body}`,
      ],
      ...Object.entries(others),
    ]),
  };
}

function numberedLines(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${index}\n`).join(
    "",
  );
}

/** The skills `antelopejs-sync` writes into an empty repository of the full profile. */
function generatedSkills(): Skill[] {
  const root = mkdtempSync(join(tmpdir(), "skill-rules-"));
  try {
    return planDocsSkills(root, "full").actions.flatMap((action) =>
      action.kind === "write"
        ? [
            {
              label: action.path,
              files: new Map([[SKILL_FILE, action.content]]),
            },
          ]
        : [],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the skills antelopejs-sync writes follow Anthropic's skill rules", () => {
  const skills = generatedSkills();
  assert.ok(skills.length >= 3, "the plan writes the three synced skills");
  assert.deepEqual(skills.flatMap(skillProblems), []);
});

test("the skills this repository ships follow Anthropic's skill rules", () => {
  const skills = shippedSkills();
  assert.ok(skills.length >= 3, "the repository ships its skills");
  assert.deepEqual(skills.flatMap(skillProblems), []);
});

test("a skill that follows every rule has no problem, so a rule that always fires fails", () => {
  assert.deepEqual(skillProblems(skillWith()), []);
});

test("a name with an uppercase letter, over 64 characters or holding claude or anthropic is a name problem, so a missing name rule fails", () => {
  for (const name of ["Demo", "a".repeat(65), "my-claude-skill", "anthropic-x"])
    assert.deepEqual(
      brokenRules(skillWith({ name })),
      ["demo: SKILL.md: name"],
      name,
    );
});

test("a skill with no name is a name problem, so a name rule that skips a missing name fails", () => {
  const skill: Skill = {
    label: "demo",
    files: new Map([
      [SKILL_FILE, `---\ndescription: ${GOOD_DESCRIPTION}\n---\n# Demo\n`],
    ]),
  };
  assert.deepEqual(brokenRules(skill), ["demo: SKILL.md: name"]);
});

test("an empty description, one over 1,024 characters or one with an XML tag is a description problem", () => {
  const long = `Use when reading PDFs. ${"x".repeat(1024)}`;
  for (const description of ["", long, "Use when reading <b>PDFs</b>."])
    assert.deepEqual(
      brokenRules(skillWith({ description })),
      ["demo: SKILL.md: description"],
      description.slice(0, 30),
    );
});

test("a description that says I, you, your or we is a person problem, so a person rule that only checks one pronoun fails", () => {
  for (const description of [
    "I extract text. Use when reading PDFs.",
    "Extract text you need. Use when reading PDFs.",
    "Extract text. Use when your files are PDFs.",
    "Extract text. Use when WE read PDFs.",
  ])
    assert.deepEqual(
      brokenRules(skillWith({ description })),
      ["demo: SKILL.md: description-person"],
      description,
    );
});

test("a description with a word that only contains a pronoun is not a person problem, so a substring match fails", () => {
  assert.deepEqual(
    skillProblems(
      skillWith({
        description: "Mention the user in the menu. Use when ordering.",
      }),
    ),
    [],
  );
});

test("a description with no Use when clause is a when problem, so a missing when rule fails", () => {
  assert.deepEqual(
    brokenRules(skillWith({ description: "Extract text from PDF files." })),
    ["demo: SKILL.md: description-when"],
  );
});

test("a body of 501 lines is a body-length problem and one of 500 is not, so an off-by-one limit fails", () => {
  assert.deepEqual(skillProblems(skillWith({ body: numberedLines(500) })), []);
  assert.deepEqual(brokenRules(skillWith({ body: numberedLines(501) })), [
    "demo: SKILL.md: body-length",
  ]);
});

test("a reference of over 100 lines needs a Contents heading first, so a missing reference rule fails", () => {
  const body = "See [the guide](guide.md#setup).\n";
  const long = `# Guide\n\n## Setup\n${numberedLines(100)}`;
  assert.deepEqual(brokenRules(skillWith({ body }, { "guide.md": long })), [
    "demo: guide.md: reference-contents",
  ]);
  const withContents = `# Guide\n\n## Table of Contents\n\n## Setup\n${numberedLines(100)}`;
  assert.deepEqual(
    skillProblems(skillWith({ body }, { "guide.md": withContents })),
    [],
  );
  const short = `# Guide\n\n## Setup\n${numberedLines(90)}`;
  assert.deepEqual(
    skillProblems(skillWith({ body }, { "guide.md": short })),
    [],
  );
});

test("a long file that SKILL.md does not link to, or that a link leaves the folder for, is not a reference", () => {
  const long = `# Guide\n\n## Setup\n${numberedLines(150)}`;
  assert.deepEqual(
    skillProblems(
      skillWith(
        {
          body: "See [the guide](../guide.md) and [site](https://x.dev/a.md).\n",
        },
        { "guide.md": long, "other.md": long },
      ),
    ),
    [],
  );
});

test("a reference that links to a second file in the folder is a depth problem, and one that links to SKILL.md or outside is not", () => {
  const body = "See [the guide](guide.md).\n";
  assert.deepEqual(
    brokenRules(
      skillWith(
        { body },
        { "guide.md": "[more](deep/more.md)\n", "deep/more.md": "x\n" },
      ),
    ),
    ["demo: guide.md: reference-depth"],
  );
  assert.deepEqual(
    skillProblems(
      skillWith(
        { body },
        {
          "guide.md":
            "[back](SKILL.md#top) [web](https://x.dev) [out](../y.md)\n",
        },
      ),
    ),
    [],
  );
});

test("a problem message names the skill, the file and the rule", () => {
  const [message] = skillProblems(skillWith({ name: "Demo" }));
  assert.match(message ?? "", /^demo: SKILL\.md: name: /);
});
