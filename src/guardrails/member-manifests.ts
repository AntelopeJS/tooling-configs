import { readFileSync } from "node:fs";
import { join } from "node:path";

import { workspaceDirectories } from "./docs-compat.ts";
import { supportedNodeManifest } from "./engines.ts";
import { parseManifest } from "./package.ts";
import type { PlannedArtifact } from "./sync.ts";
import { timedManifest } from "./test-timeout.ts";

/** The writes that put the workspace members' test runs on the shared timeout and the `engines.node` of each published one on the Node.js minimum; the root package.json is planned with the other managed artifacts. */
export function memberManifestArtifacts(root: string): PlannedArtifact[] {
  return workspaceDirectories(root).flatMap((directory): PlannedArtifact[] => {
    const path = `${directory}/package.json`;
    const current = readFileSync(join(root, path), "utf8");
    let content: string;
    try {
      content = timedManifest(current);
      if (!parseManifest(content).private)
        content = supportedNodeManifest(content);
    } catch {
      return [];
    }
    return content === current
      ? []
      : [{ kind: "write", path, content, mode: undefined }];
  });
}
