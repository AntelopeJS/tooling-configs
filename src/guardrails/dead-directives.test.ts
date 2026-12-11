import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { linkTsgolint } from "../oxc/helpers/tsgolint.ts";
import { formatBudget } from "./suppression-budget.ts";
import {
  bin,
  commit,
  linkOxlint,
  put,
  testRepo,
  usePreset,
} from "./helpers/test-repo.ts";

const CDN_REQUEST = (timeout: string) =>
  [
    "export async function request(url: string): Promise<string> {",
    "  // eslint-disable-next-line @typescript-eslint/no-implied-eval",
    '  const dynamicImport = new Function("specifier", "return import(specifier)");',
    "  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access",
    '  const fetch = (await dynamicImport("node-fetch")).default;',
    `  const timeoutMs = ${timeout};`,
    "  return String(await fetch(url, { timeoutMs }));",
    "}",
    "",
  ].join("\n");

const CDN_REASON =
  "with `module: commonjs` tsc rewrites a literal `import()` into `require()`, and `node-fetch` 3 is ESM-only, which `require()` cannot load on Node versions without `require(esm)`";

const CDN_FIXED = (timeout: string) =>
  [
    "export async function request(url: string): Promise<string> {",
    `  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- ${CDN_REASON}`,
    '  const dynamicImport = new Function("specifier", "return import(specifier)");',
    '  const fetch = (await dynamicImport("node-fetch")).default;',
    `  const timeoutMs = ${timeout};`,
    "  return String(await fetch(url, { timeoutMs }));",
    "}",
    "",
  ].join("\n");

const PAYMENT_SUPPORT = (teardown: string) =>
  [
    "declare function after(...args: unknown[]): void;",
    "declare function stop(): void;",
    "",
    teardown,
    "",
    "interface ProviderControl {",
    "  ledger(): string[];",
    "}",
    "",
    "// oxlint-disable-next-line typescript/no-require-imports -- the provider is plain CommonJS outside src",
    "export const provider: ProviderControl =",
    '  require("../../test/payment-provider").testControl;',
    "",
  ].join("\n");

const PAYMENT_TEARDOWN_BEFORE = "after(() => stop());";

const PAYMENT_TEARDOWN_AFTER = [
  "after(",
  '  "quiesce renewals before the runner tears down the database provider",',
  "  () => stop(),",
  ");",
].join("\n");

function linkTypeAware(root: string): void {
  linkOxlint(root);
  linkTsgolint(root);
}

/** A consumer on the shared preset, type-aware, with plugin specifiers redirected to the unbuilt source. */
function presetRepo(
  t: TestContext,
  files: Record<string, string>,
  rules: Record<string, number>,
): string {
  const root = testRepo(t);
  linkTypeAware(root);
  usePreset(root, true);
  put(
    root,
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "nodenext",
        target: "es2022",
        noEmit: true,
        types: [],
      },
      include: ["**/*.ts"],
    }),
  );
  put(
    root,
    "guardrails.suppressions.json",
    formatBudget({ rules, tsExpectError: 0, tsIgnore: 0, safety: 0 }),
  );
  for (const [path, content] of Object.entries(files)) put(root, path, content);
  commit(root);
  return root;
}

function head(root: string): string {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
}

function stage(root: string): void {
  execFileSync("git", ["add", "-A"], { cwd: root });
}

/** The full check against `base` after committing the change, and the staged check before committing it. */
function bothModes(root: string, change: () => void) {
  const base = head(root);
  change();
  stage(root);
  const staged = bin(root, "suppressions", ["--staged"]);
  commit(root);
  const full = bin(root, "suppressions", ["--base", base]);
  return { staged, full };
}

const CDN_BUDGET = {
  "@typescript-eslint/no-implied-eval": 1,
  "@typescript-eslint/no-unsafe-member-access": 1,
};

test("cdn#19: touching src/index.ts fails its dead no-unsafe-member-access directive and keeps its live no-implied-eval one, in both modes", (t) => {
  const root = presetRepo(
    t,
    { "src/index.ts": CDN_REQUEST("timeout ?? 1000") },
    CDN_BUDGET,
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "src/index.ts", CDN_REQUEST("timeout ?? 30_000")),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /src\/index\.ts:4: `eslint-disable-next-line @typescript-eslint\/no-unsafe-member-access` suppresses nothing.*Fix: delete the directive/u,
    );
    assert.doesNotMatch(result.stderr, /src\/index\.ts:2: /u);
  }
});

test("cdn#19 fixed: deleting the dead directive passes and needs no raise", (t) => {
  const root = presetRepo(
    t,
    { "src/index.ts": CDN_REQUEST("timeout ?? 1000") },
    CDN_BUDGET,
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "src/index.ts", CDN_FIXED("timeout ?? 30_000")),
  );
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(full.status, 0, full.stderr);
});

test("payment-subscriptions#13: touching src/test/support.ts fails its dead directive for typescript/no-require-imports, a rule the preset does not enable", (t) => {
  const root = presetRepo(
    t,
    { "src/test/support.ts": PAYMENT_SUPPORT(PAYMENT_TEARDOWN_BEFORE) },
    { "typescript/no-require-imports": 1 },
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "src/test/support.ts", PAYMENT_SUPPORT(PAYMENT_TEARDOWN_AFTER)),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /src\/test\/support\.ts:13: `oxlint-disable-next-line typescript\/no-require-imports` suppresses nothing.*Fix: delete the directive/u,
    );
  }
});

test("a dead directive in a file the change does not touch is left to the burn-down, as on a pack upgrade", (t) => {
  const root = presetRepo(
    t,
    {
      "src/index.ts": CDN_REQUEST("timeout ?? 1000"),
      "src/test/support.ts": PAYMENT_SUPPORT(PAYMENT_TEARDOWN_BEFORE),
    },
    { ...CDN_BUDGET, "typescript/no-require-imports": 1 },
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "src/other.ts", "export const other = 1;\n"),
  );
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(full.status, 0, full.stderr);
});

const TRACE = (result: number) =>
  [
    "export function trace(): number {",
    "  // oxlint-disable-next-line eslint/no-debugger, eslint/no-console -- the debugger statement pauses the trace probe here",
    "  debugger;",
    "  /* oxlint-disable eslint/no-debugger, eslint/no-console -- the probe below pauses twice for the trace harness */",
    "  debugger;",
    "  /* oxlint-enable eslint/no-debugger, eslint/no-console */",
    `  return ${result};`,
    "}",
    "",
  ].join("\n");

test("a dead rule in a block disable and in a directive naming two rules fails at the directive, naming the rule to drop", (t) => {
  const root = presetRepo(
    t,
    { "src/debug.ts": TRACE(1) },
    {
      "eslint/no-console": 2,
      "eslint/no-debugger": 2,
    },
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "src/debug.ts", TRACE(2)),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /src\/debug\.ts:2: `oxlint-disable-next-line eslint\/no-console` suppresses nothing.*Fix: drop `eslint\/no-console` from the directive/u,
    );
    assert.match(
      result.stderr,
      /src\/debug\.ts:4: `oxlint-disable eslint\/no-console` suppresses nothing/u,
    );
    assert.doesNotMatch(result.stderr, /no-debugger` suppresses nothing/u);
  }
});

const HTML = (value: number) =>
  `// eslint-disable-next-line vue/no-v-html -- the markup comes from the sanitized CMS renderer\nexport const html = ${value};\n`;

test("an eslint-disable directive under an ESLint config is left to ESLint, which may run the rule", (t) => {
  const root = presetRepo(
    t,
    {
      "frontend-vue/eslint.config.mjs": "export default [];\n",
      "frontend-vue/utils/html.ts": HTML(1),
    },
    { "vue/no-v-html": 1 },
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "frontend-vue/utils/html.ts", HTML(2)),
  );
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(full.status, 0, full.stderr);
});

const RUNTIME = (extra: string[]) =>
  [
    "export function compile(source: string): unknown {",
    "  // oxlint-disable-next-line typescript/no-implied-eval -- the query console compiles the admin's own query text",
    "  return new Function(source);",
    "}",
    "",
    "export function compileLegacy(source: string): unknown {",
    "  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the legacy console compiles the same query text",
    "  return new Function(source);",
    "}",
    ...extra,
    "",
  ].join("\n");

const DEAD_CONSOLE = [
  "// oxlint-disable-next-line eslint/no-console -- the probe logs its result",
  "export const probe = 1;",
];

/** A DMS frontend whose tsconfig extends the generated `.dms-types`, absent as while `prepare-types` rewrites it. */
function ungeneratedRepo(t: TestContext, extra: string[] = []): string {
  return presetRepo(
    t,
    {
      "frontend-vue/tsconfig.json": JSON.stringify({
        extends: "./.dms-types/tsconfig.json",
        include: ["**/*.ts"],
      }),
      "frontend-vue/app/runtime.ts": RUNTIME(extra),
    },
    {
      "typescript/no-implied-eval": 1,
      "@typescript-eslint/no-implied-eval": 1,
      "eslint/no-console": 1,
    },
  );
}

test("dms-database#260: needed type-aware directives under a tsconfig that cannot load, in the oxlint and @typescript-eslint spellings, are not judged, and the check says why, where a check that drops oxlint's tsconfig error or matches only oxlint's rule names calls them dead", (t) => {
  const root = ungeneratedRepo(t);
  const { staged, full } = bothModes(root, () =>
    put(root, "frontend-vue/app/runtime.ts", `${RUNTIME([])}\n`),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /frontend-vue\/tsconfig\.json cannot load \(.*\.dms-types.*\), so oxlint ran no type-aware rule on the files it covers\. Not judged: frontend-vue\/app\/runtime\.ts:2 `oxlint-disable-next-line typescript\/no-implied-eval`, frontend-vue\/app\/runtime\.ts:7 `eslint-disable-next-line @typescript-eslint\/no-implied-eval`\./u,
    );
  }
});

const ALIASED = (alias: string, note: string) =>
  [
    "export function compile(source: string): unknown {",
    `  // eslint-disable-next-line ${alias}/no-implied-eval -- the query console compiles the admin's own query text${note}`,
    "  return new Function(source);",
    "}",
    "",
  ].join("\n");

for (const alias of ["typescript-eslint", "eslint-plugin-typescript"]) {
  test(`a needed type-aware directive spelled ${alias}/ under a tsconfig that cannot load is not judged, where a check that maps only the typescript/ and @typescript-eslint/ spellings calls it dead`, (t) => {
    const root = presetRepo(
      t,
      {
        "frontend-vue/tsconfig.json": JSON.stringify({
          extends: "./.dms-types/tsconfig.json",
          include: ["**/*.ts"],
        }),
        "frontend-vue/app/runtime.ts": ALIASED(alias, ""),
      },
      { [`${alias}/no-implied-eval`]: 1 },
    );
    const { staged, full } = bothModes(root, () =>
      put(root, "frontend-vue/app/runtime.ts", ALIASED(alias, ".")),
    );
    for (const result of [staged, full]) {
      assert.equal(result.status, 0, result.stderr);
      assert.match(
        result.stdout,
        new RegExp(
          `Not judged: frontend-vue/app/runtime\\.ts:2 \`eslint-disable-next-line ${alias}/no-implied-eval\`\\.`,
          "u",
        ),
      );
    }
  });
}

test("under a tsconfig that cannot load, a dead directive for a rule that ran still fails, where a check that skips the whole file passes it", (t) => {
  const root = ungeneratedRepo(t, DEAD_CONSOLE);
  const { staged, full } = bothModes(root, () =>
    put(root, "frontend-vue/app/runtime.ts", `${RUNTIME(DEAD_CONSOLE)}\n`),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /frontend-vue\/app\/runtime\.ts:10: `oxlint-disable-next-line eslint\/no-console` suppresses nothing\. Fix: delete the directive\./u,
    );
    assert.doesNotMatch(result.stderr, /no-implied-eval/u);
  }
});

const PARSER = (body: string) =>
  [
    "// oxlint-disable-next-line eslint/no-console -- the parser probe logs its own input",
    `console.log(${body});`,
    "",
  ].join("\n");

test("a touched file with a directive that oxlint cannot parse fails with the parser error", (t) => {
  const root = presetRepo(
    t,
    { "src/probe.ts": PARSER("1") },
    { "eslint/no-console": 1 },
  );
  const { staged, full } = bothModes(root, () =>
    put(root, "src/probe.ts", PARSER("(")),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /src\/probe\.ts:2:\d+: oxlint cannot check the directives here: Empty parenthesized expression\./u,
    );
  }
});

test("a touched file with a directive that oxlint cannot open as UTF-8 fails with oxlint's error, naming the file", (t) => {
  const root = presetRepo(
    t,
    { "src/latin.ts": PARSER('"a"') },
    { "eslint/no-console": 1 },
  );
  const { staged, full } = bothModes(root, () =>
    writeFileSync(
      join(root, "src/latin.ts"),
      Buffer.concat([Buffer.from(PARSER('"')), Buffer.from([0xff])]),
    ),
  );
  for (const result of [staged, full]) {
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /oxlint cannot check the directives here: .*src[\\/]latin\.ts.*(?:valid UTF-8|invalid utf-8)/u,
    );
  }
});
