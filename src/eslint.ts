import { createConfigForNuxt } from "@nuxt/eslint-config/flat";
import type { Plugin } from "@oxlint/plugins";

import antiSlopPlugin from "./oxc/anti-slop/index.ts";
import guardrailsPlugin from "./oxc/guardrails/index.ts";
import { TEST_FILE_GLOBS } from "./oxc/guardrails/shared.ts";
import {
  atRolloutSeverity,
  isRolloutRule,
  ruleSeverity,
} from "./oxc/rollout.ts";
import { PREPARED_TYPES_PATTERNS } from "./oxc/shared.ts";
import { TYPE_AWARE_RULES, typeAwareRuleSetting } from "./type-aware-rules.ts";

/** The rule map `overrideRules` accepts, derived so no transitive type is named. */
type NuxtRules = Parameters<
  ReturnType<typeof createConfigForNuxt>["overrideRules"]
>[0];

/** The plugin type a flat config entry registers, derived so no transitive type is named. */
type NuxtPlugin = NonNullable<
  Awaited<ReturnType<typeof createConfigForNuxt>>[number]["plugins"]
>[string];

/** Whether every rule of `plugin` has the `create` function ESLint calls, which `eslintCompatPlugin` gives each oxlint rule. */
function isEslintPlugin(plugin: Plugin): plugin is Plugin & NuxtPlugin {
  return Object.values(plugin.rules).every((rule) => rule.create !== undefined);
}

/** `plugin` as ESLint registers it. */
function eslintPlugin(plugin: Plugin): NuxtPlugin {
  if (!isEslintPlugin(plugin))
    throw new Error(
      `A rule of ${plugin.meta?.name ?? "a plugin"} has no \`create\` function for ESLint`,
    );
  return plugin;
}

export interface AntelopeNuxtConfigOptions {
  /** Extra source directories for the Nuxt config, e.g. `["./playground"]`. */
  dirs?: string[];
  /**
   * Rules layered on top of the shared set. A rule the shared set does not configure applies to `.vue` and script
   * files; a plugin rule among them needs a plugin the config already registers.
   */
  rules?: NuxtRules;
  /**
   * Runs the type-aware rules of the oxlint preset on `.vue` script blocks,
   * which oxlint-tsgolint cannot read, along with the guardrail rules
   * `antelopejs/no-unsafe-object-assign` and
   * `antelopejs/require-tsconfig-include`; TypeScript files stay with oxlint.
   * `tsconfigRootDir` is the project root, usually `import.meta.dirname`.
   * Each `.vue` file must be listed by its nearest `tsconfig.json`, or it
   * fails to parse. In a Nuxt layer that tsconfig extends the generated
   * `.nuxt/tsconfig.json`, which carries the `paths` of the layer's aliases,
   * and the lint script runs `nuxt prepare` first so it exists. That tsconfig
   * sets `compilerOptions.moduleDetection` to `"force"`, as `.nuxt/tsconfig.json`
   * does, or `antelopejs/require-tsconfig-include` reports each script that
   * imports nothing, which TypeScript would read as a global script. An import the
   * tsconfig cannot resolve, such as `#dms-core/user` without those `paths`,
   * is reported by `antelopejs/require-tsconfig-include`, because everything
   * imported through it is an error type. Without Volar, a type imported
   * from another `.vue` file is an error type, which the `no-unsafe-*` rules
   * report, and a `lang="tsx"` block fails to parse.
   * `antelopejs/no-unsafe-object-assign` skips a component with `generic`
   * type parameters.
   *
   * Independent of `typeAware`, `antelopeNuxtConfig` applies
   * `antelopejs/no-comments` and
   * `anti-slop/require-safety-comment-for-type-assertion` to every `.vue`
   * script block and script file. TSDoc is allowed only on the
   * declaration it documents, and every type assertion and non-null
   * assertion needs a SAFETY comment.
   */
  typeAware?: { tsconfigRootDir: string };
}

/**
 * The shared rules for a Nuxt layer. oxlint runs no Vue template rule and no
 * type-aware rule on `.vue` files, so the front end stays on ESLint, and
 * `@nuxt/eslint` supplies the Vue and TypeScript rules; this only records
 * where AntelopeJS layers differ from it.
 *
 * Formatting rules are deliberately absent. oxfmt formats `.vue`, and a lint
 * rule that also reflows markup (`vue/max-attributes-per-line`, which eight
 * layers carry today) would fight it on every save.
 */
export const ANTELOPE_NUXT_RULES: NuxtRules = {
  /** Import order follows side-effectful setup and belongs to the formatter. */
  "import/first": "off",
  "import/order": "off",

  /**
   * Single-word pages are intentional. The Vue 3 style guide asks no default
   * of a type-based optional prop, whose absence can carry meaning.
   */
  "vue/multi-word-component-names": "off",
  "vue/require-default-prop": "off",

  /**
   * TypeScript reports unreachable code only under
   * `allowUnreachableCode: false`, which no layer sets.
   */
  "no-unreachable": "error",

  /** A best-effort cleanup swallows its failure in an empty `catch`. */
  "no-empty": ["error", { allowEmptyCatch: true }],

  /**
   * The formatter writes a void element as `<input />` and a hex literal in
   * lower case, so these rules agree with it or stay off.
   */
  "vue/html-self-closing": ["error", { html: { void: "always" } }],
  "unicorn/number-literal-case": "off",

  /** CMS blocks and forms require structural types in the interface layer. */
  "@typescript-eslint/no-explicit-any": "off",
  "@typescript-eslint/no-empty-object-type": "off",

  /** Separate event signatures preserve their documentation. */
  "@typescript-eslint/unified-signatures": "off",

  /** Underscores mark intentionally unused bindings, and a rest sibling omits the keys it destructures. */
  "@typescript-eslint/no-unused-vars": [
    "error",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
      ignoreRestSiblings: true,
    },
  ],
};

/**
 * The script files that also get the `nuxt/vue/rules` rules, so a composable
 * keeps `vue/no-ref-as-operand` and the other script checks.
 */
const SCRIPT_FILES = ["**/*.?([cm])[jt]s?(x)"];

/** A config entry as `onResolved` passes it, derived so no transitive type is named. */
type NuxtConfig = Parameters<
  Parameters<ReturnType<typeof createConfigForNuxt>["onResolved"]>[0]
>[0][number];
type NuxtRule = NonNullable<NuxtRules[string]>;

/** `rule` with a warning raised to an error, except for a rollout rule still at `warn`. */
function promoted(name: string, rule: NuxtRule): NuxtRule {
  if (isRolloutRule(name) && ruleSeverity(name) === "warn") return rule;
  if (rule === "warn" || rule === 1) return "error";
  if (Array.isArray(rule) && (rule[0] === "warn" || rule[0] === 1))
    return ["error", ...rule.slice(1)];
  return rule;
}

/** The plugin prefix of a rule name, such as `@typescript-eslint` or `vue`; none for a core rule. */
function pluginOf(name: string): string | undefined {
  const slash = name.lastIndexOf("/");
  return slash === -1 ? undefined : name.slice(0, slash);
}

/**
 * One entry for `.vue` and script files with each rule of `rules` that no config of `configs` sets, so a caller can
 * turn on a rule the shared set leaves out. The entry registers the plugin of each such rule, taken from the config that
 * registers it, and throws for a rule whose plugin no config registers.
 */
function addedRules(configs: NuxtConfig[], rules: NuxtRules): NuxtConfig[] {
  const known = new Set(
    configs.flatMap(({ rules }) => Object.keys(rules ?? {})),
  );
  const plugins = new Map(
    configs.flatMap(({ plugins }) => Object.entries(plugins ?? {})),
  );
  const added: Record<string, NuxtRule> = {};
  const needed: Record<string, NuxtPlugin> = {};
  for (const [name, rule] of Object.entries(rules)) {
    if (known.has(name) || rule === null || rule === undefined) continue;
    const prefix = pluginOf(name);
    if (prefix !== undefined) {
      const plugin = plugins.get(prefix);
      if (plugin === undefined)
        throw new Error(
          `antelopeNuxtConfig: the rule ${name} needs the plugin ${prefix}, which no config registers`,
        );
      needed[prefix] = plugin;
    }
    added[name] = promoted(name, rule);
  }
  if (Object.keys(added).length === 0) return [];
  return [
    {
      name: "antelopejs/added-rules",
      files: ["**/*.vue", ...SCRIPT_FILES],
      plugins: needed,
      rules: added,
    },
  ];
}

/**
 * ESLint config for an AntelopeJS Nuxt layer.
 *
 * It inherits the `**\/public` ignore of `@nuxt/eslint-config`, so no file
 * under a directory named `public` is linted, a layer source directory
 * included. Name a source directory anything else, such as `assets` or
 * `static-src`, to lint it. It also leaves out the folders that
 * `ajs dms prepare-types` writes, at any depth.
 *
 * @example
 * ```js
 * // eslint.config.mjs
 * import { antelopeNuxtConfig } from "@antelopejs/tooling-configs/eslint";
 *
 * export default antelopeNuxtConfig({ dirs: ["./playground"] });
 * ```
 */
export function antelopeNuxtConfig(
  options: AntelopeNuxtConfigOptions = {},
): ReturnType<typeof createConfigForNuxt> {
  const overrides = { ...ANTELOPE_NUXT_RULES, ...options.rules };
  const composer = createConfigForNuxt({
    features:
      options.typeAware === undefined
        ? { tooling: true }
        : { tooling: true, typescript: true },
    dirs: { src: options.dirs ?? [] },
  });
  composer.append({
    name: "antelopejs/prepared-types",
    ignores: PREPARED_TYPES_PATTERNS,
  });
  const antelopejs = eslintPlugin(guardrailsPlugin);
  composer.append({
    name: "antelopejs/comments",
    files: ["**/*.vue", ...SCRIPT_FILES],
    plugins: {
      antelopejs,
      "anti-slop": eslintPlugin(antiSlopPlugin),
    },
    rules: atRolloutSeverity(
      "antelopejs/no-comments",
      "anti-slop/require-safety-comment-for-type-assertion",
    ),
  });
  if (options.typeAware !== undefined) {
    composer.append({
      name: "antelopejs/vue-type-aware",
      files: ["**/*.vue"],
      languageOptions: {
        parserOptions: {
          projectService: true,
          tsconfigRootDir: options.typeAware.tsconfigRootDir,
        },
      },
      plugins: { antelopejs },
      rules: {
        ...Object.fromEntries(
          TYPE_AWARE_RULES.map((rule) => [
            `@typescript-eslint/${rule}`,
            typeAwareRuleSetting(rule),
          ]),
        ),
        ...atRolloutSeverity(
          "antelopejs/no-unsafe-object-assign",
          "antelopejs/require-tsconfig-include",
        ),
      },
    });
  }
  return composer.onResolved((configs) => [
    ...configs.flatMap((config): NuxtConfig[] => {
      if (config.rules === undefined) return [config];
      const rules = { ...config.rules };
      for (const [name, original] of Object.entries(rules)) {
        const rule = overrides[name] === undefined ? original : overrides[name];
        if (rule === null) delete rules[name];
        else if (rule !== undefined) rules[name] = promoted(name, rule);
      }
      const resolved = { ...config, rules };
      if (config.name !== "nuxt/vue/rules") return [resolved];
      return [
        resolved,
        {
          name: "antelopejs/vue-script",
          files: SCRIPT_FILES,
          rules: Object.fromEntries(
            Object.entries(rules).filter(([name]) => name.startsWith("vue/")),
          ),
        },
        {
          name: "antelopejs/vue-test-files",
          files: TEST_FILE_GLOBS,
          rules: { "vue/one-component-per-file": "off" },
        },
      ];
    }),
    ...addedRules(configs, options.rules ?? {}),
  ]);
}
