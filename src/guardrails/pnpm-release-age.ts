import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { isMap, isScalar, isSeq, parseDocument } from "yaml";

import { admits } from "../garden/semver.ts";
import { gitFiles } from "./files.ts";
import { parseManifest } from "./package.ts";
import {
  EXCLUDE,
  FRESH_RELEASES,
  HONOURS_RELEASE_AGE,
  installFolders,
  MINIMUM_RELEASE_AGE,
  minutes,
  RELEASE_AGE,
  WORKSPACE_FILE,
} from "./pnpm-workspace.ts";

/** Why the `pnpm-workspace.yaml` of the install root `folder` lets pnpm install a release the day it is published, or lets that age hold back an AntelopeJS release; empty when it does neither. */
function releaseAgeFailures(root: string, folder: string): string[] {
  const path =
    folder === "" ? WORKSPACE_FILE : posix.join(folder, WORKSPACE_FILE);
  const file = join(root, path);
  if (!existsSync(file))
    return [
      `${path} is missing, so pnpm installs a release the day it is published.`,
    ];
  const document = parseDocument(readFileSync(file, "utf8"));
  if (document.errors.length)
    return [`${path}: ${document.errors[0]?.message ?? "invalid YAML"}`];
  const settings = isMap(document.contents) ? document.contents : undefined;
  const age = settings?.get(RELEASE_AGE);
  const excluded = settings?.get(EXCLUDE);
  const ageFailure =
    age == null
      ? `${path} does not set ${RELEASE_AGE}, so pnpm installs a release the day it is published.`
      : `${path} sets ${RELEASE_AGE} to ${JSON.stringify(age)}, not a number of minutes of at least ${MINIMUM_RELEASE_AGE} (one day), so pnpm installs a release published less than a day ago.`;
  return [
    ...((minutes(age) ?? 0) >= MINIMUM_RELEASE_AGE ? [] : [ageFailure]),
    ...(isSeq(excluded) &&
    excluded.items.some(
      (item) => isScalar(item) && item.value === FRESH_RELEASES,
    )
      ? []
      : [
          `${path} does not list "${FRESH_RELEASES}" under ${EXCLUDE}, so an install waits a day for an AntelopeJS release.`,
        ]),
  ];
}

/** The folders, `""` for the root, whose `pnpm-workspace.yaml` `pnpm:release-age` reads: each folder pnpm installs as its own workspace root. */
export function releaseAgeFolders(root: string): string[] {
  return installFolders(
    root,
    parseManifest(readFileSync(join(root, "package.json"), "utf8")),
  );
}

/** A `package.json` failure of `pnpm:release-age`; `sync` is whether `antelopejs-sync` repairs it. */
interface PinFailure {
  message: string;
  sync: boolean;
}

/** The root's pnpm pin when it honours `minimumReleaseAge`, which a nested `package.json` is told to copy. */
function rootPin(root: string): string | undefined {
  try {
    const pin = parseManifest(
      readFileSync(join(root, "package.json"), "utf8"),
    ).packageManager;
    const [manager, version] = pin?.split("@") ?? [];
    return manager === "pnpm" &&
      version !== undefined &&
      admits(`>=${HONOURS_RELEASE_AGE}`, version)
      ? pin
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Each `package.json` of the repository outside `node_modules` that is not valid JSON, or that pins `packageManager` to a pnpm
 * before `HONOURS_RELEASE_AGE`, which ignores `minimumReleaseAge` whatever the workspace file says. Sync raises the root's
 * pin and leaves a nested one alone, so a nested failure says to copy the root's pin.
 */
function packageJsonFailures(root: string): PinFailure[] {
  return gitFiles(root)
    .filter(
      (file) =>
        (file === "package.json" || file.endsWith("/package.json")) &&
        !file.split("/").includes("node_modules") &&
        existsSync(join(root, file)),
    )
    .sort()
    .flatMap((file): PinFailure[] => {
      let pin: string | undefined;
      try {
        pin = parseManifest(
          readFileSync(join(root, file), "utf8"),
        ).packageManager;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return [
          {
            message: `${file} is not valid JSON, so its packageManager pin cannot be read: ${reason}`,
            sync: false,
          },
        ];
      }
      const [manager, version] = pin?.split("@") ?? [];
      if (
        manager !== "pnpm" ||
        version === undefined ||
        admits(`>=${HONOURS_RELEASE_AGE}`, version)
      )
        return [];
      const failure = `${file} pins packageManager to ${pin}, and pnpm before ${HONOURS_RELEASE_AGE} installs a release the day it is published, whatever ${RELEASE_AGE} says.`;
      if (file === "package.json") return [{ message: failure, sync: true }];
      const target = rootPin(root) ?? `pnpm@${HONOURS_RELEASE_AGE} or later`;
      return [
        {
          message: `${failure} Set packageManager in ${file} to ${target}.`,
          sync: false,
        },
      ];
    });
}

/**
 * The `pnpm:release-age` failure: each install root whose `pnpm-workspace.yaml` is missing, sets `minimumReleaseAge` below
 * 1440 or not at all, or does not list `@antelopejs/*` under `minimumReleaseAgeExclude`, and each `package.json` that pins a
 * pnpm before 10.17.0; empty when every one passes.
 */
export function checkReleaseAge(root: string): string {
  const folders = releaseAgeFolders(root).flatMap((folder) =>
    releaseAgeFailures(root, folder),
  );
  const pins = packageJsonFailures(root);
  const failures = [...folders, ...pins.map((pin) => pin.message)];
  if (failures.length === 0) return "";
  const sync = folders.length > 0 || pins.some((pin) => pin.sync);
  return `${failures.join("\n")}\n${sync ? "Run antelopejs-sync.\n" : ""}`;
}
