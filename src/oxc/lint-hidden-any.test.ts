import assert from "node:assert/strict";
import { test } from "node:test";

import { lintProject } from "./helpers/lint-project.ts";

const HIDDEN_ANY_RULES = [
  "typescript(no-unnecessary-type-parameters)",
  "typescript(no-unsafe-argument)",
  "typescript(no-unsafe-assignment)",
  "typescript(no-unsafe-return)",
  "typescript(use-unknown-in-catch-callback-variable)",
];

const singleUseGeneric = `
/** Single-use type parameter that hides unknown. */
export function logId<Id>(id: Id): void {
  console.error(id);
}
`;

const typedAnySources = `
interface PackageManifest { version: string }
type DataValue = string | number | boolean | null | DataValue[] | { [key: string]: DataValue };

/** dms-database #65: const parsed: PackageManifest = JSON.parse(manifest). */
export function manifestVersion(manifest: string): string {
  const parsed: PackageManifest = JSON.parse(manifest);
  return parsed.version;
}

/** dms-automation #86: parseJsonText returning JSON.parse as DataValue. */
export function parseJsonText(text: string): DataValue {
  return JSON.parse(text);
}

/** dms-automation realtime.ts:27, a catch callback inferring any. */
export function relay(publish: Promise<void>): void {
  publish.catch((err) => console.error(err.message));
}

declare function takeManifest(manifest: PackageManifest): void;

/** tooling-configs#69 review: JSON.parse passed straight to a typed parameter. */
export function register(text: string): void {
  takeManifest(JSON.parse(text));
}
`;

const ordinaryCode = `
interface PackageManifest { version: string }

export function identity<T>(value: T): T {
  return value;
}

export function first<T>(items: readonly T[]): T | undefined {
  return items[0];
}

export function byKey<T, K extends keyof T>(items: readonly T[], key: K): T[K][] {
  return items.map((item) => item[key]);
}

export function isManifest(value: unknown): value is PackageManifest {
  return value !== null && typeof value === "object" && "version" in value;
}

export function manifestVersion(manifest: string): string {
  const parsed: unknown = JSON.parse(manifest);
  if (!isManifest(parsed)) throw new TypeError("not a package manifest");
  return parsed.version;
}

export function relay(publish: Promise<void>): void {
  publish.catch((err: unknown) => console.error(err));
}

export function parseCount(text: string): number {
  return Number.parseInt(text, 10);
}
`;

function hiddenAnyFindings(files: Record<string, string>): string[] {
  const project = lintProject(true);
  try {
    for (const [path, source] of Object.entries(files))
      project.write(path, source);
    const result = project.run();
    return result.diagnostics
      .filter(
        (diagnostic: { code: string; filename: string }) =>
          HIDDEN_ANY_RULES.includes(diagnostic.code) &&
          Object.hasOwn(files, diagnostic.filename),
      )
      .map(
        (diagnostic: {
          code: string;
          filename: string;
          labels: { span: { line: number } }[];
        }) =>
          `${diagnostic.filename}:${diagnostic.labels[0]?.span.line} ${diagnostic.code}`,
      )
      .toSorted();
  } finally {
    project.remove();
  }
}

test("a single-use type parameter that hides unknown fails", () => {
  assert.deepEqual(hiddenAnyFindings({ "generics.ts": singleUseGeneric }), [
    "generics.ts:3 typescript(no-unnecessary-type-parameters)",
  ]);
});

test("any bound to a typed local, argument, return or catch callback fails (dms-database #65, dms-automation #86)", () => {
  assert.deepEqual(hiddenAnyFindings({ "sources.ts": typedAnySources }), [
    "sources.ts:13 typescript(no-unsafe-return)",
    "sources.ts:18 typescript(use-unknown-in-catch-callback-variable)",
    "sources.ts:25 typescript(no-unsafe-argument)",
    "sources.ts:7 typescript(no-unsafe-assignment)",
  ]);
});

test("generics used twice, unknown narrowed by a guard and typed catch callbacks pass", () => {
  assert.deepEqual(hiddenAnyFindings({ "ordinary.ts": ordinaryCode }), []);
});
