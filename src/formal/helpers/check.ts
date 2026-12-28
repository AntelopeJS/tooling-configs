import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { CheckSpecOptions } from "../index.ts";

const RUNNER = new URL("../index.ts", import.meta.url).href;
/** The specs the tests check. */
export const FIXTURES = fileURLToPath(new URL("../fixtures", import.meta.url));

type Check = Partial<CheckSpecOptions> & Pick<CheckSpecOptions, "findings">;

/** Runs `checkSpec` in its own process, as a formal skill's check does, on a fixture spec with the result cache off unless `env` turns it on. */
export function check(options: Check, env: Record<string, string> = {}) {
  const spec = { dir: FIXTURES, spec: "Counter", ...options };
  const script = `import { checkSpec } from ${JSON.stringify(RUNNER)};\nawait checkSpec(${JSON.stringify(spec)});\n`;
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", script],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        TLC_DOCKER_PREFIX: "tooling-configs-formal-test",
        ANTELOPEJS_FORMAL_CACHE: "off",
        ...env,
      },
    },
  );
  return {
    status: run.status,
    lines: run.stdout.split("\n").filter((line) => line !== ""),
    stderr: run.stderr,
  };
}

/** The lines a check prints about its rules, without the download and kept-output notices. */
export function rules(lines: string[]) {
  return lines.filter(
    (line) =>
      !line.startsWith("Downloading ") &&
      !line.startsWith("TLC output kept in "),
  );
}
