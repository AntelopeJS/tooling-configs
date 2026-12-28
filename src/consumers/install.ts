import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  isObject,
  isString,
  type JsonValue,
  optChild,
  parseJson,
} from "../garden/json.ts";
import { type CommandResult, runCommand } from "../guardrails/run-command.ts";
import { pnpmLockfiles } from "../guardrails/singleton-packages.ts";

/** What every command of a run over the consumers has in its environment. */
export const RUN_ENV = { CI: "true", NODE_NO_WARNINGS: "1" };
const CHECKED_SCRIPTS = new Set([
  "checks:prepare",
  "typecheck",
  "lint",
  "knip",
]);
/** The variables of the operator's environment that code of a consumer sees: none of them holds a credential. */
const CONSUMER_VARIABLE =
  /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|LANG|LC_\w+|TERM|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|(?:HTTPS?|ALL|NO)_PROXY)$/iu;
/** The home folder of the consumers' code, beside their checkouts. */
const CONSUMER_HOME = ".home";
const PRIVATE_SCOPE = "@antelopejs-private";
/** The environment variable that holds the token of the registry of {@link PRIVATE_SCOPE}. */
const PRIVATE_TOKEN_ENV = "NPM_ANTELOPE_TOKEN";
/** Goes in the home of the fetch: pnpm expands no variable in the credentials of a project's `.npmrc`. */
const PRIVATE_NPMRC = `${PRIVATE_SCOPE}:registry=https://npm.antelopejs.cloud/
//npm.antelopejs.cloud/:_authToken=\${${PRIVATE_TOKEN_ENV}}
`;

/** The manifest in `text`, empty when there is none or it is no JSON object. */
export function parseManifest(
  text: string | undefined,
): Record<string, JsonValue> {
  if (text === undefined) return {};
  try {
    const value = parseJson(text);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

/** The variables that name `home` as the home folder, with pnpm's own folder in it. */
function homeEnv(home: string) {
  return {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    PNPM_HOME: join(home, "pnpm"),
  };
}

/** The environment the code of the consumers checked out in `checkouts` runs in: {@link CONSUMER_VARIABLE} of the operator's, and a home of its own, which keeps the package store between runs. */
export function consumerEnv(checkouts: string) {
  const kept = Object.entries(process.env).filter(([name]) =>
    CONSUMER_VARIABLE.test(name),
  );
  return {
    ...Object.fromEntries(kept),
    ...RUN_ENV,
    ...homeEnv(join(checkouts, CONSUMER_HOME)),
  };
}

type ConsumerEnv = ReturnType<typeof consumerEnv>;

/** The scripts `antelopejs-checks` runs for `typecheck`, `lint` and `knip`: `checks:prepare`, `typecheck`, `lint`, `lint:*` and `knip`. */
function checkScripts(dir: string): string[] {
  const manifest = parseManifest(
    readFileSync(join(dir, "package.json"), "utf8"),
  );
  return Object.entries(optChild(manifest, "scripts") ?? {}).flatMap(
    ([key, text]) =>
      (CHECKED_SCRIPTS.has(key) || key.startsWith("lint:")) && isString(text)
        ? [text]
        : [],
  );
}

/** Downloads into the store of `env` the packages of each lockfile that names a {@link PRIVATE_SCOPE} package. Only this step holds the registry token: it runs in a folder with the lockfile and no other file of the consumer, and with a new home, since code of a consumer can write to the home of `env`. */
async function fetchPrivate(
  dir: string,
  lockfiles: string[],
  env: ConsumerEnv,
): Promise<CommandResult | undefined> {
  const token = process.env[PRIVATE_TOKEN_ENV];
  if (!token) return undefined;
  const { packageManager } = parseManifest(
    readFileSync(join(dir, "package.json"), "utf8"),
  );
  for (const file of lockfiles) {
    const lockfile = readFileSync(join(dir, file), "utf8");
    if (!lockfile.includes(`${PRIVATE_SCOPE}/`)) continue;
    const scratch = mkdtempSync(join(tmpdir(), "antelopejs-consumers-fetch-"));
    try {
      writeFileSync(join(scratch, "pnpm-lock.yaml"), lockfile);
      const home = join(scratch, "home");
      mkdirSync(home);
      writeFileSync(join(home, ".npmrc"), PRIVATE_NPMRC);
      writeFileSync(
        join(scratch, "package.json"),
        JSON.stringify({ private: true, packageManager }),
      );
      const result = await runCommand(
        "pnpm",
        ["fetch", "--store-dir", join(env.PNPM_HOME, "store")],
        {
          cwd: scratch,
          env: {
            ...env,
            ...homeEnv(home),
            [PRIVATE_TOKEN_ENV]: token,
          },
        },
      );
      if (result.status !== 0) return result;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  return undefined;
}

/** Installs the consumer in `dir` from its lockfiles, and each nested project its `typecheck`, `lint` and `knip` read. Lists the lockfiles first: that runs git with the operator's environment, and an install script could change the git config of the checkout. */
export async function install(
  dir: string,
  env: ConsumerEnv,
): Promise<CommandResult> {
  const lockfiles = pnpmLockfiles(dir);
  const refused = await fetchPrivate(dir, lockfiles, env);
  if (refused !== undefined) return refused;
  const installIn = (cwd: string) =>
    runCommand("pnpm", ["install", "--frozen-lockfile"], { cwd, env });
  const scripts = checkScripts(dir);
  const root = await installIn(dir);
  if (root.status !== 0) return root;
  const nested = lockfiles
    .map((file) => dirname(file))
    .filter((sub) => sub !== "." && !existsSync(join(dir, sub, "node_modules")))
    .filter((sub) => scripts.some((script) => script.includes(sub)));
  for (const sub of nested) {
    const result = await installIn(join(dir, sub));
    if (result.status !== 0) return result;
  }
  return root;
}
