import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuleTester } from "oxlint/plugins-dev";

import { noOptionalDependencyValueImportRule } from "./no-optional-dependency-value-import.ts";

const base = mkdtempSync(join(tmpdir(), "antelope-optional-import-"));
mkdirSync(join(base, "src"), { recursive: true });
writeFileSync(
  join(base, "package.json"),
  JSON.stringify({
    name: "@antelopejs/demo",
    dependencies: { "required-pkg": "1.0.0" },
    optionalDependencies: { sharp: "^0.33.0", "@scope/native": "1.0.0" },
  }),
);
const filename = join(base, "src/index.ts");
const testFiles = [
  "src/clock.test.ts",
  "src/a.spec.ts",
  "src/test/helpers/automation.ts",
  "test/helpers/automation.ts",
  "tests/run.test.ts",
  "src/__tests__/x.ts",
].map((file) => join(base, file));

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});
const error = { messageId: "valueImport" };

tester.run(
  "antelopejs/no-optional-dependency-value-import",
  noOptionalDependencyValueImportRule,
  {
    valid: [
      ...testFiles.map((file) => ({
        name: `a value import in the test file ${file.slice(base.length + 1)}`,
        code: `import sharp from "sharp";`,
        filename: file,
      })),
      { code: `import sharp from "required-pkg";`, filename },
      { code: `import { x } from "./sharp";`, filename },
      { code: `import { x } from "sharp-extras";`, filename },
      { code: `import type { Sharp } from "sharp";`, filename },
      { code: `import { type Sharp } from "sharp";`, filename },
      { code: `export type { Sharp } from "sharp";`, filename },
      {
        name: "a dynamic import inside a function is the guarded form",
        code: `async function load() { return import("sharp"); }`,
        filename,
      },
      {
        code: `const load = async () => (await import("@scope/native")).default;`,
        filename,
      },
      { code: `function load() { return require("sharp"); }`, filename },
      {
        name: "a require in a try block handles the missing package",
        code: `let sharp; try { sharp = require("sharp"); } catch {}`,
        filename,
      },
      {
        code: `import sharp from "sharp";`,
        filename: "/nonexistent/dir/index.ts",
      },
    ],
    invalid: [
      {
        name: "production source whose name merely contains test is still checked",
        code: `import sharp from "sharp";`,
        filename: join(base, "src/contest.ts"),
        errors: [error],
      },
      {
        name: "dms-media#286: a top-level value import of an optional package",
        code: `import sharp from "sharp";`,
        filename,
        errors: [error],
      },
      {
        code: `import { a, type B } from "@scope/native/sub";`,
        filename,
        errors: [error],
      },
      { code: `import "sharp";`, filename, errors: [error] },
      { code: `export { default } from "sharp";`, filename, errors: [error] },
      { code: `export * from "sharp";`, filename, errors: [error] },
      { code: `import sharp = require("sharp");`, filename, errors: [error] },
      {
        name: "a top-level await import loads with the module",
        code: `const sharp = await import("sharp");`,
        filename,
        errors: [error],
      },
      { code: `const sharp = require("sharp");`, filename, errors: [error] },
      {
        name: "a catch handler does not guard the load",
        code: `try {} catch { require("sharp"); }`,
        filename,
        errors: [error],
      },
    ],
  },
);
