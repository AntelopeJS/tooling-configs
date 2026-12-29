import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Writes `files` into a fresh checkout directory removed after the test. */
export function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "docs-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  return { root, write };
}

/** Renders a fenced code block with surrounding blank lines. */
export const fence = (language, code) =>
  `\n\n\`\`\`${language}\n${code}\n\`\`\`\n`;
/** A checkout with a NodeNext package, a strict tsconfig, and a linked TypeScript. */
export function typescriptFixture(t, text, files = {}) {
  const setup = fixture(t, {
    "README.md": text,
    "package.json": '{"type":"module"}',
    "src/value.ts":
      "export const answer: number = 42; export type Answer = number;",
    "src/index.ts": 'export { answer, type Answer } from "./value.js";',
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "NodeNext",
        target: "ES2022",
        types: [],
        skipLibCheck: true,
        noCheck: true,
      },
      include: ["src/**/*.ts"],
    }),
    ...files,
  });
  mkdirSync(join(setup.root, "node_modules"), { recursive: true });
  const require = createRequire(import.meta.url);
  symlinkSync(
    dirname(require.resolve("typescript/package.json")),
    join(setup.root, "node_modules/typescript"),
    "dir",
  );
  return setup;
}

/** The JavaScript entry of typescript@7.0.2, which exposes only its version: no `ts.sys`, no `ts.readConfigFile`. */
const TYPESCRIPT_7_FILES = {
  "node_modules/typescript/package.json": JSON.stringify({
    name: "typescript",
    version: "7.0.2",
    exports: { ".": "./lib/version.cjs", "./package.json": "./package.json" },
  }),
  "node_modules/typescript/lib/version.cjs":
    'const { version } = require("../package.json");\nexports.version = version;\nexports.versionMajorMinor = "7.0";\n',
};

/** A checkout whose `typescript` is the TypeScript 7 entry. */
export function typescript7Fixture(t, text) {
  return fixture(t, {
    "README.md": text,
    "package.json": '{"type":"module"}',
    "src/index.ts": "export const answer: number = 42;",
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, module: "NodeNext", types: [] },
      include: ["src/**/*.ts"],
    }),
    ...TYPESCRIPT_7_FILES,
  });
}

/** Resolves the Vale binary and `node:test` skip option, throwing in CI when Vale is missing. */
export function valeContext() {
  const bin = process.env.VALE_BIN ?? "vale";
  const available = spawnSync(bin, ["--version"]).status === 0;
  if (!available && process.env.CI)
    throw new Error(
      "Vale is not installed: run actions/docs/install-vale.sh and set VALE_BIN",
    );
  return {
    bin,
    option: { skip: available ? false : "Vale is not installed" },
  };
}

/** Zips a one-line file named `name` with PowerShell and returns the zip bytes; Windows only. */
export function zipFixture(t, name) {
  const { root, write } = fixture(t, {});
  write(name, "echo stub-vale\n");
  const zip = join(root, "fixture.zip");
  execFileSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Compress-Archive -LiteralPath '${join(root, name)}' -DestinationPath '${zip}'`,
  ]);
  return readFileSync(zip);
}
