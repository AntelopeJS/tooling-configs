import assert from "node:assert/strict";
import { test } from "node:test";

import { lintLayer } from "./helpers/lint-layer.ts";
import { lintProject } from "./oxc/helpers/lint-project.ts";

const FORMATTERS = `export function describe(value: unknown): string {
  return String(value);
}
export function describeObject(value: object): string {
  return String(value);
}
export function describeDefined(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}
export function describeRecord(value: { name: string }): string {
  return String(value);
}
export function describeError(value: Error): string {
  return String(value);
}
`;

test("oxlint no-base-to-string skips an unknown, also once narrowed past null and undefined, and still reports declared object types", () => {
  const project = lintProject(true);
  try {
    project.write("format.ts", FORMATTERS);
    const { diagnostics } = project.run();
    assert.deepEqual(
      diagnostics
        .filter(
          (diagnostic: { code: string }) =>
            diagnostic.code === "typescript(no-base-to-string)",
        )
        .map(
          (diagnostic: {
            filename: string;
            labels: { span: { line: number } }[];
          }) => `${diagnostic.filename}:${diagnostic.labels[0]?.span.line}`,
        ),
      ["format.ts:5", "format.ts:12"],
    );
  } finally {
    project.remove();
  }
});

test("the .vue no-base-to-string skips an unknown, also once narrowed past null and undefined, and still reports declared object types", async () => {
  const findings = await lintLayer(
    {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, module: "esnext" },
        include: ["*.vue"],
      }),
      "Format.vue": `<script setup lang="ts">\n${FORMATTERS.replaceAll("export ", "")}</script>\n\n<template><div>{{ describe(1) }}{{ describeObject({}) }}</div></template>\n`,
    },
    ["Format.vue"],
  );
  assert.deepEqual(
    findings.filter((finding) =>
      finding.endsWith(" @typescript-eslint/no-base-to-string"),
    ),
    [
      "Format.vue:6 @typescript-eslint/no-base-to-string",
      "Format.vue:13 @typescript-eslint/no-base-to-string",
    ],
  );
});
