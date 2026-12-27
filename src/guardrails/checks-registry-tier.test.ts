import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test, { type TestContext } from "node:test";

import { CHECK_STEPS, REGISTRY_STEPS } from "./checks.ts";
import { freePort } from "./helpers/free-port.ts";
import { stubRegistry, useRegistry } from "./helpers/registry.ts";
import { writeTool } from "./helpers/shell.ts";
import { publishedVersion } from "./registry.ts";
import {
  bin,
  binAsync,
  commit,
  put,
  read,
  report,
  testRepo,
} from "./helpers/test-repo.ts";

const OTHER_STEPS = CHECK_STEPS.filter(
  (step) => !REGISTRY_STEPS.includes(step),
).join(",");

const TIERS = ["draft", "fast", "full", "queue", "nightly", undefined];

/** A repository on `origin/main` whose README range no longer admits its own version and whose `lint` script fails, then a pull request commit that changes its package.json and README. */
function pullRequest(t: TestContext): string {
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({
      name: "@antelopejs/brevo",
      version: "0.0.9",
      scripts: { lint: 'node -e "process.exit(1)"' },
    }),
  );
  put(
    root,
    "README.md",
    '```ts\nsource: { type: "package", package: "@antelopejs/brevo", version: "^0.0.6" }\n```\n',
  );
  commit(root);
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
    cwd: root,
  });
  for (const path of ["package.json", "README.md"])
    put(root, path, `${read(root, path)}\n`);
  commit(root);
  return root;
}

test("a default run runs no registry step on any tier, for a pull request that changes a package.json and a README, caught by an implementation that keeps the tier and diff gate or still runs them on the queue and nightly tiers", (t) => {
  const root = pullRequest(t);
  for (const tier of TIERS) {
    const result = bin(root, "checks", ["--no-services"], {
      ANTELOPEJS_CHECKS_SKIP: OTHER_STEPS,
      ANTELOPEJS_CI_TIER: tier,
      GITHUB_BASE_REF: "main",
    });
    const label = `${tier}: ${result.stdout}${result.stderr}`;
    assert.equal(result.status, 0, label);
    assert.doesNotMatch(result.stdout, /\[readme:version\]/, label);
    assert.match(
      report(result.stdout),
      /^Checks: 0 passed, 0 failed, \d+ skipped\.\n$/,
      label,
    );
  }
});

test("a registry run runs the registry steps and no other step on any tier, caught by an implementation that runs every step in registry mode or gates the registry steps on the tier", (t) => {
  const root = pullRequest(t);
  for (const tier of TIERS) {
    const result = bin(root, "checks", ["--registry", "--no-services"], {
      ANTELOPEJS_CI_TIER: tier,
      GITHUB_BASE_REF: "main",
    });
    const label = `${tier}: ${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, label);
    assert.match(
      report(result.stdout),
      /^\[readme:version\]\nREADME\.md:2 /,
      label,
    );
    assert.doesNotMatch(result.stdout, /\[lint\]/, label);
    assert.match(
      report(result.stdout),
      /Checks: 0 passed, 1 failed\.\n$/,
      label,
    );
  }
});

test("a registry run counts a registry step named in ANTELOPEJS_CHECKS_SKIP as skipped and runs it no more, caught by an implementation that rejects registry names in registry mode or ignores the setting there", (t) => {
  const result = bin(
    pullRequest(t),
    "checks",
    ["--registry", "--no-services"],
    { ANTELOPEJS_CHECKS_SKIP: "readme:version" },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(
    report(result.stdout),
    "Checks: 0 passed, 0 failed, 1 skipped.\n",
  );
});

const UNPUBLISHED = "@antelopejs/registry-tier-stub";

test("a packument read retries a 503, where a read that gives up on the first 5xx reports the package as unreadable", async (t) => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    if (requests === 1) response.writeHead(503).end();
    else
      response.end(
        JSON.stringify({ "dist-tags": { latest: "1.2.3" }, versions: {} }),
      );
  });
  const port = await freePort();
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
  t.after(() => server.close());
  useRegistry(t, `http://127.0.0.1:${port}/`);
  assert.equal(await publishedVersion(UNPUBLISHED), "1.2.3");
  assert.equal(requests, 2);
});

test("a registry run reads the registry pnpm config gives when no npm_config_registry is set, as under pnpm exec, where a lookup of the environment alone reads npmjs", async (t) => {
  const url = await stubRegistry(t, { [UNPUBLISHED]: "1.3.1" });
  const tools = mkdtempSync(join(tmpdir(), "antelope-pnpm-"));
  t.after(() => rmSync(tools, { recursive: true, force: true }));
  writeTool(
    tools,
    "pnpm",
    `if (process.argv.slice(2).join(" ") === "config get registry") console.log(${JSON.stringify(url)});\nelse process.exit(1);`,
  );
  const root = testRepo(t);
  put(
    root,
    "package.json",
    JSON.stringify({ name: "@antelopejs/brevo", version: "0.0.9" }),
  );
  put(
    root,
    "README.md",
    `\`\`\`ts\nsource: { type: "package", package: "${UNPUBLISHED}", version: "~1.3.0" }\n\`\`\`\n`,
  );
  const result = await binAsync(
    root,
    "checks",
    ["--registry", "--no-services"],
    {
      npm_config_registry: undefined,
      NPM_CONFIG_REGISTRY: undefined,
      PATH: `${tools}${delimiter}${process.env.PATH ?? ""}`,
    },
  );
  assert.equal(result.status, 0, result.stdout);
});
