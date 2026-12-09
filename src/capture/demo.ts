import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { parse, stringify } from "yaml";

import {
  child,
  flag,
  object,
  optStr,
  parseJson,
  strings,
  type JsonObject,
} from "../garden/json.ts";

/** The instant the demo and the browser treat as now: 2026-06-15 09:00 UTC, which is 10:00 in Brussels. */
export const DEMO_NOW = "2026-06-15T09:00:00Z";

const USAGE =
  "Usage: antelopejs-capture [--check] [--scene <id>] [--demo-ref <ref>]";

export interface CaptureArgs {
  check: boolean;
  scene: string | undefined;
  demoRef: string;
}

export function parseCaptureArgs(args: string[]): CaptureArgs {
  try {
    const { values } = parseArgs({
      args,
      allowPositionals: false,
      options: {
        check: { type: "boolean" },
        scene: { type: "string" },
        "demo-ref": { type: "string" },
      },
    });
    return {
      check: values.check ?? false,
      scene: values.scene,
      demoRef: values["demo-ref"] ?? "main",
    };
  } catch (error) {
    throw new Error(USAGE, { cause: error });
  }
}

interface DemoEnvironmentOptions {
  databaseUrl: string;
  mongoUrl: string;
  database: string;
  port: number;
}

/** What the demo's capture start script reads, over the caller's own environment. */
export function demoEnvironment(
  options: DemoEnvironmentOptions,
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    TZ: "UTC",
    HELIO_NOW: DEMO_NOW,
    HELIO_SIMULATORS: "off",
    DATABASE_URL: options.databaseUrl,
    MONGODB_URL: options.mongoUrl,
    MONGODB_DATABASE: options.database,
    PORT: String(options.port),
    DMS_CLIENT_BASE_URL: `http://localhost:${options.port}`,
  };
}

/** A package of the capturing repository that the demo resolves to its working tree. */
export interface PublishedPackage {
  name: string;
  folder: string;
  manifest: JsonObject;
}

function publishedPackage(folder: string): PublishedPackage | undefined {
  try {
    const manifest = object(
      parseJson(readFileSync(join(folder, "package.json"), "utf8")),
      "package.json",
    );
    const name = optStr(manifest, "name");
    if (flag(manifest, "private") || name === undefined) return undefined;
    return { name, folder, manifest };
  } catch {
    return undefined;
  }
}

/** Every published package of `root`: the root itself, then each `packages/*` folder in name order, private ones left out. */
export function publishedPackages(root: string): PublishedPackage[] {
  const folders = [root];
  try {
    const entries = readdirSync(join(root, "packages"), {
      withFileTypes: true,
    });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name)))
      if (entry.isDirectory()) folders.push(join(root, "packages", entry.name));
  } catch {
    folders.length = 1;
  }
  return folders.flatMap((folder) => publishedPackage(folder) ?? []);
}

/**
 * The pnpm overrides that make a checkout of the demo run the capturing repository's own packages:
 * every published package of `root` mapped to its folder.
 */
export function packageOverrides(root: string): JsonObject {
  const overrides: JsonObject = {};
  for (const { name, folder } of publishedPackages(root))
    overrides[name] = `file:${folder}`;
  return overrides;
}

/**
 * The demo's `pnpm-workspace.yaml` with the overrides and the build allowances added. pnpm 11 reads
 * these settings only there, and pnpm 10.6 and later prefer it over `package.json`, so a setting the
 * demo keeps in `package.json` must be in the workspace file too.
 */
export function workspaceWithOverrides(
  text: string,
  overrides: JsonObject,
  builds: string[],
): string {
  const existing =
    text.trim() === "" ? {} : object(parse(text), "pnpm-workspace.yaml");
  const settings: JsonObject = {
    ...existing,
    overrides: { ...child(existing, "overrides"), ...overrides },
  };
  const allowed = [...strings(existing, "onlyBuiltDependencies"), ...builds];
  if (allowed.length) settings.onlyBuiltDependencies = [...new Set(allowed)];
  return stringify(settings);
}

export interface CheckoutSettings {
  pnpm: JsonObject;
  workspace: string;
}

/**
 * What a checkout of the demo is patched with: the demo's own `pnpm` field and workspace file, plus the
 * overrides for the packages of `root`, which win over a demo override of the same name. Both places get
 * the same settings, because the pnpm that runs the install decides which one it reads.
 */
export function checkoutSettings(
  pnpm: JsonObject,
  workspace: string,
  root: string,
): CheckoutSettings {
  const overrides = { ...child(pnpm, "overrides"), ...packageOverrides(root) };
  return {
    pnpm: { ...pnpm, overrides },
    workspace: workspaceWithOverrides(
      workspace,
      overrides,
      strings(pnpm, "onlyBuiltDependencies"),
    ),
  };
}

/** Where a patched checkout keeps the demo's own `antelope.config.ts`, which the generated one imports. */
const BASE_CONFIG = "antelope.capture-base.config.ts";

/**
 * An `antelope.config.ts` that returns the demo's own config, from {@link BASE_CONFIG}, with every module the demo
 * takes from the registry as one of `packages` loaded from that package's folder instead. @antelopejs/core packs a
 * `package` source from the registry into its module cache, and `ajs dms dev` reads the Vue layer from there, so the
 * pnpm overrides alone leave the demo on the published version.
 */
function workingTreeConfig(packages: PublishedPackage[]): string {
  const folders = packages.map(({ name, folder }) => [name, folder]);
  return `import base from "./${BASE_CONFIG}";

const folders = new Map(${JSON.stringify(folders)});

export default async (context) => {
  const config = base instanceof Function ? await base(context) : base;
  const modules = Object.entries(config.modules ?? {}).map(([id, entry]) => {
    const folder = entry?.source?.type === "package" ? folders.get(entry.source.package) : undefined;
    return [id, folder === undefined ? entry : { ...entry, source: { type: "local", path: folder } }];
  });
  return { ...config, modules: Object.fromEntries(modules) };
};
`;
}

/**
 * Patches a checkout of the demo at `demo` to run the published packages of `root` from their folders: the
 * {@link checkoutSettings} for its install, and an `antelope.config.ts` that loads those packages' modules locally.
 */
export function patchCheckout(demo: string, root: string): void {
  const manifestPath = join(demo, "package.json");
  const manifest = object(
    parseJson(readFileSync(manifestPath, "utf8")),
    "package.json",
  );
  const workspacePath = join(demo, "pnpm-workspace.yaml");
  const settings = checkoutSettings(
    child(manifest, "pnpm"),
    existsSync(workspacePath) ? readFileSync(workspacePath, "utf8") : "",
    root,
  );
  const patched: JsonObject = { ...manifest, pnpm: settings.pnpm };
  writeFileSync(manifestPath, `${JSON.stringify(patched, null, 2)}\n`);
  writeFileSync(workspacePath, settings.workspace);
  const configPath = join(demo, "antelope.config.ts");
  copyFileSync(configPath, join(demo, BASE_CONFIG));
  writeFileSync(configPath, workingTreeConfig(publishedPackages(root)));
}
