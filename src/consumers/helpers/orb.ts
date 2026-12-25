import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";

import { freePort } from "../../guardrails/helpers/free-port.ts";

/** What the fake GitHub saw: the password of each request's basic auth, and the most requests it held at once. */
interface Seen {
  passwords: string[];
  maxActive: number;
}

/** A local server in place of github.com that holds each request `holdMs`, then answers 404, after a 401 challenge to an unauthenticated request when `challenge` is set. */
export async function fakeGitHub(
  t: TestContext,
  { challenge, holdMs }: { challenge: boolean; holdMs: number },
): Promise<{ port: number; seen: Seen }> {
  const seen: Seen = { passwords: [], maxActive: 0 };
  let active = 0;
  const server = createServer((request, response) => {
    active += 1;
    seen.maxActive = Math.max(seen.maxActive, active);
    const header = request.headers.authorization;
    if (header !== undefined)
      seen.passwords.push(
        Buffer.from(header.replace(/^Basic /u, ""), "base64")
          .toString()
          .replace(/^[^:]*:/u, ""),
      );
    setTimeout(() => {
      active -= 1;
      if (challenge && header === undefined)
        response.writeHead(401, { "WWW-Authenticate": 'Basic realm="github"' });
      else response.writeHead(404);
      response.end();
    }, holdMs);
  });
  const port = await freePort();
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { port, seen };
}

/** Sets `vars` in `process.env`, deleting those set to undefined, until the test ends. */
export function useEnv(
  t: TestContext,
  vars: Record<string, string | undefined>,
) {
  const saved = Object.fromEntries(
    Object.keys(vars).map((key) => [key, process.env[key]]),
  );
  const apply = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(vars);
  t.after(() => apply(saved));
}

const FAKE_GH = [
  "#!/bin/sh",
  'n=$(( $(cat "$GH_CALLS" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$GH_CALLS"',
  '[ "$n" -gt 5 ] && exit 1',
  '[ -n "$FAKE_GH_OFFLINE" ] && exit 1',
  "token=${GH_TOKEN:-$FAKE_GH_LOGIN}",
  "[ -n \"$token\" ] || token=$(printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill | sed -n 's/^password=//p')",
  '[ -n "$token" ] || exit 1',
  'case "$1 $2" in',
  '  "auth token") echo "$token" ;;',
  '  "auth git-credential") echo username=x-access-token; echo "password=$token" ;;',
  "esac",
  "",
].join("\n");

/**
 * Makes this process a machine whose global git config sends github.com to the fake GitHub on `port` and answers its
 * credentials with a helper of its own (password `orb-token`), as an Amp orb's does, until the test ends. Its `gh`
 * honours `GH_TOKEN`, has a login of its own only when `ghLogin` is set, and without either asks `git credential fill`
 * for its token, as gh does in an orb, unless `ghOffline` makes it fail at once. That gh counts its runs and fails from the sixth on, so a credential helper that
 * re-enters it ends instead of storming. `origin` stands in for github.com in place of the server on `port`.
 */
export function orbMachine(
  t: TestContext,
  port: number,
  {
    ghLogin,
    ghToken,
    ghOffline,
    origin = `http://127.0.0.1:${port}/`,
  }: {
    ghLogin?: string;
    ghToken?: string;
    ghOffline?: boolean;
    origin?: string;
  },
) {
  const root = mkdtempSync(join(tmpdir(), "consumers-orb-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  const global = join(root, "gitconfig");
  writeFileSync(
    global,
    `[url "${origin}"]\n\tinsteadOf = https://github.com/\n[credential]\n\thelper = "!f() { echo username=orb; echo password=orb-token; }; f"\n`,
  );
  const calls = join(root, "gh-calls");
  useEnv(t, {
    PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
    GIT_CONFIG_GLOBAL: global,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: undefined,
    SSH_ASKPASS: undefined,
    GH_CALLS: calls,
    FAKE_GH_LOGIN: ghLogin,
    FAKE_GH_OFFLINE: ghOffline ? "1" : undefined,
    GH_TOKEN: ghToken,
    GITHUB_TOKEN: undefined,
  });
  return {
    bin,
    dir: join(root, "checkouts"),
    ghCalls: () =>
      existsSync(calls) ? Number(readFileSync(calls, "utf8")) : 0,
  };
}
