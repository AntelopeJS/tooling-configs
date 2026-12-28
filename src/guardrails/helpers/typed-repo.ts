import type { TestContext } from "node:test";

import type { ExportTarget } from "../package.ts";
import { bin, put, testRepo } from "./test-repo.ts";

/** The `package.json` fields a fixture sets beside its name, version and `types`. */
interface FixtureFields {
  packageManager?: string;
  exports?: ExportTarget;
  files?: string[];
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional: boolean }>;
  scripts?: Record<string, string>;
}

/** A repository holding one typed package, `@fixture/typed`, with `manifest` over its defaults and `files` beside it. */
export function typedRepo(
  t: TestContext,
  manifest: FixtureFields,
  files: Record<string, string>,
): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "@fixture/typed",
      version: "1.0.0",
      packageManager: "pnpm@10.2.0",
      types: "index.d.ts",
      ...manifest,
    }),
  );
  for (const [path, content] of Object.entries(files)) put(root, path, content);
  return root;
}

/** Runs the checks that read the registry, `published:types` among them. */
export function checks(root: string) {
  return bin(root, "checks", ["--registry", "--no-services"]);
}
