import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { CHECKS_CONCURRENCY_ENV } from "./step-concurrency.ts";
import {
  bin,
  PACKAGE_ROOT,
  put,
  read,
  report,
  testRepo,
} from "./helpers/test-repo.ts";

const ALL_STEPS = [
  "typecheck",
  "lint",
  "format:check",
  "knip",
  "test",
  "size",
  "suppressions",
  "sync:check",
];

const RENDEZVOUS = [
  'const fs = require("node:fs");',
  "const [mine, other] = process.argv.slice(2);",
  "const pause = (ms) =>",
  "  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);",
  'fs.writeFileSync(mine, "");',
  "const deadline = Date.now() + 15000;",
  "while (!fs.existsSync(other) && Date.now() < deadline) pause(20);",
  "if (!fs.existsSync(other)) {",
  '  console.error(mine + " never saw " + other);',
  "  process.exit(1);",
  "}",
  "",
].join("\n");

function repoWith(t: TestContext, overrides: Record<string, string>) {
  const root = testRepo(t);
  put(root, "rendezvous.cjs", RENDEZVOUS);
  const scripts = {
    ...Object.fromEntries(
      ALL_STEPS.map((name) => [name, 'node -e "process.exit(0)"']),
    ),
    ...overrides,
  };
  put(
    root,
    "package.json",
    JSON.stringify({ packageManager: "npm@11.0.0", scripts }),
  );
  return root;
}

function meets(mine: string, other: string) {
  return `node rendezvous.cjs ${mine}.marker ${other}.marker`;
}

const UNBOUNDED = { [CHECKS_CONCURRENCY_ENV]: "8" };

test("two steps that each wait for the other's marker both finish, so the steps run at the same time", (t) => {
  const root = repoWith(t, {
    typecheck: meets("typecheck", "lint"),
    lint: meets("lint", "typecheck"),
  });
  const result = bin(root, "checks", ["--no-services"], UNBOUNDED);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report(result.stdout), "Checks: 10 passed, 0 failed.\n");
});

test("the first and the last step run at the same time when the concurrency allows, so per-pair batching is not enough", (t) => {
  const root = repoWith(t, {
    typecheck: meets("typecheck", "sync"),
    "sync:check": meets("sync", "typecheck"),
  });
  const result = bin(root, "checks", ["--no-services"], UNBOUNDED);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report(result.stdout), "Checks: 10 passed, 0 failed.\n");
});

function alone(name: string, other: string) {
  return `node -e "const fs=require('node:fs');fs.writeFileSync('${name}.running','');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300);const met=fs.existsSync('${other}.running');fs.rmSync('${name}.running');if(met){console.error('${name} ran beside ${other}');process.exit(1)}"`;
}

test("a concurrency of 1 runs one step at a time, so two steps that each fail beside the other both pass", (t) => {
  const root = repoWith(t, {
    lint: alone("lint", "knip"),
    knip: alone("knip", "lint"),
  });
  const result = bin(root, "checks", ["--no-services"], {
    [CHECKS_CONCURRENCY_ENV]: "1",
  });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report(result.stdout), "Checks: 10 passed, 0 failed.\n");
});

test("a concurrency that is not a positive integer fails the run before any step, so 0 cannot pass a run that ran nothing", (t) => {
  const root = repoWith(t, {
    lint: "node -e \"require('node:fs').writeFileSync('lint.ran','')\"",
  });
  const result = bin(root, "checks", ["--no-services"], {
    [CHECKS_CONCURRENCY_ENV]: "0",
  });
  assert.equal(result.status, 1);
  assert.equal(
    result.stdout,
    `[${CHECKS_CONCURRENCY_ENV}]\n"0" is not a positive integer.\nChecks: 0 passed, 1 failed.\n`,
  );
  assert.equal(existsSync(join(root, "lint.ran")), false);
});

test("test starts only after every other step finished, so its time limits never share the CPU with them", (t) => {
  const root = repoWith(t, {
    "sync:check":
      "node -e \"Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); require('node:fs').writeFileSync('sync.done', '')\"",
    test: "node -e \"process.exit(require('node:fs').existsSync('sync.done') ? 0 : 1)\"",
  });
  const result = bin(root, "checks", ["--no-services"]);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report(result.stdout), "Checks: 10 passed, 0 failed.\n");
});

test("suppressions starts only after lint finished, so a lint that regenerates the types a tsconfig extends never empties them under its oxlint run", (t) => {
  const root = repoWith(t, {
    lint: "node -e \"Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); require('node:fs').writeFileSync('lint.done', '')\"",
    suppressions:
      "node -e \"process.exit(require('node:fs').existsSync('lint.done') ? 0 : 1)\"",
  });
  const result = bin(root, "checks", ["--no-services"]);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report(result.stdout), "Checks: 10 passed, 0 failed.\n");
});

function lingering(name: string) {
  return `node -e "const fs=require('node:fs');fs.writeFileSync('${name}.started','');setTimeout(()=>fs.writeFileSync('${name}.finished',''),30000)"`;
}

const POSIX_SIGNALS = {
  skip:
    process.platform === "win32" &&
    "Windows delivers no SIGTERM, so the checks interrupt handler cannot run",
};

test(
  "an interrupt stops every running step, not only the first one started",
  POSIX_SIGNALS,
  async (t) => {
    const root = repoWith(t, {
      lint: lingering("lint"),
      knip: lingering("knip"),
    });
    const begun = Date.now();
    const status = await new Promise<number | null>((resolve) => {
      const child = spawn(
        process.execPath,
        [join(PACKAGE_ROOT, "src/bin/checks.ts"), "--no-services"],
        {
          cwd: root,
          env: { ...process.env, CI: "1", ...UNBOUNDED },
          stdio: "ignore",
        },
      );
      const timer = setInterval(() => {
        if (
          !existsSync(join(root, "lint.started")) ||
          !existsSync(join(root, "knip.started"))
        )
          return;
        clearInterval(timer);
        child.kill("SIGTERM");
      }, 50);
      child.once("close", resolve);
    });
    assert.equal(status, 143);
    assert.ok(
      Date.now() - begun < 15000,
      "every step stopped before its timer",
    );
    assert.equal(existsSync(join(root, "lint.finished")), false);
    assert.equal(existsSync(join(root, "knip.finished")), false);
  },
);

test(
  "a step's failure and gate line are on stdout as soon as it ends, so a run killed later still shows them",
  POSIX_SIGNALS,
  async (t) => {
    const root = repoWith(t, {
      lint: "node -e \"console.error('lint broke');process.exit(2)\"",
      knip: "node -e \"require('node:fs').writeFileSync('knip.pid',String(process.pid));setTimeout(()=>{},30000)\"",
    });
    const stdout = await new Promise<string>((resolve) => {
      const child = spawn(
        process.execPath,
        [join(PACKAGE_ROOT, "src/bin/checks.ts"), "--no-services"],
        {
          cwd: root,
          env: { ...process.env, CI: "1", [CHECKS_CONCURRENCY_ENV]: "1" },
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
      let text = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        text += chunk;
      });
      const timer = setInterval(() => {
        const pid = existsSync(join(root, "knip.pid"))
          ? Number(read(root, "knip.pid"))
          : 0;
        if (pid === 0) return;
        clearInterval(timer);
        child.kill("SIGKILL");
        process.kill(pid);
      }, 50);
      child.once("close", () => resolve(text));
    });
    assert.match(
      stdout,
      /\[lint\]\n[\s\S]*lint broke\ngate lint: fail \(exit 2\)\n/,
    );
    assert.doesNotMatch(stdout, /Checks: /);
  },
);
