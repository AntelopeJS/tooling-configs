import { defineConfig } from "oxlint";

import { PRESET_CONFIGS } from "../guardrails/templates.ts";
import { TYPE_AWARE_RULES, typeAwareRuleSetting } from "../type-aware-rules.ts";
import { TEST_FILE_GLOBS } from "./guardrails/shared.ts";
import { atRolloutSeverity, ruleSeverity } from "./rollout.ts";
import { IGNORE_PATTERNS, SYNCED_AGENT_PATTERNS } from "./shared.ts";

export {
  ASSERTION_FUNCTION_NAMES,
  TEST_FILE_GLOBS,
} from "./guardrails/shared.ts";

/**
 * Generated output, the agent files `antelopejs-sync` writes and everything under `.claude/skills`. oxlint reads ignorePatterns only from the root config,
 * never from extends: set them there, and spread them when adding repository-specific ignores.
 */
export const ANTELOPE_IGNORE_PATTERNS = [
  ...IGNORE_PATTERNS,
  ...SYNCED_AGENT_PATTERNS,
  ".claude/skills/**",
];

type Severity = "off" | "warn" | "error";

/** Thresholds allow request contexts and dependencies while rejecting outlier signatures and files. */
export interface ComplexityThresholds {
  maxParams: number;
  maxLinesPerFunction: number;
  maxLines: number;
  maxDepth: number;
  complexity: number;
}

export const DEFAULT_COMPLEXITY_THRESHOLDS: ComplexityThresholds = {
  maxParams: 5,
  maxLinesPerFunction: 120,
  maxLines: 500,
  maxDepth: 4,
  complexity: 20,
};

export interface AntelopePresetOptions {
  /** All fifteen vendored anti-slop rules. Defaults to true. */
  antiSlop?: boolean;
  /** Comment and test-quality rules. Defaults to true. */
  guardrails?: boolean;
  /** Complexity limits at error. Pass an object to override thresholds, or false to disable. */
  complexity?: boolean | Partial<ComplexityThresholds>;
  /**
   * Import sorting through eslint-plugin-perfectionist, autofixed by oxlint --fix.
   * Off by default because sorting value imports across side-effect imports
   * changes module registration order and breaks AntelopeJS packages at require time.
   * sortSideEffects: false keeps side-effect imports in place but lets values cross them.
   * perfectionist 5.11 refuses partitionByNewLine with newlinesBetween or newlinesInside.
   * Enable only when no import can cross a side-effect import, and install the optional
   * eslint-plugin-perfectionist peer dependency alongside this package.
   */
  importSorting?: boolean;
  /** Import cycles fail at runtime. Defaults to true. */
  importCycles?: boolean;
  /**
   * Type-aware rules. Defaults to true. Consumers must also set options.typeAware
   * in their root config because oxlint never reads that field from extends.
   * oxlint-tsgolint reads only TypeScript files, so in `.vue` script blocks
   * `antelopeNuxtConfig({ typeAware })` runs every type-aware rule in ESLint.
   */
  typeAware?: boolean;
}

/** Every vendored anti-slop rule, also used to lint this package from source. */
export const ANTI_SLOP_RULES = [
  "no-chained-type-assertions",
  "no-conditional-empty-object-spread",
  "no-known-value-widening",
  "no-module-mocking",
  "no-object-parameters",
  "no-reflect-apply",
  "no-reflect-get",
  "no-runtime-typeof",
  "no-shape-in-symbol-names",
  "no-unknown-parameters",
  "no-unknown-returns",
  "no-unknown-type-aliases",
  "no-unsafe-dictionary-type",
  "no-widen-then-assert",
  "require-safety-comment-for-type-assertion",
] as const;

/**
 * Correctness must fail CI; underscore bindings and omitted rest siblings are intentional; `@ts-ignore` is banned because `@ts-expect-error` fails once the error is gone.
 * A test builds thenable stand-ins on purpose, so `unicorn/no-thenable` checks production code only.
 * `no-unused-private-class-members` reports a TypeScript `private` member that is only used on a value of inferred type, such as a callback parameter: off until oxlint counts that use.
 */
function basePreset(importCycles: boolean) {
  return defineConfig({
    categories: { correctness: "error" },
    plugins: ["eslint", "typescript", "node", "oxc", "import", "promise"],
    rules: {
      "eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      "eslint/eqeqeq": ["error", "always", { null: "ignore" }],
      "eslint/no-unused-private-class-members": "off",
      "eslint/radix": "error",
      "eslint/prefer-regex-literals": "error",
      "import/no-cycle": importCycles ? "error" : "off",
      "import/no-self-import": "error",
      "import/no-duplicates": "error",
      "typescript/ban-ts-comment": [
        "error",
        {
          "ts-check": false,
          "ts-expect-error": false,
          "ts-ignore": true,
          "ts-nocheck": false,
        },
      ],
    },
    overrides: [
      { files: TEST_FILE_GLOBS, rules: { "unicorn/no-thenable": "off" } },
    ],
  });
}

/**
 * All vendored rules at one severity, or at the severity each rule's rollout gives when none is passed, without resolving the published plugin.
 * `no-runtime-typeof` accepts a `typeof` whose nearest function returns a type
 * predicate or an assertion: that function is the decoder the rule asks for.
 */
export function antiSlopRules(severity?: Severity) {
  return Object.fromEntries(
    ANTI_SLOP_RULES.map((rule) => {
      const level = severity ?? ruleSeverity(`anti-slop/${rule}`);
      return [
        `anti-slop/${rule}`,
        rule === "no-runtime-typeof"
          ? ([level, { allowInTypeGuards: true }] satisfies [
              Severity,
              { allowInTypeGuards: boolean },
            ])
          : level,
      ];
    }),
  );
}

function antiSlopPreset() {
  return defineConfig({
    jsPlugins: [
      {
        name: "anti-slop",
        specifier: "@antelopejs/tooling-configs/oxc/anti-slop",
      },
    ],
    rules: antiSlopRules(),
  });
}

/** Jest matcher semantics and module restrictions are not portable to Mocha, Chai, and Vitest. */
export const FRAMEWORK_SPECIFIC_JEST_RULES = {
  "jest/no-conditional-expect": "off",
  "jest/no-export": "off",
  "jest/no-standalone-expect": "off",
  "jest/prefer-snapshot-hint": "off",
  "jest/require-to-throw-message": "off",
  "jest/valid-expect": "off",
  "jest/valid-expect-in-promise": "off",
} as const;

/** Source and published registration share test overrides without Jest framework detection. */
export function guardrailsRules() {
  return defineConfig({
    plugins: ["jest"],
    rules: {
      ...FRAMEWORK_SPECIFIC_JEST_RULES,
      "jest/expect-expect": "off",
      ...atRolloutSeverity(
        "antelopejs/no-comments",
        "antelopejs/no-dist-import",
        "antelopejs/no-inherited-key-lookup",
        "antelopejs/no-interface-instanceof",
        "antelopejs/no-optional-dependency-value-import",
        "antelopejs/no-presence-only-type-guard",
        "antelopejs/no-read-then-insert",
        "antelopejs/no-reexported-import",
        "antelopejs/refusal-key-in-locales",
        "antelopejs/refusal-message-is-key",
      ),
    },
    overrides: [
      {
        files: TEST_FILE_GLOBS,
        rules: {
          "antelopejs/no-dist-import": "off",
          "antelopejs/no-read-then-insert": "off",
          ...atRolloutSeverity(
            "antelopejs/no-fs-read-in-tests",
            "antelopejs/no-constant-value-assertion",
            "antelopejs/no-self-import-in-tests",
            "antelopejs/no-typeof-function-only-test",
            "antelopejs/no-wall-clock-test-bound",
            "antelopejs/property-test-timeout",
            "antelopejs/require-assertion",
          ),
        },
      },
      {
        files: ["**/vitest.config.*"],
        rules: atRolloutSeverity("antelopejs/shared-test-timeout"),
      },
    ],
  });
}

/**
 * With type-aware lint, a file no tsconfig lists, or whose tsconfig lists no
 * `compilerOptions.types`, is reported. The root configs
 * `antelopejs-sync` writes are exempt: a tsconfig that builds `src` reaches them
 * only through a referenced composite tsconfig, which every repository would need.
 */
function guardrailsPreset(typeAware: boolean) {
  return defineConfig({
    extends: [guardrailsRules()],
    jsPlugins: [
      {
        name: "antelopejs",
        specifier: "@antelopejs/tooling-configs/oxc/guardrails",
      },
    ],
    rules: {
      "antelopejs/no-unrun-query": typeAware
        ? ruleSeverity("antelopejs/no-unrun-query")
        : "off",
      "antelopejs/no-unsafe-object-assign": typeAware
        ? ruleSeverity("antelopejs/no-unsafe-object-assign")
        : "off",
      "antelopejs/require-tsconfig-include": typeAware
        ? ruleSeverity("antelopejs/require-tsconfig-include")
        : "off",
      "antelopejs/require-tsconfig-types": typeAware
        ? ruleSeverity("antelopejs/require-tsconfig-types")
        : "off",
    },
    overrides: [
      {
        files: PRESET_CONFIGS.map(({ path }) => `./${path}`),
        rules: {
          "antelopejs/require-tsconfig-include": "off",
          "antelopejs/require-tsconfig-types": "off",
        },
      },
    ],
  });
}

function complexityPreset(thresholds: ComplexityThresholds) {
  return defineConfig({
    rules: {
      "eslint/max-params": ["error", { max: thresholds.maxParams }],
      "eslint/max-lines-per-function": [
        "error",
        {
          max: thresholds.maxLinesPerFunction,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      "eslint/max-lines": [
        "error",
        { max: thresholds.maxLines, skipBlankLines: true, skipComments: true },
      ],
      "eslint/max-depth": ["error", { max: thresholds.maxDepth }],
      "eslint/complexity": ["error", { max: thresholds.complexity }],
    },
  });
}

/** The {@link TYPE_AWARE_RULES} as oxlint names them. */
function typeAwarePreset() {
  return defineConfig({
    rules: Object.fromEntries(
      TYPE_AWARE_RULES.map((rule) => [
        `typescript/${rule}`,
        typeAwareRuleSetting(rule),
      ]),
    ),
  });
}

/** Side-effect imports register classes, so sorting may never relocate them. */
function importSortingPreset() {
  return defineConfig({
    jsPlugins: ["eslint-plugin-perfectionist"],
    rules: {
      "perfectionist/sort-imports": [
        "error",
        {
          type: "line-length",
          order: "asc",
          sortSideEffects: false,
          internalPattern: ["^@/.*", "^~/.*"],
          groups: [
            ["builtin", "external"],
            [
              "internal",
              "subpath",
              "parent",
              "sibling",
              "index",
              "style",
              "unknown",
            ],
          ],
        },
      ],
    },
  });
}

/** The shared AntelopeJS preset. Every enabled rule fails CI except an anti-slop or antelopejs rule still in its 7-day warning, which reports as a warning until its promotion. */
export function antelopePreset(options: AntelopePresetOptions = {}) {
  let thresholds = DEFAULT_COMPLEXITY_THRESHOLDS;
  if (
    options.complexity !== true &&
    options.complexity !== false &&
    options.complexity !== undefined
  ) {
    thresholds = { ...thresholds, ...options.complexity };
  }
  return defineConfig({
    extends: [
      basePreset(options.importCycles !== false),
      options.typeAware === false ? null : typeAwarePreset(),
      options.antiSlop === false ? null : antiSlopPreset(),
      options.guardrails === false
        ? null
        : guardrailsPreset(options.typeAware !== false),
      options.complexity === false ? null : complexityPreset(thresholds),
      options.importSorting === true ? importSortingPreset() : null,
    ].filter((config) => config !== null),
    rules: {
      "typescript/no-floating-promises":
        options.typeAware === false ? "off" : "error",
    },
  });
}
