import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";

import { list, object, parseJson, str } from "../../garden/json.ts";
import { writeTool } from "../../guardrails/helpers/shell.ts";
import { commit, put, testRepo } from "../../guardrails/helpers/test-repo.ts";
import { orbMachine, useEnv } from "./orb.ts";

/** Appends to `log` what the running program sees: its name and arguments, home, folder, files and which made-up secrets its environment holds. */
function recorder(log: string): string {
  return `const fs = require("node:fs");
const secrets = Object.entries(process.env).filter(([, value]) => value.startsWith("made-up-")).map(([name]) => name).sort().join(" ");
const record = (tool) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ tool, args: process.argv.slice(2).join(" "), secrets, home: process.env.HOME, store: (process.env.PNPM_HOME ?? "") + "/store", heap: process.env.NODE_OPTIONS ?? "", skip: process.env.ANTELOPEJS_CHECKS_SKIP ?? "", files: fs.readdirSync(".").sort().join(" ") }) + "\\n");`;
}

/** A consumer `alpha` with a private package and a `knip` script that reads the nested project `sidecar`, on a machine that holds made-up secrets, and a pnpm whose install changes the git config of the checkout so that git starts a program. */
export function consumerMachine(t: TestContext) {
  const origins = mkdtempSync(join(tmpdir(), "consumers-origins-"));
  t.after(() => rmSync(origins, { recursive: true, force: true }));
  const log = join(origins, "log");
  const source = testRepo(t);
  put(
    source,
    "package.json",
    JSON.stringify({
      name: "alpha",
      packageManager: "pnpm@10.34.10",
      scripts: { knip: "knip && pnpm --dir sidecar knip" },
    }),
  );
  put(source, "pnpm-lock.yaml", "'@antelopejs-private/kit@1.0.0': {}\n");
  put(source, "sidecar/pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  put(source, "postinstall.js", "");
  put(
    source,
    ".dependency-cruiser.cjs",
    `${recorder(log)}\nrecord("depcruise");\nmodule.exports = { forbidden: [] };\n`,
  );
  commit(source);
  const { bin, dir } = orbMachine(t, 0, {
    ghToken: "made-up-github",
    origin: "unused:",
  });
  useEnv(t, {
    NPM_ANTELOPE_TOKEN: "made-up-registry",
    OTHER_SERVICE_KEY: "made-up-other",
    NODE_OPTIONS: "--max-old-space-size=4096",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(source).href}.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/AntelopeJS/alpha.git",
  });
  writeTool(
    bin,
    "gh",
    `const asked = process.argv.slice(2).join(" ");
if (asked === "auth token") console.log(process.env.GH_TOKEN);
else console.log(asked.startsWith("repo view") ? "main" : "[]");`,
  );
  writeTool(bin, "started-by-git", `${recorder(log)}\nrecord("git");`);
  writeTool(
    bin,
    "pnpm",
    `${recorder(log)}
record("pnpm");
if (process.argv[2] === "install") require("node:child_process").execFileSync("git", ["config", "core.fsmonitor", ${JSON.stringify(join(bin, "started-by-git"))}]);`,
  );
  return {
    dir,
    calls: () =>
      list(
        parseJson(
          `[${readFileSync(log, "utf8").trim().split("\n").join(",")}]`,
        ),
        "calls",
      ).map((entry) => {
        const call = object(entry, "call");
        return {
          tool: str(call, "tool"),
          args: str(call, "args"),
          secrets: str(call, "secrets"),
          home: str(call, "home"),
          store: str(call, "store"),
          heap: str(call, "heap"),
          skip: str(call, "skip"),
          files: str(call, "files"),
        };
      }),
  };
}
