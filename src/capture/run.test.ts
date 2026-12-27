import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";

import { entriesOf, textOf } from "./helpers/files.ts";
import { capture } from "./run.ts";

const SCENES = `export default [{ id: "home", route: "/", output: "docs/images/home.webp" }];\n`;
const DEADLINE_MS = 20_000;
const BIN = resolve(import.meta.dirname, "..", "bin", "capture.ts");
/** The stubs of docker and pnpm are shell scripts, and the tests send POSIX signals. */
const POSIX = {
  skip: process.platform === "win32" && "docker and pnpm are shell stubs",
};

const STUBS = `import { registerHooks } from "node:module";
const stubs = {
  "mongodb-memory-server": "export class MongoMemoryServer { static async create() { return { getUri: () => 'mongodb://stub', stop: async () => {} }; } }",
  "playwright-core": "export const chromium = { launch: async () => { process.stdout.write('browser up\\\\n'); return { newContext: () => new Promise(() => {}), close: async () => {} }; } };",
};
registerHooks({
  resolve: (s, c, n) => (Object.hasOwn(stubs, s) ? { url: "stub:" + s, shortCircuit: true } : n(s, c)),
  load: (u, c, n) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : n(u, c)),
});
const real = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => real(f, ms === 900000 ? 300 : ms, ...a);
`;

const DOCKER = `#!/bin/sh
case "$1" in
  run) while [ "$1" != --name ]; do shift; done; echo up > "$STATE/container-$2"; echo id;;
  exec) exit 0;;
  port) echo 127.0.0.1:5999;;
  rm) rm -f "$STATE/container-$3";;
esac
`;

const PNPM = `#!/bin/sh
if [ "$1" = install ]; then
  if [ -n "$INSTALL_BYTES" ]; then yes output | head -c "$INSTALL_BYTES"; echo "install broke"; exit 1; fi
  exit 0
fi
echo $$ > "$STATE/demo.pid"
exec "${process.execPath}" -e 'require("http").createServer((q, r) => r.end("ok")).listen(0, function () { if (!process.env.NEVER_READY) console.log("ready http://localhost:" + this.address().port); })'
`;

interface Fixture {
  root: string;
  repo: string;
  state: string;
  scratch: string;
  bin: string;
}

function fixture(t: TestContext): Fixture {
  const root = mkdtempSync(join(tmpdir(), "capture-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [repo, demo, state, scratch, bin] = [
    "repo",
    "demo",
    "state",
    "scratch",
    "bin",
  ].map((name) => join(root, name));
  for (const folder of [repo, demo, state, scratch, bin, join(repo, "docs")])
    mkdirSync(folder, { recursive: true });
  mkdirSync(join(repo, "dist"));
  writeFileSync(join(repo, "dist", "index.js"), "");
  writeFileSync(join(repo, "docs", "captures.ts"), SCENES);
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({ name: "@acme/m", type: "module", main: "dist/index.js" }),
  );
  writeFileSync(join(demo, "package.json"), JSON.stringify({ name: "demo" }));
  writeFileSync(join(demo, "antelope.config.ts"), "export default {};\n");
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: demo });
  execFileSync("git", ["add", "-A"], { cwd: demo });
  execFileSync(
    "git",
    ["-c", "user.name=a", "-c", "user.email=a@a", "commit", "-qm", "demo"],
    { cwd: demo },
  );
  writeFileSync(join(root, "stubs.mjs"), STUBS);
  writeFileSync(join(bin, "docker"), DOCKER);
  writeFileSync(join(bin, "pnpm"), PNPM);
  chmodSync(join(bin, "docker"), 0o755);
  chmodSync(join(bin, "pnpm"), 0o755);
  const git = execFileSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  symlinkSync(git, join(bin, "git"));
  return { root, repo, state, scratch, bin };
}

interface Outcome {
  code: number | null;
  output: string;
}

function runCapture(
  fixture: Fixture,
  env: NodeJS.ProcessEnv,
  interrupt?: NodeJS.Signals,
): Promise<Outcome> {
  const started = spawn(
    process.execPath,
    ["--import", join(fixture.root, "stubs.mjs"), BIN],
    {
      cwd: fixture.repo,
      env: {
        ...process.env,
        PATH: `${fixture.bin}:/usr/bin:/bin`,
        STATE: fixture.state,
        TMPDIR: fixture.scratch,
        ANTELOPEJS_CAPTURE_DEMO_URL: `file://${join(fixture.root, "demo")}`,
        ...env,
      },
    },
  );
  let output = "";
  const watch = (chunk: Buffer): void => {
    output += chunk.toString();
    if (interrupt && output.includes("browser up")) started.kill(interrupt);
  };
  started.stdout.on("data", watch);
  started.stderr.on("data", watch);
  const deadline = setTimeout(() => started.kill("SIGKILL"), DEADLINE_MS);
  return new Promise((done) => {
    started.on("close", (code) => {
      clearTimeout(deadline);
      done({ code, output });
    });
  });
}

function demoAlive(state: string): boolean {
  const pid = Number(textOf(join(state, "demo.pid")));
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("capture refuses an unbuilt module before it starts the demo, and names what to build", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "capture-run-"));
  const demoUrl = process.env.ANTELOPEJS_CAPTURE_DEMO_URL;
  process.env.ANTELOPEJS_CAPTURE_DEMO_URL = join(root, "no-demo");
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    if (demoUrl === undefined) delete process.env.ANTELOPEJS_CAPTURE_DEMO_URL;
    else process.env.ANTELOPEJS_CAPTURE_DEMO_URL = demoUrl;
  });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      name: "@antelopejs/fixture",
      type: "module",
      main: "dist/index.js",
    }),
  );
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs", "captures.ts"), SCENES);
  await assert.rejects(
    capture(
      root,
      { check: true, scene: undefined, demoRef: "main" },
      new AbortController().signal,
    ),
    {
      message:
        "the module is not built, so the demo would load it without its build output:\n" +
        "  @antelopejs/fixture: dist/index.js is missing\n" +
        "Run pnpm run build first.",
    },
  );
});

for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const)
  test(
    `${signal} during the capture stops the demo and PostgreSQL, removes the scratch checkout and exits ${code}, where a capture without a handler dies and leaves all three`,
    POSIX,
    async (t) => {
      const setup = fixture(t);
      const outcome = await runCapture(setup, {}, signal);
      assert.equal(outcome.code, code, outcome.output);
      assert.deepEqual(entriesOf(setup.state), ["demo.pid"]);
      assert.deepEqual(entriesOf(setup.scratch), []);
      assert.equal(demoAlive(setup.state), false);
    },
  );

test(
  "a demo that is never ready is stopped and the capture exits 1, where a demo started inside the rejected promise is never stopped and its pipes hang the command",
  POSIX,
  async (t) => {
    const setup = fixture(t);
    const outcome = await runCapture(setup, { NEVER_READY: "1" });
    assert.equal(outcome.code, 1, outcome.output);
    assert.match(outcome.output, /the demo was not ready/);
    assert.equal(demoAlive(setup.state), false);
    assert.deepEqual(entriesOf(setup.state), ["demo.pid"]);
  },
);

test(
  "a failed install with over 1 MiB of output reports its last line, where the default buffer cuts the output and loses it",
  POSIX,
  async (t) => {
    const setup = fixture(t);
    const outcome = await runCapture(setup, { INSTALL_BYTES: "2000000" });
    assert.equal(outcome.code, 1);
    assert.match(outcome.output, /pnpm install --no-frozen-lockfile failed/);
    assert.match(outcome.output, /install broke/);
  },
);

test(
  "a command that cannot start is named with the reason, where the message prints undefined for its missing output",
  POSIX,
  async (t) => {
    const setup = fixture(t);
    rmSync(join(setup.bin, "pnpm"));
    const outcome = await runCapture(setup, {});
    assert.equal(outcome.code, 1);
    assert.match(outcome.output, /spawnSync pnpm ENOENT/);
    assert.doesNotMatch(outcome.output, /undefined/);
    assert.equal(existsSync(join(setup.state, "demo.pid")), false);
  },
);
