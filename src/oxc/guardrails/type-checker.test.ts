import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import { typedFile, typeQuestion } from "./type-checker.ts";

const SCRIPT = 'const a: string = "x";\nvoid a;';

const COMPONENTS = {
  tsx: `<script setup lang="tsx">${SCRIPT}</script>\n`,
  ts: `<script setup lang="ts" >${SCRIPT}</script>\n`,
};

const SITES = ["a", "b", "c"];

const SHARED_DECLARATION = "export interface Shared { a: string }\n";

const SITE_COMPONENT =
  '<script setup lang="ts">\nimport type { Shared } from "#shared";\nconst value: Shared = { a: "x" };\nvoid value;\n</script>\n';

test("a file that the programs of tsconfigs in different directories, each declaring its own `paths`, all read is parsed once for all of them, as in a monorepo whose Nuxt sites each generate a tsconfig over shared layers and packages (fails if the parse cache keys a file by the directory that declares `paths`, so the heap holds one copy of every shared file per site and runs out as sites are added)", () => {
  const root = mkdtempSync(join(tmpdir(), "antelope-typed-file-"));
  try {
    mkdirSync(join(root, "shared"));
    writeFileSync(join(root, "shared/types.d.ts"), SHARED_DECLARATION);
    const shared = SITES.map((site) => {
      mkdirSync(join(root, site, "app"), { recursive: true });
      writeFileSync(
        join(root, site, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            types: [],
            paths: { "#shared": ["../shared/types.d.ts"] },
          },
          include: ["app/**/*.vue"],
        }),
      );
      const component = join(root, site, "app/X.vue");
      writeFileSync(component, SITE_COMPONENT);
      const typed = typedFile(component, SITE_COMPONENT);
      const imported = typed?.sourceFile.statements.find(
        ts.isImportDeclaration,
      );
      return (
        imported &&
        typed?.checker
          .getSymbolAtLocation(imported.moduleSpecifier)
          ?.declarations?.[0]?.getSourceFile()
      );
    });
    assert.equal(shared[0]?.text, SHARED_DECLARATION);
    assert.equal(new Set(shared).size, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a component whose script switches between lang tsx and lang ts in one process, with the same script view, is typed as JSX, then as TypeScript, then as JSX again (fails if the parse cache keeps one kind per path and throws when it changes, or a cached program is reused for the same text in another kind)", () => {
  const root = mkdtempSync(join(tmpdir(), "antelope-typed-file-"));
  try {
    mkdirSync(join(root, "app"));
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, jsx: "preserve", types: [] },
        include: ["app/**/*.vue"],
      }),
    );
    const component = join(root, "app/X.vue");
    const variants = [COMPONENTS.tsx, COMPONENTS.ts, COMPONENTS.tsx].map(
      (text) => {
        writeFileSync(component, text);
        return typedFile(component, text)?.sourceFile.languageVariant;
      },
    );
    assert.deepEqual(variants, [
      ts.LanguageVariant.JSX,
      ts.LanguageVariant.Standard,
      ts.LanguageVariant.JSX,
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A repository of one directory per `packages` entry, each with its own tsconfig, whose compiler options differ in `module`, and the files the entry names. */
function packagesOf(
  packages: Record<string, { module: string; files: Record<string, string> }>,
) {
  const root = mkdtempSync(join(tmpdir(), "antelope-typed-file-"));
  for (const [name, { module, files }] of Object.entries(packages)) {
    mkdirSync(join(root, name));
    writeFileSync(
      join(root, name, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          types: [],
          allowJs: true,
          noEmit: true,
          jsx: "preserve",
          module,
        },
        include: ["*"],
      }),
    );
    for (const [file, text] of Object.entries(files))
      writeFileSync(join(root, name, file), text);
  }
  return {
    path: (file: string) => join(root, file),
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("a JavaScript or TSX file asked about twice is typed by one program (fails if a file whose extension means JSX never matches its cached parse, so each question about it rebuilds the program of its tsconfig)", () => {
  const files = {
    "a.js": "export const a = 1;\n",
    "b.mjs": "export const b = 1;\n",
    "c.tsx": "export const c = 1;\n",
  };
  const repo = packagesOf({ app: { module: "esnext", files } });
  try {
    const programs = Object.entries(files).flatMap(([file, text]) =>
      [1, 2].map(() => typedFile(repo.path(`app/${file}`), text)?.program),
    );
    assert.notEqual(programs[0], undefined);
    assert.equal(new Set(programs).size, 1);
  } finally {
    repo.remove();
  }
});

test("the program of a tsconfig is collected once a file of another tsconfig is typed (fails if the lint run holds one program per tsconfig, so the heap grows with each of them until oxlint dies)", async () => {
  const text = "export const value = 1;\n";
  const repo = packagesOf({
    app: { module: "esnext", files: { "a.ts": text } },
    tools: { module: "nodenext", files: { "b.ts": text } },
  });
  try {
    const held = (file: string) => {
      const typed = typedFile(repo.path(file), text);
      assert.notEqual(typed, undefined);
      return [typed?.program, typed?.sourceFile].map(
        (value) => new WeakRef(value ?? {}),
      );
    };
    const dropped = held("app/a.ts");
    held("tools/b.ts");
    await new Promise((resolve) => setImmediate(resolve));
    setFlagsFromString("--expose-gc");
    runInNewContext("gc")();
    assert.deepEqual(
      dropped.map((reference) => reference.deref() === undefined),
      [true, true],
    );
  } finally {
    repo.remove();
  }
});

test("a question about a file whose program was dropped is answered from what that program recorded, and a changed text by a new program (fails if each switch between tsconfigs builds the program again, or an edited file gets the answer of its old text)", () => {
  const text = "export const value = 1;\n";
  const edited = 'export const value = "";\n';
  const repo = packagesOf({
    app: { module: "esnext", files: { "a.ts": text } },
    tools: { module: "nodenext", files: { "b.ts": text } },
  });
  try {
    const typeOf = typeQuestion({
      matches: ts.isIdentifier,
      mayAsk: () => true,
      answer: ({ checker }, name) =>
        checker.typeToString(checker.getTypeAtLocation(name)),
    });
    const ask = (file: string, source: string) =>
      typeOf(repo.path(file), source, [13, 18]);
    const toolsProgram = () =>
      typedFile(repo.path("tools/b.ts"), text)?.program;
    typedFile(repo.path("app/a.ts"), text);
    const held = toolsProgram();
    assert.notEqual(held, undefined);
    assert.equal(ask("app/a.ts", text), "1");
    assert.equal(toolsProgram(), held);
    assert.equal(ask("app/a.ts", edited), '""');
    assert.notEqual(toolsProgram(), held);
  } finally {
    repo.remove();
  }
});
