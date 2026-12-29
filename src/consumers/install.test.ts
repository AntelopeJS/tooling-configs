import assert from "node:assert/strict";
import test from "node:test";

import { CHECK_STEPS } from "../guardrails/checks.ts";
import { commit, git, put } from "../guardrails/helpers/test-repo.ts";
import { checkConsumers } from "./consumers.ts";
import { consumerMachine } from "./helpers/consumer-machine.ts";

const POSIX = {
  skip: process.platform === "win32" && "the fake gh is a shell script",
};

test(
  "a second run over a consumer whose install changed its git config hands the operator's variables to no program of the consumer, which reusing the checkout or passing the whole environment would not",
  POSIX,
  async (t) => {
    const { dir, calls } = consumerMachine(t);
    for (let run = 0; run < 2; run += 1)
      assert.deepEqual(
        await checkConsumers(["alpha"], dir, "unused.tgz", "registry", {
          concurrency: 1,
        }),
        [{ repo: "alpha", kind: "clean" }],
      );
    const seen = calls();
    assert.deepEqual(
      seen
        .filter(({ secrets }) => secrets)
        .map(({ args, secrets }) => `${args.split(" ")[0]}: ${secrets}`),
      ["fetch: NPM_ANTELOPE_TOKEN", "fetch: NPM_ANTELOPE_TOKEN"],
    );
    assert.deepEqual(
      new Set(seen.map(({ heap }) => heap)),
      new Set(["--max-old-space-size=4096"]),
    );
  },
);

test(
  "the step that holds the registry token sees the lockfile and no other file or home of the consumer, and fills the store its install reads, which fetching in the checkout would not",
  POSIX,
  async (t) => {
    const { dir, calls } = consumerMachine(t);
    await checkConsumers(["alpha"], dir, "unused.tgz", "registry", {
      concurrency: 1,
    });
    const seen = calls();
    const fetched = seen.find(({ args }) => args.startsWith("fetch"));
    const installed = seen.find(({ args }) => args.startsWith("install"));
    assert.ok(fetched && installed);
    assert.equal(fetched.files, "home package.json pnpm-lock.yaml");
    assert.notEqual(fetched.home, installed.home);
    assert.equal(fetched.args, `fetch --store-dir ${installed.store}`);
  },
);

for (const mode of ["lint", "rollout"] as const)
  test(
    `a ${mode} run gives every program of the consumer the consumer environment and never loads its .dependency-cruiser.cjs, which planning its ci.yml with the entry-only check would`,
    POSIX,
    async (t) => {
      const { dir, calls } = consumerMachine(t);
      await checkConsumers(["alpha"], dir, "unused.tgz", mode, {
        concurrency: 1,
      });
      const seen = calls();
      assert.equal(seen.filter(({ tool }) => tool === "depcruise").length, 0);
      assert.deepEqual(
        seen
          .filter(({ secrets }) => secrets)
          .map(
            ({ tool, args, secrets }) =>
              `${tool} ${args.split(" ")[0]}: ${secrets}`,
          ),
        ["pnpm fetch: NPM_ANTELOPE_TOKEN"],
      );
    },
  );

for (const { mode, steps } of [
  { mode: "lint", steps: ["typecheck", "lint", "knip"] },
  { mode: "rollout", steps: ["typecheck", "lint"] },
] as const)
  test(
    `a ${mode} run checks ${steps.join(", ")} in the consumer, ${mode === "lint" ? "which a run that skips knip, and so misses a preset change that breaks a consumer, would not" : "which a run that also counts a knip finding as a rule it could not lint would not"}`,
    POSIX,
    async (t) => {
      const { dir, calls } = consumerMachine(t);
      await checkConsumers(["alpha"], dir, "unused.tgz", mode, {
        concurrency: 1,
      });
      const [checked] = calls().filter(({ args }) =>
        args.startsWith("exec antelopejs-checks"),
      );
      const skipped = checked.skip.split(",");
      assert.deepEqual(
        CHECK_STEPS.filter((step) => !skipped.includes(step)),
        steps,
      );
    },
  );

test(
  "a run installs the nested project the consumer's knip script reads, without which knip reports every package of it as unresolved",
  POSIX,
  async (t) => {
    const { dir, calls } = consumerMachine(t);
    await checkConsumers(["alpha"], dir, "unused.tgz", "lint", {
      concurrency: 1,
    });
    assert.deepEqual(
      calls()
        .filter(({ args }) => args.startsWith("install"))
        .map(({ files }) => files.split(" ").at(-1)),
      ["sidecar", "pnpm-lock.yaml"],
    );
  },
);

test(
  "a consumer with an integration branch is checked on that branch, which checking its default branch would not",
  POSIX,
  async (t) => {
    const { dir, source, calls } = consumerMachine(t);
    put(source, "package.json", '{"name":"@antelopejs-private/cloud"}');
    commit(source);
    git(source, ["switch", "-qc", "develop"]);
    put(source, "only-on-develop", "");
    commit(source);
    git(source, ["switch", "-q", "-"]);
    await checkConsumers(["alpha"], dir, "unused.tgz", "registry", {
      concurrency: 1,
    });
    const installed = calls().find(({ args }) => args.startsWith("install"));
    assert.match(installed?.files ?? "", /only-on-develop/u);
  },
);
