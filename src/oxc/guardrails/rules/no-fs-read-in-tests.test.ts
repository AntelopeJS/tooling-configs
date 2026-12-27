import { RuleTester } from "oxlint/plugins-dev";

import { noFsReadInTestsRule } from "./no-fs-read-in-tests.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});
const error = { messageId: "fsRead" };

const HELPER = "frontend-vue/tests/helpers/sources.ts";

function sourceRead(path: string) {
  return { messageId: "sourceRead", data: { path } };
}

tester.run("antelopejs/no-fs-read-in-tests", noFsReadInTestsRule, {
  valid: [
    'import { writeFileSync } from "node:fs"; writeFileSync(path, result);',
    'import { readFileSync } from "./fixtures/reader"; readFileSync();',
    'import fs from "node:fs"; function use(fs: Reader) { fs.readFileSync(); }',
    "const fs = customReader; fs.readFileSync();",
    'import type { readFileSync } from "node:fs";',
    'import { type readFileSync } from "fs";',
    'import fs from "node:fs/promises"; fs.readFile("fixture");',
    {
      name: "a helper reads data the code under test ships",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
JSON.parse(readFileSync(new URL("../../locales/en.json", import.meta.url), "utf8"));`,
    },
    {
      name: "a helper reads a source file that is a test's own input",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
import { join } from "node:path";
readFileSync(join(import.meta.dirname, "sample.ts"), "utf8");
readFileSync(join(__dirname, "../fixtures/Card.vue"), "utf8");`,
    },
    {
      name: "a helper reads a path only its callers know",
      filename: HELPER,
      code: `import fs from "node:fs";
import { join } from "node:path";
export const readText = (path: string) => fs.readFileSync(path, "utf8");
export const layer = (root: string) => fs.readFileSync(join(root, "app/main.css"), "utf8");`,
    },
    {
      name: "dms@main:packages/dms-design/tests/helpers/layout.mjs:95, a stylesheet read by a parser",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
const LAYOUT = join(dirname(fileURLToPath(import.meta.url)), "../../layers/dms-layout/app");
const read = (file: string) => postcss.parse(readFileSync(join(LAYOUT, "assets/css", file), "utf8"));
read("main.css");`,
    },
    {
      name: "a helper called with a data file and a test input, where a rule pairs one call's directory with another call's file",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");
export const a = read("src", "data.json");
export const b = read("test/files", "sample.ts");`,
    },
    {
      name: "a helper reads the declarations of an installed package",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
readFileSync(new URL("../../node_modules/vue/index.d.ts", import.meta.url), "utf8");`,
    },
  ],
  invalid: [
    {
      name: "dms-saas@6303799:packages/dms-saas/test/layout-strip-reads.test.ts:1",
      code: `import { readFileSync } from "node:fs";
const STRIP_SOURCES = ["PastDueBanner.vue", "TrialEndingBanner.vue"].map(
  (file) =>
    readFileSync(
      new URL(\`../frontend-vue/app/components/\${file}\`, import.meta.url),
      "utf8",
    ),
);`,
      errors: [error],
    },
    {
      code: 'import { readdirSync as list } from "fs"; list(path);',
      errors: [error],
    },
    {
      code: 'import { readFileSync as read } from "node:fs"; read(path);',
      errors: [error],
    },
    {
      code: 'import * as fs from "fs"; fs.readFileSync(path);',
      errors: [error],
    },
    {
      code: 'import fs from "node:fs"; fs["readdirSync"](path);',
      errors: [error],
    },
    {
      code: 'import { default as fs } from "node:fs"; fs.readFileSync(path);',
      errors: [error],
    },
    {
      code: 'import fs = require("fs"); fs.readdirSync(path);',
      errors: [error],
    },
    {
      code: 'const { readFileSync: read } = require("fs"); read(path);',
      errors: [error],
    },
    {
      code: 'const { readdirSync, readFileSync } = require("node:fs");',
      errors: [error, error],
    },
    {
      code: 'const fs = require("node:fs"); fs.readFileSync(path);',
      errors: [error],
    },
    { code: 'require("fs").readdirSync(path);', errors: [error] },
    {
      code: 'import fs from "node:fs"; const { readFileSync: read } = fs;',
      errors: [error],
    },
    {
      name: "dms@main:packages/dms/frontend-vue/tests/helpers/canvas-chrome-sources.ts:4, a file name passed by the calls",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
function flowCanvasFile(name: string): string {
  return readFileSync(
    new URL(\`../../layers/flow-canvas/\${name}\`, import.meta.url),
    "utf8",
  );
}
export const CHROME_CSS = flowCanvasFile("canvasChrome.css");`,
      errors: [sourceRead("frontend-vue/layers/flow-canvas/canvasChrome.css")],
    },
    {
      name: "a helper called with a source file and a test input, where a rule drops every path of a helper called twice",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (dir: string, name: string) => readFileSync(join(dir, name), "utf8");
export const a = read("src", "Card.vue");
export const b = read("test/files", "sample.ts");`,
      errors: [sourceRead("src/Card.vue")],
    },
    {
      name: "dms@main:packages/dms/frontend-vue/tests/helpers/tableThemeSlot.ts:3",
      filename: HELPER,
      code: `import { readFileSync } from "node:fs";
const themeSource = readFileSync(
  new URL("../../layers/table/tableComponentTheme.ts", import.meta.url),
  "utf8",
);`,
      errors: [sourceRead("frontend-vue/layers/table/tableComponentTheme.ts")],
    },
    {
      name: "a CommonJS helper joins the path from a constant",
      filename: "tests/fixtures/sources.cjs",
      code: `const { readFileSync: read } = require("node:fs");
const path = require("node:path");
const ROOT = path.resolve(__dirname, "../..");
module.exports = read(path.join(ROOT, "src", "Card.vue"), "utf8");`,
      errors: [sourceRead("src/Card.vue")],
    },
    {
      name: "a helper reads from the working directory",
      filename: HELPER,
      code: 'import * as fs from "node:fs"; fs.readFileSync("src/greeting.ts");',
      errors: [sourceRead("src/greeting.ts")],
    },
  ],
});
