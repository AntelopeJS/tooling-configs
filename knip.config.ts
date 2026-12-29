import { antelopeKnipConfig } from "./src/knip.ts";

/** What `src` loads through `actions/docs/page.mjs`, a file of the other workspace. */
const LOADED_BY_DOCS_ACTION = ["marked"];

export default {
  ...antelopeKnipConfig({
    ignore: ["src/oxc/anti-slop/**"],
    ignoreBinaries: ["icacls", "netstat", "script"],
  }),
  workspaces: {
    ".": {
      entry: ["src/**/*.test.ts"],
      ignoreDependencies: LOADED_BY_DOCS_ACTION,
    },
    "actions/docs": {
      entry: ["check.mjs", "check.test.mjs"],
      project: ["*.mjs"],
    },
  },
};
