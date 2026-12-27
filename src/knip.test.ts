import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { antelopeKnipConfig } from "./knip.ts";

const KNIP_BIN = fileURLToPath(
  new URL("../bin/knip.js", import.meta.resolve("knip")),
);

const COMPONENT = `<script setup lang="ts">
import { ref } from "vue";

const count = ref(0);
</script>

<template>
  <span>{{ count }}</span>
</template>
`;

/** A component that calls the auto-imported `useCount` in its template, without importing it. */
const STATUS_CARD = `<script setup lang="ts">
import { ref } from "vue";

const count = ref(0);
</script>

<template>
  <span>{{ count + useCount() }}</span>
</template>
`;

/** A DMS module whose front end holds one file nothing reaches and one export nothing imports. */
const DMS_MODULE = {
  "package.json": JSON.stringify({ name: "fixture-module", type: "module" }),
  "src/interfaces/fixture/beta/index.ts": "export const ready = true;\n",
  "scripts/seed.mts": 'console.log("seed");\n',
  "frontend-vue/package.json": JSON.stringify({
    name: "fixture-module-frontend-vue",
    private: true,
    type: "module",
    dependencies: { vue: "^3.5.0", "@antelopejs/interface-dms": "~0.18.0" },
  }),
  "frontend-vue/dms.frontend.ts": `import type { DmsFrontendModule } from "#dms/frontend-module";
import type { TableColumn } from "@nuxt/ui";
import { label } from "./app/utils/format.ts";

const components = import.meta.glob("./app/components/**/*.vue");

const columns: TableColumn<unknown>[] = [];

const frontendModule: DmsFrontendModule = {
  setup: () => [label, columns, Object.keys(components)],
};

export default frontendModule;
`,
  "frontend-vue/dms.frontend.build.ts": `import { defineDmsFrontendBuild } from "#dms/frontend-build";

export default defineDmsFrontendBuild((build) => {
  build.registerAutoImports(["app/composables"]);
});
`,
  "frontend-vue/dms.email.ts": "export default { appConfig: {} };\n",
  "frontend-vue/dms.server.ts": "export default { routes: [] };\n",
  "frontend-vue/app/components/StatusCard.vue": STATUS_CARD,
  "frontend-vue/app/views/Orphan.vue": COMPONENT,
  "frontend-vue/app/utils/format.ts":
    'export const label = "fixture";\n\nexport function dead(): number {\n  return 1;\n}\n',
  "frontend-vue/app/utils/only-tested.ts":
    "export function onlyTested(): boolean {\n  return true;\n}\n",
  "frontend-vue/app/composables/useCount.ts":
    "export function useCount(): number {\n  return 1;\n}\n",
  "frontend-vue/app/config/shortcuts-registry.ts": "export default [];\n",
  "frontend-vue/app/app.config.ts": "export default {};\n",
  "frontend-vue/tests/only-tested.test.ts":
    'import { onlyTested } from "../app/utils/only-tested.ts";\n\nonlyTested();\n',
};

/** Outside the module, so Knip does not analyse the preset's import as one of its files. */
const KNIP_CONFIG = `import { antelopeKnipConfig } from ${JSON.stringify(new URL("./knip.ts", import.meta.url).href)};\n\nexport default antelopeKnipConfig();\n`;

const NAMED_ISSUE_TYPES = [
  "binaries",
  "dependencies",
  "devDependencies",
  "exports",
  "types",
  "unlisted",
  "unresolved",
] as const;

type KnipIssue = { file: string; files: unknown[] } & Record<
  (typeof NAMED_ISSUE_TYPES)[number],
  { name: string }[]
>;

/** Each finding of `knip` run with the preset in a copy of `files`, as `<type> <file>[ <name>]`. */
function knipFindings(files: Record<string, string>): string[] {
  const root = mkdtempSync(join(tmpdir(), "antelope-knip-"));
  const config = join(root, "knip.config.ts");
  const module = join(root, "module");
  try {
    writeFileSync(config, KNIP_CONFIG);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(module, path)), { recursive: true });
      writeFileSync(join(module, path), content);
    }
    const output = execFileSync(
      process.execPath,
      [
        KNIP_BIN,
        "--config",
        config,
        "--reporter",
        "json",
        "--no-progress",
        "--no-exit-code",
      ],
      { cwd: module, encoding: "utf8" },
    );
    const { issues }: { issues: KnipIssue[] } = JSON.parse(output);
    return issues.flatMap((issue) => [
      ...(issue.files.length > 0 ? [`files ${issue.file}`] : []),
      ...NAMED_ISSUE_TYPES.flatMap((type) =>
        issue[type].map(({ name }) => `${type} ${issue.file} ${name}`),
      ),
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("knip reports the dead files and exports of a DMS module's front end, and nothing the DMS loads", () => {
  assert.deepEqual(knipFindings(DMS_MODULE).sort(), [
    "exports frontend-vue/app/utils/format.ts dead",
    "files frontend-vue/app/views/Orphan.vue",
  ]);
});

test("knip reports an auto-imported export no front-end file names, and none a template names", () => {
  assert.deepEqual(
    knipFindings({
      ...DMS_MODULE,
      "frontend-vue/app/composables/useCount.ts":
        "export function useCount(): number {\n  return 1;\n}\n\nexport function useUnnamed(): number {\n  return useCount();\n}\n",
    }).sort(),
    [
      "exports frontend-vue/app/composables/useCount.ts useUnnamed",
      "exports frontend-vue/app/utils/format.ts dead",
      "files frontend-vue/app/views/Orphan.vue",
    ],
  );
});

test("knip reads a script's use of an auto-import as a use, and a default export under the name the DMS gives it", () => {
  assert.deepEqual(
    knipFindings({
      ...DMS_MODULE,
      "frontend-vue/app/composables/format-total.ts":
        'export default function (): string {\n  return "total";\n}\n',
      "frontend-vue/app/utils/format.ts":
        "export const label = formatTotal();\n\nexport function dead(): number {\n  return 1;\n}\n",
    }).sort(),
    [
      "exports frontend-vue/app/utils/format.ts dead",
      "files frontend-vue/app/views/Orphan.vue",
    ],
  );
});

test("knip reads a use of a name an auto-imported barrel re-exports through export * as a use", () => {
  assert.deepEqual(
    knipFindings({
      ...DMS_MODULE,
      "frontend-vue/app/composables/index.ts":
        'export * from "../shared/total.ts";\n',
      "frontend-vue/app/shared/total.ts":
        "export function useTotal(): number {\n  return 1;\n}\n",
      "frontend-vue/app/utils/format.ts":
        "export const label = useTotal();\n\nexport function dead(): number {\n  return 1;\n}\n",
    }).sort(),
    [
      "exports frontend-vue/app/utils/format.ts dead",
      "files frontend-vue/app/views/Orphan.vue",
    ],
  );
});

/**
 * A front end with a Vitest config whose tsconfig extends the `.dms-types/tsconfig.json`
 * that `ajs-dms` generates. Loading the config through that tsconfig fails: its `paths`
 * resolve `@vitejs/plugin-vue` to a declaration file, and a fresh checkout has no `.dms-types`.
 */
const VITEST_FRONTEND = {
  ...DMS_MODULE,
  "frontend-vue/package.json": JSON.stringify({
    name: "fixture-module-frontend-vue",
    private: true,
    type: "module",
    dependencies: { vue: "^3.5.0", "@antelopejs/interface-dms": "~0.18.0" },
    devDependencies: { "@vitejs/plugin-vue": "^6.0.0", vitest: "^4.1.0" },
  }),
  "frontend-vue/tsconfig.json": JSON.stringify({
    extends: "./.dms-types/tsconfig.json",
  }),
  "frontend-vue/vitest.config.ts": `import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({ plugins: [vue()] });
`,
};

const DMS_TYPES = {
  "frontend-vue/.dms-types/tsconfig.json": JSON.stringify({
    compilerOptions: {
      paths: {
        "@vitejs/plugin-vue": ["./plugin-vue.d.mts"],
        "vitest/config": ["./vitest-config.d.mts"],
      },
    },
  }),
  "frontend-vue/.dms-types/plugin-vue.d.mts":
    "export default function vue(): unknown;\n",
  "frontend-vue/.dms-types/vitest-config.d.mts":
    "export function defineConfig<T>(config: T): T;\n",
};

test("knip never loads the front end's Vitest config, which fails through the paths of .dms-types", () => {
  assert.deepEqual(knipFindings({ ...VITEST_FRONTEND, ...DMS_TYPES }).sort(), [
    "exports frontend-vue/app/utils/format.ts dead",
    "files frontend-vue/app/views/Orphan.vue",
  ]);
});

test("knip never loads the front end's Vitest config, which fails without .dms-types in a fresh checkout", () => {
  assert.deepEqual(knipFindings(VITEST_FRONTEND).sort(), [
    "exports frontend-vue/app/utils/format.ts dead",
    "files frontend-vue/app/views/Orphan.vue",
  ]);
});

test("knip reports no unused file in .dms-types.next, which ajs dms prepare-types stages", () => {
  assert.deepEqual(
    knipFindings({
      ...DMS_MODULE,
      "frontend-vue/.dms-types.next/plugin-vue.d.mts":
        "export default function vue(): unknown;\n",
      "frontend-vue/.dms-types.next/helper.ts": "export const staged = 1;\n",
      "frontend-vue/.dms-types.previous/helper.ts":
        "export const previous = 1;\n",
    }).sort(),
    [
      "exports frontend-vue/app/utils/format.ts dead",
      "files frontend-vue/app/views/Orphan.vue",
    ],
  );
});

test("knip reads no front end workspace in @antelopejs/dms, whose frontend-vue is the DMS itself", () => {
  assert.deepEqual(
    knipFindings({
      ...DMS_MODULE,
      "package.json": JSON.stringify({
        name: "@antelopejs/dms",
        type: "module",
      }),
      "frontend-vue/layers/dms-ui/app/components/Button.vue": COMPONENT,
      "frontend-vue/layers/dms-ui/app/composables/useThing.ts":
        "export const useThing = () => 1;\n",
    }),
    [],
  );
});

test("the default project and entry cover .ts, .mts and .mjs scripts", () => {
  const config = JSON.stringify(antelopeKnipConfig());
  const glob = "scripts/**/*.{ts,mts,mjs}";
  assert.equal(config.split(glob).length - 1, 2);
});

test("a caller sets a plugin key on the result without a cast", () => {
  const config = antelopeKnipConfig();
  config.vitest = { config: ["vitest.config.ts"] };
  assert.deepEqual(config.vitest, { config: ["vitest.config.ts"] });
});

/** A front end whose manifest lists neither `vue` nor `vite`: the DMS supplies both. */
const DMS_SUPPLIED_FRONTEND = {
  ...DMS_MODULE,
  "frontend-vue/package.json": JSON.stringify({
    name: "fixture-module-frontend-vue",
    private: true,
    type: "module",
    dependencies: { "@antelopejs/interface-dms": "~0.18.0" },
  }),
};

test("knip reads the .vue files of a front end that lists no vue, and reports neither vue nor vite unlisted", () => {
  assert.deepEqual(knipFindings(DMS_SUPPLIED_FRONTEND).sort(), [
    "exports frontend-vue/app/utils/format.ts dead",
    "files frontend-vue/app/views/Orphan.vue",
  ]);
});

test("knip reads the imports of a .vue script whose generic attribute holds a >, where a tag pattern that stops at the first > loses them", () => {
  assert.deepEqual(
    knipFindings({
      ...DMS_SUPPLIED_FRONTEND,
      "frontend-vue/app/components/Table.vue": `<script setup lang="ts" generic="T extends Record<string, number>">
import { dead } from "../utils/format.ts";

defineProps<{ row: T }>();
const total = dead();
</script>

<template>
  <span>{{ total }}</span>
</template>
`,
    }).sort(),
    ["files frontend-vue/app/views/Orphan.vue"],
  );
});
