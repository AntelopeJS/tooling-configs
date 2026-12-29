import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

import { isObject, type JsonObject, type JsonValue } from "../garden/json.ts";
import { isText } from "../oxc/guardrails/self-package.ts";

/** The protocol of a spec that takes its range from a catalog of the workspace. */
export const CATALOG = "catalog:";

/** Each catalog the workspace declares, by name, with the range it gives each package; `catalog` is the one named `default`. */
export type Catalogs = ReadonlyMap<string, ReadonlyMap<string, string>>;

function catalogEntries(value: JsonValue | undefined): [string, string][] {
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([name, range]) =>
    isText(range) ? [[name, range]] : [],
  );
}

/** The parsed document that declares the workspace's catalogs and the paths in it that hold `catalog` and `catalogs`: pnpm's `pnpm-workspace.yaml`, else Bun's root package.json, under `workspaces` or at its top level. */
function catalogSource(root: string) {
  const pnpm = join(root, "pnpm-workspace.yaml");
  const isPnpm = existsSync(pnpm);
  const manifest = join(root, "package.json");
  const text = isPnpm
    ? readFileSync(pnpm, "utf8")
    : existsSync(manifest)
      ? readFileSync(manifest, "utf8")
      : "{}";
  const parsed: JsonValue = parse(text, { merge: true });
  return {
    parsed: isObject(parsed) ? parsed : {},
    prefixes: isPnpm ? [[]] : [["workspaces"], []],
  };
}

function objectAt(
  root: JsonObject,
  path: readonly string[],
): JsonObject | undefined {
  let current: JsonValue | undefined = root;
  for (const key of path) {
    if (!isObject(current)) return undefined;
    current = current[key];
  }
  return isObject(current) ? current : undefined;
}

/** The catalogs of the workspace at `root`. */
export function workspaceCatalogs(root: string): Catalogs {
  const { parsed, prefixes } = catalogSource(root);
  const catalogs = new Map<string, ReadonlyMap<string, string>>();
  const add = (name: string, value: JsonValue | undefined) => {
    const entries = catalogEntries(value);
    if (entries.length === 0 && !catalogs.has(name)) return;
    catalogs.set(name, new Map([...(catalogs.get(name) ?? []), ...entries]));
  };
  for (const prefix of prefixes) {
    const section = objectAt(parsed, prefix);
    if (!section) continue;
    add("default", section.catalog);
    if (isObject(section.catalogs))
      for (const [name, entries] of Object.entries(section.catalogs))
        add(name, entries);
  }
  return catalogs;
}

/** The range `spec` installs `name` at: `spec` itself, its catalog entry for a `catalog:` spec, or undefined for another protocol or a path. */
export function resolvedRange(
  catalogs: Catalogs,
  name: string,
  spec: string,
): string | undefined {
  if (spec.startsWith(CATALOG))
    return catalogs.get(spec.slice(CATALOG.length) || "default")?.get(name);
  return /[:/]/.test(spec) ? undefined : spec;
}
