import assert from "node:assert/strict";
import { test } from "node:test";

import { lintProject } from "./helpers/lint-project.ts";

const CALLED_ON_AN_INFERRED_PARAMETER = `declare function withVault<R>(use: (vault: Vault) => R): R;

export class Vault {
  private lock(value: string): string {
    return value;
  }

  static close(value: string): string {
    return withVault((vault) => vault.lock(value));
  }
}
`;

test("a private member called on a callback parameter of inferred type is not reported as unused", () => {
  const project = lintProject();
  try {
    project.write("src/vault.ts", CALLED_ON_AN_INFERRED_PARAMETER);
    assert.deepEqual(project.run().diagnostics, []);
  } finally {
    project.remove();
  }
});
