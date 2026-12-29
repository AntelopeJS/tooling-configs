import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { ESLint } from "eslint";

import { antelopeNuxtConfig } from "../eslint.ts";

/** Lints `targets` of a layer whose files are `files`, as the `eslint` CLI does from the layer's root. */
export async function lintLayer(
  files: Record<string, string>,
  targets = ["app/Profile.vue"],
): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), "antelope-nuxt-layer-"));
  const cwd = process.cwd();
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    process.chdir(root);
    const config = antelopeNuxtConfig({ typeAware: { tsconfigRootDir: root } });
    process.chdir(cwd);
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: await config,
    });
    const results = await eslint.lintFiles(targets);
    return results.flatMap((result) =>
      result.messages.map(
        (message) =>
          `${relative(root, result.filePath).replaceAll("\\", "/")}:${message.line} ${message.ruleId ?? message.message}`,
      ),
    );
  } finally {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  }
}
