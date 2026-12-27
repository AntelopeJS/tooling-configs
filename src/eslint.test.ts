import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { ESLint } from "eslint";

import { antelopeNuxtConfig } from "./eslint.ts";

test("Nuxt resolves every warning severity to error while preserving options and off", async () => {
  const configs = await antelopeNuxtConfig({
    rules: {
      "no-console": "warn",
      "no-debugger": 1,
      eqeqeq: ["warn", "always", { null: "ignore" }],
      curly: [1, "multi-line"],
      "no-alert": "off",
      "no-empty": [0, { allowEmptyCatch: true }],
    },
  }).append(
    { name: "global-ignores", ignores: ["cache/**"] },
    {
      rules: {
        "no-console": "warn",
        "no-debugger": 1,
        eqeqeq: ["warn", "always", { null: "ignore" }],
        curly: [1, "multi-line"],
        "no-alert": "off",
        "no-empty": [0, { allowEmptyCatch: true }],
        "no-var": "warn",
      },
    },
  );
  const rules = Object.assign({}, ...configs.map((config) => config.rules));
  assert.equal(rules["no-console"], "error");
  assert.equal(rules["no-debugger"], "error");
  assert.deepEqual(rules.eqeqeq, ["error", "always", { null: "ignore" }]);
  assert.deepEqual(rules.curly, ["error", "multi-line"]);
  assert.equal(rules["no-var"], "error");
  assert.equal(rules["no-alert"], "off");
  assert.deepEqual(rules["no-empty"], [0, { allowEmptyCatch: true }]);
  const globalIgnores = configs.find(
    (config) => config.name === "global-ignores",
  );
  assert(globalIgnores);
  assert(
    !("rules" in globalIgnores),
    "An ignores-only config must keep global ignore semantics",
  );
  for (const config of configs) {
    for (const rule of Object.values(config.rules ?? {})) {
      const severity = Array.isArray(rule) ? rule[0] : rule;
      assert.notEqual(severity, "warn");
      assert.notEqual(severity, 1);
    }
  }
});

async function lintVueProject(typeAware: boolean) {
  const root = mkdtempSync(join(tmpdir(), "antelope-eslint-"));
  const cwd = process.cwd();
  try {
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          module: "esnext",
          moduleResolution: "bundler",
        },
        include: ["*.ts", "*.vue"],
      }),
    );
    writeFileSync(
      join(root, "load.ts"),
      "export async function load(): Promise<number> {\n  return 1;\n}\nload();\n",
    );
    writeFileSync(
      join(root, "Subject.vue"),
      '<script setup lang="ts">\nimport { load } from "./load";\nconst parsed: number = JSON.parse("1");\nload();\n</script>\n\n<template><div>{{ parsed }}</div></template>\n',
    );
    if (typeAware) process.chdir(root);
    const config = antelopeNuxtConfig(
      typeAware ? { typeAware: { tsconfigRootDir: root } } : {},
    );
    process.chdir(cwd);
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: await config,
    });
    const results = await eslint.lintFiles(["load.ts", "Subject.vue"]);
    return results.flatMap((result) =>
      result.messages.map(
        (message) =>
          `${result.filePath.slice(root.length + 1)}:${message.line} ${message.ruleId ?? message.message}`,
      ),
    );
  } finally {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  }
}

test("typeAware runs the type-aware rules on .vue script blocks with types from sibling files, from a directory without typescript, and leaves .ts files to oxlint", async () => {
  assert.deepEqual(await lintVueProject(true), [
    "Subject.vue:3 @typescript-eslint/no-unsafe-assignment",
    "Subject.vue:4 @typescript-eslint/no-floating-promises",
  ]);
});

test("without typeAware no rule needs type information", async () => {
  assert.deepEqual(await lintVueProject(false), []);
});

const COMMENT_RULE_BODY = `function run(maybe: string | undefined, raw: unknown): number {
  const x = maybe!;
  const y = raw as number;
  // SAFETY: the caller passed a number.
  const w = raw as number;
  // SAFETY: the caller passed a string.
  // The key was checked before the call.
  const z = maybe!;
  /** A local. */
  const doc = 1;
  let total = 0;
  // SAFETY: the caller passed an array.
  if (z) {
    for (const part of raw as string[]) total += part.length;
  }
  return x.length + y + w + z.length + doc + total;
}
`;

async function lintCommentRules() {
  const root = mkdtempSync(join(tmpdir(), "antelope-eslint-"));
  try {
    writeFileSync(join(root, "run.ts"), `export ${COMMENT_RULE_BODY}`);
    writeFileSync(
      join(root, "Run.vue"),
      `<script setup lang="ts">\n${COMMENT_RULE_BODY}</script>\n\n<template><div>{{ run("a", 1) }}</div></template>\n`,
    );
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: await antelopeNuxtConfig(),
    });
    const results = await eslint.lintFiles(["run.ts", "Run.vue"]);
    return results.flatMap((result) =>
      result.messages.map(
        (message) =>
          `${result.filePath.slice(root.length + 1)}:${message.line} ${message.ruleId} ${message.messageId}`,
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the comment rules report an unexplained assertion, one under a SAFETY comment on an enclosing if, and a detached TSDoc block in .ts and .vue, and accept SAFETY comments, one block or a run of lines", async () => {
  const safety =
    "anti-slop/require-safety-comment-for-type-assertion missingSafetyComment";
  assert.deepEqual(await lintCommentRules(), [
    `run.ts:2 ${safety}`,
    `run.ts:3 ${safety}`,
    "run.ts:9 antelopejs/no-comments detachedDoc",
    `run.ts:14 ${safety}`,
    `Run.vue:3 ${safety}`,
    `Run.vue:4 ${safety}`,
    "Run.vue:10 antelopejs/no-comments detachedDoc",
    `Run.vue:15 ${safety}`,
  ]);
});

async function lintVueText(code: string): Promise<string[]> {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: await antelopeNuxtConfig(),
  });
  const [result] = await eslint.lintText(code, {
    filePath: join(process.cwd(), "components/Doc.vue"),
  });
  assert(result);
  return result.messages.map(
    (message) => `${message.line} ${message.ruleId} ${message.messageId}`,
  );
}

test("a .vue script block may open with a module doc, as under oxlint, and one after code is still detached", async () => {
  const setup =
    '<script setup lang="ts">\n/** @packageDocumentation */\nimport { ref } from "vue";\nconst a = ref(1);\n</script>\n';
  assert.deepEqual(
    await lintVueText(`${setup}\n<template><div>{{ a }}</div></template>\n`),
    [],
  );
  assert.deepEqual(
    await lintVueText(
      `<script lang="ts">\nexport const b = 2;\n</script>\n${setup}\n<template><div>{{ a }}{{ b }}</div></template>\n`,
    ),
    [],
  );
  assert.deepEqual(
    await lintVueText(
      '<script setup lang="ts">\nimport { ref } from "vue";\nconst a = ref(1);\n/** @packageDocumentation */\nconsole.log(a);\n</script>\n',
    ),
    ["4 antelopejs/no-comments detachedDoc"],
  );
});

async function lintComposable(
  config: ReturnType<typeof antelopeNuxtConfig>,
): Promise<string[]> {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: await config,
  });
  const [result] = await eslint.lintText(
    'import { ref } from "vue";\n\nconst open = ref(false);\n\nexport function useOpen(): number {\n  let count = 0;\n  count = 1;\n  if (open) return count;\n  return 1;\n  useOpen();\n}\n',
    { filePath: join(process.cwd(), "composables/useOpen.ts") },
  );
  assert(result);
  return result.messages.map(
    (message) => `${message.line} ${message.ruleId ?? message.message}`,
  );
}

test("a .ts composable gets no-unreachable and the Vue script rules and keeps the core rules the Vue block turns off", async () => {
  assert.deepEqual(await lintComposable(antelopeNuxtConfig()), [
    "6 no-useless-assignment",
    "8 vue/no-ref-as-operand",
    "10 no-unreachable",
  ]);
});

test("a layer's appended rules still win over the Vue script rules in .ts files", async () => {
  assert.deepEqual(
    await lintComposable(
      antelopeNuxtConfig().append({
        rules: { "vue/no-ref-as-operand": "off" },
      }),
    ),
    ["6 no-useless-assignment", "10 no-unreachable"],
  );
});

async function lintTwoComponents(file: string): Promise<string[]> {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: await antelopeNuxtConfig(),
  });
  const [result] = await eslint.lintText(
    'import { defineComponent } from "vue";\n\nexport const a = defineComponent({ name: "ChildStub" });\nexport const b = defineComponent({ name: "RootHost" });\n',
    { filePath: join(process.cwd(), file) },
  );
  assert(result);
  return result.messages.map((message) => message.ruleId ?? message.message);
}

test("two defineComponent calls pass in test files and still fail in a source file", async () => {
  assert.deepEqual(await lintTwoComponents("components/Mount.test.ts"), []);
  assert.deepEqual(await lintTwoComponents("tests/mount.ts"), []);
  assert.deepEqual(await lintTwoComponents("components/mount.ts"), [
    "vue/one-component-per-file",
    "vue/one-component-per-file",
  ]);
});

test("a rule in options.rules that the shared set leaves out reports in .ts and .vue files at error, where an override of configured rules alone drops it", async () => {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: await antelopeNuxtConfig({
      rules: { "no-console": "warn", "vue/no-v-html": "error" },
    }),
  });
  const lint = async (file: string, code: string): Promise<string[]> => {
    const [result] = await eslint.lintText(code, {
      filePath: join(process.cwd(), file),
    });
    assert(result);
    return result.messages.map(
      (message) => `${message.line} ${message.ruleId} ${message.severity}`,
    );
  };
  assert.deepEqual(await lint("utils/log.ts", "console.log(1);\n"), [
    "1 no-console 2",
  ]);
  assert.deepEqual(
    await lint(
      "components/Raw.vue",
      '<script setup lang="ts">\nconst html = "<b>a</b>";\nconsole.log(html);\n</script>\n\n<template><div v-html="html" /></template>\n',
    ),
    ["3 no-console 2", "6 vue/no-v-html 2"],
  );
});

test("a rule in options.rules whose plugin no config registers is refused by name, where ESLint names only the missing plugin", async () => {
  await assert.rejects(
    async () => antelopeNuxtConfig({ rules: { "nope/rule": "error" } }),
    /the rule nope\/rule needs the plugin nope, which no config registers/,
  );
});
