import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";

import { writeTool } from "../../guardrails/helpers/shell.ts";
import { commit, put, testRepo } from "../../guardrails/helpers/test-repo.ts";

const MANIFEST = JSON.stringify({
  name: "alpha",
  scripts: { lint: "oxlint" },
  devDependencies: { "@antelopejs/tooling-configs": "~0.13.0" },
});

/** A machine whose gh lists the consumer `alpha`, cloned from a local repository, and whose pnpm install writes into the checkout for a second before it logs its end. */
export function runMachine(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "consumers-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const scratch = join(root, "tmp");
  const log = join(root, "log");
  mkdirSync(bin);
  mkdirSync(scratch);
  writeFileSync(log, "");
  const source = testRepo(t);
  put(source, "package.json", MANIFEST);
  commit(source);
  const pages = [
    {
      data: {
        organization: {
          repositories: {
            nodes: [{ name: "alpha", packageJson: { text: MANIFEST } }],
          },
        },
      },
    },
  ];
  writeTool(
    bin,
    "gh",
    `console.log(process.argv[2] === "api" ? ${JSON.stringify(JSON.stringify(pages))} : "");`,
  );
  writeTool(
    bin,
    "pnpm",
    `const fs = require("node:fs");
const [command, , destination] = process.argv.slice(2);
if (command === "pack") fs.writeFileSync(destination + "/p.tgz", "");
if (command === "install") {
  fs.appendFileSync(${JSON.stringify(log)}, "install started\\n");
  const end = Date.now() + 1000;
  const writing = setInterval(() => {
    fs.mkdirSync("node_modules", { recursive: true });
    fs.writeFileSync("node_modules/" + Date.now(), "");
    if (Date.now() < end) return;
    clearInterval(writing);
    fs.appendFileSync(${JSON.stringify(log)}, "install ended\\n");
  }, 10);
}`,
  );
  const env = {
    PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
    HOME: root,
    TMPDIR: scratch,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(source).href}.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/AntelopeJS/alpha.git",
  };
  return {
    env,
    dir: join(root, "checkouts"),
    installLog: () => readFileSync(log, "utf8"),
    locked: () => existsSync(join(root, "checkouts", ".lock")),
    scratchFiles: () => readdirSync(scratch),
  };
}
