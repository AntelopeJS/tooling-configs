import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";

import { checkDocs } from "./check.mjs";
import { fixture, valeContext } from "./fixtures.mjs";

const { bin: VALE, option: vale } = valeContext();

const PAGE = (body, front = {}) => {
  const fields = {
    title: "Configure the module",
    description: "Set the options the module reads at start.",
    mode: "how-to",
    ...front,
  };
  const head = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
  return `---\n${head}\n---\n\n${body}\n`;
};

const OPT_IN = '{"type":"module","antelopeJs":{"docs":{"standard":true}}}';

function run(t, files, { standard = true, vale: withVale = false } = {}) {
  const { root } = fixture(t, {
    "package.json": standard ? OPT_IN : '{"type":"module"}',
    ...files,
  });
  return checkDocs({
    root,
    files: ["README.md", "docs"],
    valeBin: withVale ? VALE : false,
  });
}

const README = "# Package\n\nA package for the server.\n";
const words = (count) => Array.from({ length: count }, () => "word").join(" ");

it("does nothing unless the repository opts in", (t) => {
  const { failures } = run(
    t,
    {
      "README.md": README,
      "docs/page.md": "# Title\n\nPlease simply run it.\n",
    },
    { standard: false },
  );
  assert.deepEqual(failures, []);
});

it("requires title, description and mode in a page, and one of the four modes", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/none.md": "Body text for the page.\n",
    "docs/some.md":
      "---\ntitle: Only a title\n---\n\nBody text for the page.\n",
    "docs/bad.md": PAGE("Body text for the page.", { mode: "guide" }),
  });
  assert.deepEqual(failures.toSorted(), [
    "docs/bad.md: frontmatter mode must be tutorial, how-to, reference or explanation, not guide",
    "docs/none.md: frontmatter needs description",
    "docs/none.md: frontmatter needs mode",
    "docs/none.md: frontmatter needs title",
    "docs/some.md: frontmatter needs description",
    "docs/some.md: frontmatter needs mode",
  ]);
});

it("accepts a page that has all three fields in each mode", (t) => {
  const files = { "README.md": README };
  for (const mode of ["tutorial", "how-to", "reference", "explanation"])
    files[`docs/${mode}.md`] = PAGE("Body text for the page.", { mode });
  assert.deepEqual(run(t, files).failures, []);
});

it("fails a body H1 in a page but not in the README", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE("# Duplicate title\n\nBody text for the page."),
  });
  assert.deepEqual(failures, [
    "docs/page.md:7: the title comes from frontmatter, remove the body H1",
  ]);
});

it("fails a page above 3000 words and counts neither fences nor frontmatter", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/long.md": PAGE(`${words(3001)}`),
    "docs/limit.md": PAGE(
      `${words(3000)}\n\n\`\`\`text\n${words(500)}\n\`\`\``,
    ),
  });
  assert.deepEqual(failures, [
    "docs/long.md: 3001 words, shorten the page to 3000 words or fewer; split it only if it covers two subjects",
  ]);
});

it("fails a folder above 12 pages and subfolders, and counts neither what the site does not show nor a folder without pages", (t) => {
  const page = PAGE("Body text for the page.");
  const files = {
    "README.md": README,
    "docs/design/log.md": page,
    "docs/grill-log.md": page,
    "docs/images/logo.svg": "<svg/>",
    "docs/hidden.md": PAGE("Body text for the page.", { navigation: "false" }),
    "docs/full/index.md": page,
    "docs/full/sub/page.md": page,
    "docs/over/index.md": page,
    "docs/over/sub/deep/page.md": page,
  };
  for (let n = 1; n <= 10; n += 1) files[`docs/full/${n}.md`] = page;
  for (let n = 1; n <= 11; n += 1) files[`docs/over/${n}.md`] = page;
  for (let n = 1; n <= 10; n += 1) files[`docs/${n}.md`] = page;
  assert.deepEqual(run(t, files).failures, [
    "docs/over: 13 entries, a folder shows at most 12 pages and subfolders; merge pages on one subject or group them in a subfolder",
  ]);
});

it("fails a Node version range in prose and allows it in code and in the generated block", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/bad.md": PAGE(
      [
        "It needs Node.js >= 22.",
        "",
        "It runs on Node 20 or later.",
        "",
        "It needs node 22.18+ today.",
      ].join("\n"),
    ),
    "docs/good.md": PAGE(
      [
        "Node.js is single-threaded.",
        "",
        "Run `node >=22` in a shell.",
        "",
        "<!-- antelopejs-docs-node:start -->",
        "This package requires Node.js `>=22.18.0`.",
        "<!-- antelopejs-docs-node:end -->",
      ].join("\n"),
    ),
  });
  assert.deepEqual(failures, [
    "docs/bad.md:7: Node version range in prose, state it once in package.json engines",
    "docs/bad.md:9: Node version range in prose, state it once in package.json engines",
    "docs/bad.md:11: Node version range in prose, state it once in package.json engines",
  ]);
});

it("fails a framework or tool version in prose and checks the description, and allows it in code at any depth, links, URLs, comments, and before a year, status, ratio, decimal comma or measure", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/bad.md": PAGE(
      [
        "Only AdonisJS 6 is tested.",
        "",
        "The page builds on Vue 3.5 components.",
        "",
        "Install pnpm v10 first, then TypeScript >= 5.6.",
        "",
        "It also runs on Nuxt 4 and Vue.js 3.",
        "",
        "It is built on AdonisJS 7 and Vue 3.6.0-beta.1,",
        "for Vue 3-based apps.",
        "",
        "It runs on **Vue** 3.5, Express.js 5 and TypeScript version 5.6.",
      ].join("\n"),
      { description: "Set up the module on Nuxt 4." },
    ),
    "docs/stray.md": PAGE("Body text for the page.", {
      title: "Compare n<m",
      description: "Set up the module on Vue 3.",
      note: "a > b",
    }),
    "docs/crlf.md": PAGE("We use Vue 3.5 here.").replaceAll("\n", "\r\n"),
    "docs/good.md": PAGE(
      [
        "AdonisJS apps load the module at start.",
        "",
        "Run `pnpm add vue@3.5` in a shell.",
        "",
        "Vue components render in 2 steps, and TypeScript checks 12 files.",
        "",
        "The MongoDB 2026-Q3 restore passed, Redis 3/173 failovers held, and MySQL 6,5 s stayed flat.",
        "",
        "Redis 99.9% uptime, Redis 100 ms latency, a React 12:30 standup and an Express 404 handler are not versions.",
        "",
        "Use ``pnpm v10`` in [the guide](https://example.com/?tool=Vite5) or https://example.com/#Vue3.",
        "",
        "<!-- Vue 3.5 -->",
        "",
        "1. Install the tools:",
        "",
        "   ```sh",
        "   pnpm v10",
        "   ```",
        "",
        "> ```sh",
        "> Vue 3.5",
        "> ```",
        "",
        "1. Install pnpm",
        "2. Run the build",
        "",
        "> 1. Install pnpm",
        "> 2. Run the build",
      ].join("\n"),
      { note: "use `Vue 3` carefully", aside: "<!-- old\n  Vue 3 -->" },
    ),
  });
  assert.deepEqual(failures, [
    'docs/bad.md:3: "Nuxt 4" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:7: "AdonisJS 6" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:9: "Vue 3.5" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:11: "pnpm v10" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:11: "TypeScript >= 5.6" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:13: "Nuxt 4" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:13: "Vue.js 3" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:15: "AdonisJS 7" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:15: "Vue 3.6.0-beta.1" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:16: "Vue 3-based" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:18: "Vue 3.5" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:18: "Express.js 5" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/bad.md:18: "TypeScript version 5.6" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/crlf.md:7: "Vue 3.5" states a version in prose, point at the pin in package.json or .nvmrc',
    'docs/stray.md:3: "Vue 3" states a version in prose, point at the pin in package.json or .nvmrc',
  ]);
});

it("passes an image that is a capture output or marked illustration, and fails any other", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/images/home.webp": "webp",
    "docs/images/flow.svg": "<svg/>",
    "docs/images/logo.svg": "<svg/>",
    "docs/images/hand.png": "png",
    "docs/images/bare.png": "png",
    "docs/captures.ts":
      'export default [{ id: "home", output: "docs/images/home.webp" }];\n',
    "docs/page.md": PAGE(
      [
        "![Home](./images/home.webp)",
        "",
        '![Diagram of the flow](./images/flow.svg "illustration")',
        "",
        '<img src="./images/logo.svg" alt="Logo" data-illustration>',
        "",
        "![Hand made](./images/hand.png)",
        "",
        "![Remote](https://example.com/shot.png)",
        "",
        "<img src=./images/bare.png>",
      ].join("\n"),
    ),
  });
  assert.deepEqual(failures, [
    "docs/page.md: image ./images/hand.png is neither a docs/captures.ts output nor marked illustration",
    "docs/page.md: image https://example.com/shot.png is neither a docs/captures.ts output nor marked illustration",
    "docs/page.md: image ./images/bare.png is neither a docs/captures.ts output nor marked illustration",
  ]);
});

it("fails prose that is not English, outside fences", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/fr.md": PAGE(
      "Ce module lit la configuration dans le fichier que vous passez, et il échoue quand une clé est absente.",
    ),
    "docs/non-prose.md": PAGE(
      [
        "Run `le fichier de configuration est lu par la commande` first, with the flag set.",
        "",
        "```text",
        "Ce module lit la configuration dans le fichier que vous passez, et il échoue.",
        "```",
        "",
        "<!-- Ce module lit la configuration dans le fichier que vous passez, et il échoue. -->",
        "",
        "<note data-label='le fichier de configuration est lu par la commande'>",
        "",
        "See [the guide](https://example.com/le-guide-de-la-configuration-pour-les-utilisateurs) for the details of the flag.",
      ].join("\n"),
    ),
  });
  assert.deepEqual(failures, ["docs/fr.md:7: prose is not English"]);
});

it(
  "fails every Vale warning with its rule, and nothing on clean prose",
  vale,
  (t) => {
    const { failures } = run(
      t,
      {
        "README.md": README,
        "docs/bad.md": PAGE("This crucial step matters. Simply run it."),
        "docs/good.md": PAGE("This step matters. Run it."),
      },
      { vale: true },
    );
    assert.deepEqual(failures, [
      "docs/bad.md:7: AntelopeJS.Unslop07 Replace the AI vocabulary word 'crucial' with a plain word (unslop rule 7).",
      "docs/bad.md:7: AntelopeJS.Procedure Cut 'Simply'. It has no place in a procedure.",
    ]);
  },
);

it("fails when the repository opts in and Vale is not installed", (t) => {
  const { root } = fixture(t, {
    "package.json": OPT_IN,
    "README.md": README,
  });
  const { failures } = checkDocs({
    root,
    files: ["README.md"],
    valeBin: "/nonexistent/vale",
  });
  assert.deepEqual(failures, [
    "standard mode needs Vale: run install-vale.sh and set VALE_BIN",
  ]);
});

it("leaves out what the site never publishes: design/ under a docs folder and grill logs", (t) => {
  const log = `# Decision log\n\nPlease simply read [gone](missing.md).\n\n${words(3500)}\n`;
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE("Set the option."),
    "docs/design/log.md": log,
    "docs/design/deep/notes.md": log,
    "docs/guides/session-grill-me.md": log,
    "docs/session-grill.md": log,
  });
  assert.deepEqual(failures, []);
});

it("still checks a nested design folder, a page that merely mentions design, and a file named in docs-files", (t) => {
  const { root } = fixture(t, {
    "package.json": OPT_IN,
    "README.md": README,
    "docs/guides/design/page.md": "No frontmatter here.\n",
    "docs/design.md": "No frontmatter here either.\n",
    "docs/design/log.md": "No frontmatter in the named log.\n",
  });
  const { failures, files } = checkDocs({
    root,
    files: ["README.md", "docs", "docs/design/log.md"],
    valeBin: false,
  });
  assert.equal(files, 4);
  for (const path of [
    "docs/guides/design/page.md",
    "docs/design.md",
    "docs/design/log.md",
  ])
    assert.match(failures.join("\n"), new RegExp(path));
});

it(
  "fails a Vale run that crashes or dies on a signal, where only a missing binary or bad JSON fails and an empty stdout passes",
  { skip: process.platform === "win32" && "the stub is a shell script" },
  (t) => {
    for (const [body, expected] of [
      [
        "echo 'E100 [vale.ini not found]' >&2; exit 2",
        "E100 [vale.ini not found]",
      ],
      ["kill -9 $$", "SIGKILL"],
    ]) {
      const { root, write } = fixture(t, {
        "package.json": OPT_IN,
        "README.md": README,
      });
      write("vale", `#!/bin/sh\n${body}\n`);
      chmodSync(join(root, "vale"), 0o755);
      const { failures } = checkDocs({
        root,
        files: ["README.md"],
        valeBin: join(root, "vale"),
      });
      assert.deepEqual(failures, [`Vale failed: ${expected}`]);
    }
  },
);

it("checks the prose above a fence that opens on a list-marker line and exempts the fence, where a locator that matches whole lines blanks the page top instead", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE(
      "We use Vue 3.5 here.\n\n- ```sh\n  echo Vue 3.6\n  ```",
    ),
  });
  assert.deepEqual(failures, [
    'docs/page.md:7: "Vue 3.5" states a version in prose, point at the pin in package.json or .nvmrc',
  ]);
});

it("reads the frontmatter of a page saved with a byte order mark, where a frontmatter pattern anchored at the first byte finds none", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": `\uFEFF${PAGE("Body text for the page.")}`,
  });
  assert.deepEqual(failures, []);
});

it("reports an image path with a malformed escape against its page and checks the other pages, where a decode that throws aborts the run", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/image.md": PAGE("![Chart](100%.png)"),
    "docs/none.md": "Body text for the page.\n",
  });
  assert.deepEqual(
    failures.filter((failure) => !failure.includes("broken local link")),
    [
      "docs/image.md: image 100%.png is not a valid path: URI malformed",
      "docs/none.md: frontmatter needs title",
      "docs/none.md: frontmatter needs description",
      "docs/none.md: frontmatter needs mode",
    ],
  );
});

it("puts the body H1 of a CRLF page on its line, where adding up the lengths of tokens that marked normalised to LF falls short", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE(`${"Line.\n\n".repeat(10)}# Title`).replaceAll(
      "\n",
      "\r\n",
    ),
  });
  assert.deepEqual(failures, [
    "docs/page.md:27: the title comes from frontmatter, remove the body H1",
  ]);
});

it("skips a fence nested in a list in the word count and the English check, where both skip only top-level or unindented fences", (t) => {
  const french =
    "Le fichier que vous passez dans la page est vide pour le module.";
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE(
      `${words(2990)}\n\n- Step:\n\n  - Add:\n\n    \`\`\`text\n    ${french}\n    ${words(20)}\n    \`\`\``,
    ),
  });
  assert.deepEqual(failures, []);
});

it("passes an <img> inside an HTML comment, where a tag search over the raw HTML finds it", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE('<!-- <img src="old.png"> -->'),
  });
  assert.deepEqual(failures, []);
});

it("reads frontmatter as YAML and fails malformed YAML once, where a line parser misses wrapped values, comments and quoted keys", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/valid.md":
      '---\n"title": Configure\ndescription:\n  Set the options\n  the module reads.\nmode: how-to # a comment\n---\n\nBody text for the page.\n',
    "docs/broken.md":
      "---\ntitle: [Configure\ndescription: D\nmode: how-to\n---\n\nBody text for the page.\n",
  });
  assert.deepEqual(failures, [
    "docs/broken.md:3: frontmatter is not valid YAML: Flow sequence in block collection must be sufficiently indented and end with a ]",
  ]);
});

it("exempts a code span after one that wraps onto the next line, where a span that stops at a newline pairs the wrong backticks", (t) => {
  const { failures } = run(t, {
    "README.md": README,
    "docs/page.md": PAGE(
      "Set `the old\nname` and `Vue 3.5` there.\n\n`open\n\nVue 3.6` stays prose.",
    ),
  });
  assert.deepEqual(failures, [
    'docs/page.md:12: "Vue 3.6" states a version in prose, point at the pin in package.json or .nvmrc',
  ]);
});
