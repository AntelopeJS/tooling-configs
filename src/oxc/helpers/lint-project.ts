import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TSGOLINT } from "./tsgolint.ts";

const lintModule = new URL("../lint.ts", import.meta.url).href;
const antiSlopPlugin = fileURLToPath(
  new URL("../anti-slop/index.ts", import.meta.url),
);
const guardrailsPlugin = fileURLToPath(
  new URL("../guardrails/index.ts", import.meta.url),
);
const oxlint = fileURLToPath(
  new URL("../bin/oxlint", import.meta.resolve("oxlint")),
);
/** Root directory holding `@types/node`, for temporary test tsconfigs. */
export const nodeTypes = fileURLToPath(
  new URL("..", import.meta.resolve("@types/node/package.json")),
);

/** One diagnostic reported by `oxlint -f json`. */
export interface Diagnostic {
  code: string;
  message: string;
  filename: string;
  labels: { span: { line: number } }[];
}

/** Formats non-config oxlint diagnostics as sorted `filename:line code` entries. */
export function findings(diagnostics: Diagnostic[]): string[] {
  return diagnostics
    .filter(({ filename }) => filename !== "oxlint.config.ts")
    .map(
      ({ code, filename, labels }) =>
        `${filename}:${labels[0]?.span.line} ${code}`,
    )
    .toSorted();
}

/** Type information for the temporary project: strict, with Node's types. */
const typeAwareTsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    target: "es2022",
    lib: ["es2022"],
    module: "nodenext",
    typeRoots: [nodeTypes],
    types: ["node"],
  },
});

/**
 * A real temporary consumer, with only plugin specifiers redirected to the unbuilt source.
 * `typeAware` sets `options.typeAware` as a synced consumer does and writes a strict tsconfig;
 * without it the preset gets `typeAware: false`, as a repository without oxlint-tsgolint passes.
 */
export function lintProject(typeAware = false) {
  const root = mkdtempSync(join(tmpdir(), "antelope-lint-"));
  function write(path: string, source: string) {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, source);
  }
  write(
    "oxlint.config.ts",
    `
import { antelopePreset } from ${JSON.stringify(lintModule)};
const preset = antelopePreset(${typeAware ? "" : "{ typeAware: false }"});
for (const layer of preset.extends) {
  if (layer.jsPlugins) layer.jsPlugins = layer.jsPlugins.map((plugin) => ({
    ...plugin,
    specifier: plugin.name === "anti-slop" ? ${JSON.stringify(antiSlopPlugin)} : ${JSON.stringify(guardrailsPlugin)},
  }));
}
export default { extends: [preset]${typeAware ? ", options: { typeAware: true }" : ""} };
`,
  );
  write(".gitignore", "node_modules/\n");
  if (typeAware) write("tsconfig.json", typeAwareTsconfig);
  return {
    root,
    write,
    remove: () => rmSync(root, { recursive: true, force: true }),
    run() {
      const result = spawnSync(process.execPath, [oxlint, "-f", "json"], {
        cwd: root,
        env: { ...process.env, OXLINT_TSGOLINT_PATH: TSGOLINT },
        encoding: "utf8",
      });
      if (result.error !== undefined) throw result.error;
      if (!result.stdout.startsWith("{"))
        throw new Error(
          `oxlint returned no JSON report (exit ${result.status}): ${result.stdout}${result.stderr}`,
        );
      return { status: result.status, ...JSON.parse(result.stdout) };
    },
  };
}
