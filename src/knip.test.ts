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
import { label } from "./app/utils/format.ts";

const components = import.meta.glob("./app/components/**/*.vue");

const frontendModule: DmsFrontendModule = {
  setup: () => [label, Object.keys(components)],
};

export default frontendModule;
`,
  "frontend-vue/dms.frontend.build.ts": `import { defineDmsFrontendBuild } from "#dms/frontend-build";

export default defineDmsFrontendBuild((build) => {
  build.registerAutoImports(["app/composables"]);
});
`,
  "frontend-vue/app/components/StatusCard.vue": COMPONENT,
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
    // SAFETY: the json reporter prints `{ issues }`, one entry per file with an array per issue type.
    const { issues } = JSON.parse(output) as { issues: KnipIssue[] };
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
