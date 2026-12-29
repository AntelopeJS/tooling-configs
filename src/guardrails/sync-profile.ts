import { isObject, list, optStr, parseJson } from "../garden/json.ts";
import type { AgentsBlockContext } from "./agents-block.ts";
import { gh } from "./gh.ts";

export type Profile = AgentsBlockContext["profile"];

export const PROFILES: readonly Profile[] = ["full", "template"];

/** The `sync` and `sync:check` scripts of `profile`, as `antelopejs-sync` writes them to `package.json`. */
export function scripts(profile: Profile) {
  const flag = profile === "template" ? " --profile template" : "";
  return {
    sync: `antelopejs-sync${flag}`,
    check: `antelopejs-sync --check${flag}`,
  };
}

/** The `pack` custom property of the repository at `root`, read through `gh`, or `undefined` when `gh` is missing, signed out or cannot read it, the repository sets no `pack`, or its value names no profile. */
function declaredPack(root: string): Profile | undefined {
  const values = gh(["api", "repos/{owner}/{repo}/properties/values"], root);
  if (values === undefined) return undefined;
  let pack: string | undefined;
  try {
    pack = list(parseJson(values), "property values")
      .filter((entry) => isObject(entry) && entry.property_name === "pack")
      .map((entry) => (isObject(entry) ? optStr(entry, "value") : undefined))
      .at(0);
  } catch {
    return undefined;
  }
  return PROFILES.find((profile) => profile === pack);
}

/**
 * Why sync refuses to run `profile` in the repository at `root`: its `pack` repository property names the other profile,
 * so a `sync` script that lost or gained `--profile template` would give a template the full profile's hooks, `CLAUDE.md`
 * and `prepare` script, or a full repository the template's. `undefined` when the profile matches or the property cannot be read.
 */
export function profileContradiction(
  root: string,
  profile: Profile,
): string | undefined {
  const pack = declaredPack(root);
  if (pack === undefined || pack === profile) return undefined;
  const { sync, check } = scripts(pack);
  return `antelopejs-sync runs the ${profile} profile but this repository's pack property is ${pack}: set "sync" to "${sync}" and "sync:check" to "${check}"`;
}
