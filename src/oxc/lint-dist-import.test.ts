import assert from "node:assert/strict";
import { test } from "node:test";

import { lintProject } from "./helpers/lint-project.ts";

const DIST_IMPORT = `import { JWTHandler } from "@antelopejs/auth-jwt/dist/jwt";

export const handler = new JWTHandler();
`;

function filesReported(paths: string[]): string[] {
  const project = lintProject();
  try {
    for (const path of paths) project.write(path, DIST_IMPORT);
    return project
      .run()
      .diagnostics.filter(
        (diagnostic: { code: string }) =>
          diagnostic.code === "antelopejs(no-dist-import)",
      )
      .map((diagnostic: { filename: string }) => diagnostic.filename);
  } finally {
    project.remove();
  }
}

test("a test file may import a module's dist: fails a preset that sets no-dist-import for every file", () => {
  assert.deepEqual(
    filesReported([
      "src/test/benchmark.ts",
      "tests/retention.test.js",
      "src/tokens.spec.ts",
    ]),
    [],
  );
});

test("a source file may not import a module's dist: fails a preset that turns no-dist-import off everywhere", () => {
  assert.deepEqual(filesReported(["src/tokens.ts"]), ["src/tokens.ts"]);
});
