#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { runCliAsync } from "../guardrails/cli.ts";
import { checkLocales, type LocaleChecks } from "../module-checks/locales.ts";

async function configOf(root: string): Promise<LocaleChecks> {
  const file = join(root, "locales.config.mts");
  if (!existsSync(file)) return {};
  const config: { default?: LocaleChecks } = await import(
    pathToFileURL(file).href
  );
  if (config.default === undefined)
    throw new Error(`${file} has no default export`);
  return config.default;
}

await runCliAsync(async () => {
  const { positionals } = parseArgs({ allowPositionals: true });
  const root = resolve(positionals[0] ?? ".");
  const failures = checkLocales(root, await configOf(root));
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  return failures.length ? 1 : 0;
});
