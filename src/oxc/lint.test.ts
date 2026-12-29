import assert from "node:assert/strict";
import { test } from "node:test";

import type { OxlintConfig } from "oxlint";

import { lintProject } from "./helpers/lint-project.ts";
import { antelopePreset } from "./lint.ts";
import { isRolloutRule, RULE_ROLLOUT, ruleSeverity } from "./rollout.ts";

test("generated roots are ignored but authored build and output directories are linted", () => {
  const project = lintProject();
  try {
    project.write(
      "oxlint.config.ts",
      `
import { ANTELOPE_IGNORE_PATTERNS } from ${JSON.stringify(new URL("./lint.ts", import.meta.url).href)};
export default {
  ignorePatterns: ANTELOPE_IGNORE_PATTERNS,
  rules: { "eslint/max-params": ["error", { max: 1 }] },
};
`,
    );
    const source = "export function many(a, b) { return [a, b]; }\n";
    for (const path of [
      "dist/a.ts",
      "build/a.ts",
      "output/a.ts",
      ".output/a.ts",
      ".dms-types/a.ts",
      "frontend-vue/.dms-types.next.4242/layers/a.ts",
      "frontend-vue/.dms-types.previous.4242/a.ts",
      "src/.dms-typesetting/a.ts",
      "src/core/build/a.ts",
      "src/core/output/a.ts",
      "test/cli/output/a.ts",
    ])
      project.write(path, source);
    const result = project.run();
    assert.deepEqual(
      result.diagnostics
        .map((diagnostic: { filename: string }) => diagnostic.filename)
        .sort(),
      [
        "src/.dms-typesetting/a.ts",
        "src/core/build/a.ts",
        "src/core/output/a.ts",
        "test/cli/output/a.ts",
      ],
      JSON.stringify(result),
    );
  } finally {
    project.remove();
  }
});

test("test globs require assertions without framework imports or filename suffixes", () => {
  const project = lintProject();
  try {
    const empty = 'it("missing", () => { run(); });';
    for (const path of ["a.test.ts", "b.spec.js", "__tests__/a.ts"])
      project.write(path, empty);
    for (const path of ["test/foo.ts", "tests/a.ts"])
      project.write(path, empty);
    project.write("source.ts", empty);
    project.write(
      "valid.test.ts",
      `
it("chai", () => { expect(1).to.equal(1); });
it("node", () => { assert.equal(1, 1); });
it("helper", () => { expectFailure(run); });
it("helper", () => { assertRetryable(run()); });
it("helper", () => { expectRejection(run); });
it("sinon", () => { sinon.assert.calledOnce(spy); });
it("supertest", () => { return request(app).get("/").expect(200); });
it("should", () => { response.should.equal(200); });
it("should call", () => { should(response).equal(200); });
it("parameterized", () => {
  if (flag) expect(fn()).toBe(1);
  else expect(fn()).toBe(2);
});
export function assertionHelper() { expect(1, "a Chai or Vitest message").to.equal(1); }
`,
    );
    const result = project.run();
    const missing = result.diagnostics.filter(
      (diagnostic: { code: string }) =>
        diagnostic.code === "antelopejs(require-assertion)",
    );
    assert.deepEqual(
      missing
        .map((diagnostic: { filename: string }) => diagnostic.filename)
        .sort(),
      ["__tests__/a.ts", "a.test.ts", "b.spec.js", "test/foo.ts", "tests/a.ts"],
      JSON.stringify(result),
    );
    assert.equal(
      result.diagnostics.filter((diagnostic: { code: string }) =>
        diagnostic.code.startsWith("jest("),
      ).length,
      0,
    );
  } finally {
    project.remove();
  }
});

test("fixture, helper and locale directories can read data, not source files, while tests can read neither", () => {
  const project = lintProject();
  try {
    const source =
      'import { readFileSync } from "node:fs"; export const text = readFileSync("fixture.json", "utf8");';
    for (const path of [
      "a.test.ts",
      "test/fixtures/a.ts",
      "tests/helpers/a.ts",
      "__tests__/locales/a.ts",
      "source.ts",
    ])
      project.write(path, source);
    project.write(
      "tests/helpers/b.ts",
      source.replace("fixture.json", "source.ts"),
    );
    const result = project.run();
    const reads = result.diagnostics.filter(
      (diagnostic: { code: string }) =>
        diagnostic.code === "antelopejs(no-fs-read-in-tests)",
    );
    assert.deepEqual(
      reads.map(({ filename }: { filename: string }) => filename).sort(),
      ["a.test.ts", "tests/helpers/b.ts"],
      JSON.stringify(result),
    );
  } finally {
    project.remove();
  }
});

test("the preset bans @ts-ignore but keeps @ts-expect-error with a reason", () => {
  const project = lintProject();
  try {
    project.write(
      "src/legacy.ts",
      "// @ts-ignore\nexport const ignored: number = 'x';\n// @ts-expect-error a legacy string id\nexport const expected: number = 'y';\n",
    );
    const result = project.run();
    assert.deepEqual(
      result.diagnostics.map(
        (diagnostic: {
          code: string;
          labels: { span: { line: number } }[];
        }) => [diagnostic.code, diagnostic.labels[0].span.line],
      ),
      [
        ["typescript(ban-ts-comment)", 1],
        ["antelopejs(no-comments)", 1],
      ],
      JSON.stringify(result),
    );
  } finally {
    project.remove();
  }
});

type RuleSetting = NonNullable<OxlintConfig["rules"]>[string];

function ruleSettings(config: OxlintConfig): [string, RuleSetting][] {
  return [
    ...Object.entries(config.rules ?? {}),
    ...(config.overrides ?? []).flatMap((override) =>
      Object.entries(override.rules ?? {}),
    ),
    ...(config.extends ?? []).flatMap(ruleSettings),
  ];
}

function level(setting: RuleSetting) {
  return Array.isArray(setting) ? setting[0] : setting;
}

test("every anti-slop and antelopejs rule the preset sets is off or at its rollout severity, which a preset that hardcodes error or warn would not be", () => {
  const seen = new Set<string>();
  for (const [name, setting] of ruleSettings(antelopePreset())) {
    if (!/^(?:anti-slop|antelopejs)\//u.test(name)) continue;
    assert.ok(isRolloutRule(name), name);
    seen.add(name);
    assert.ok(
      level(setting) === "off" || level(setting) === ruleSeverity(name),
      `${name} is ${JSON.stringify(setting)}`,
    );
  }
  assert.deepEqual([...seen].toSorted(), Object.keys(RULE_ROLLOUT).toSorted());
});

test("type-aware guardrail rules are enabled only when typeAware is on", () => {
  const typeAwareRules = [
    "antelopejs/no-unrun-query",
    "antelopejs/no-unsafe-object-assign",
    "antelopejs/require-tsconfig-include",
    "antelopejs/require-tsconfig-types",
  ] as const;
  const topRules = (config: OxlintConfig): [string, RuleSetting][] => [
    ...Object.entries(config.rules ?? {}),
    ...(config.extends ?? []).flatMap(topRules),
  ];
  const enabled = new Map(topRules(antelopePreset({ typeAware: true })));
  const disabled = new Map(topRules(antelopePreset({ typeAware: false })));
  for (const rule of typeAwareRules) {
    assert.equal(level(enabled.get(rule)), ruleSeverity(rule), rule);
    const offSetting = disabled.get(rule);
    assert.ok(
      offSetting === undefined || level(offSetting) === "off",
      `${rule}: ${JSON.stringify(offSetting)}`,
    );
  }
});
