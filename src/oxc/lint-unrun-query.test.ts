import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { lintProject } from "./helpers/lint-project.ts";

const RULE = "antelopejs(no-unrun-query)";

const interfaceDatabase = fileURLToPath(
  new URL(
    ".",
    import.meta.resolve("@antelopejs/interface-database/package.json"),
  ),
);

const NOVELS = `import type { Table } from "@antelopejs/interface-database";

export declare const novels: Table<{ title: string }>;
`;

type Project = ReturnType<typeof lintProject>;

/** The fields of an oxlint JSON diagnostic the tests read. */
interface Diagnostic {
  code: string;
  filename: string;
  labels: { span: { line: number } }[];
}

function link(project: Project, target: string, path: string): void {
  mkdirSync(dirname(join(project.root, path)), { recursive: true });
  symlinkSync(target, join(project.root, path));
}

/** A direct dependency, linked at `node_modules/@antelopejs/interface-database`. */
function direct(project: Project): void {
  project.write("src/novels.ts", NOVELS);
  link(
    project,
    interfaceDatabase,
    "node_modules/@antelopejs/interface-database",
  );
}

/** pnpm's layout when only `@acme/tables` depends on interface-database: the package sits in the store, never at `node_modules/@antelopejs`. */
function transitive(project: Project): void {
  const tables = "node_modules/.pnpm/@acme+tables@1.0.0/node_modules";
  project.write(
    `${tables}/@acme/tables/package.json`,
    JSON.stringify({ name: "@acme/tables", types: "index.d.ts" }),
  );
  project.write(`${tables}/@acme/tables/index.d.ts`, NOVELS);
  link(project, interfaceDatabase, `${tables}/@antelopejs/interface-database`);
  link(
    project,
    interfaceDatabase,
    "node_modules/.pnpm/@antelopejs+interface-database@0.4.0/node_modules/@antelopejs/interface-database",
  );
  link(
    project,
    join(project.root, tables, "@acme/tables"),
    "node_modules/@acme/tables",
  );
  project.write("src/novels.ts", `export { novels } from "@acme/tables";\n`);
}

/** The lines the rule reports in each of `sources`, linted as the files of one project. */
function reported(sources: readonly string[], install = direct): number[][] {
  const project = lintProject(true);
  try {
    project.write(
      "package.json",
      JSON.stringify({ name: "consumer", type: "module" }),
    );
    for (const [index, source] of sources.entries())
      project.write(`src/case-${index}.ts`, source);
    install(project);
    const diagnostics: Diagnostic[] = project.run().diagnostics;
    return sources.map((_, index) =>
      diagnostics
        .filter(
          ({ code, filename }) =>
            code === RULE && filename === `src/case-${index}.ts`,
        )
        .map(({ labels }) => labels[0].span.line),
    );
  } finally {
    project.remove();
  }
}

/** Sources of a package that depends on interface-database, each with the lines the rule reports in it. */
const CASES: readonly (readonly [string, string, number[]])[] = [
  [
    "an async function or arrow that returns an unrun interface-database query, alone or in a union, is reported",
    `import { novels } from "./novels.ts";

export const count = async () => novels.count();
export async function total() {
  return novels.count();
}
export const maybe = async (fresh: boolean) => (fresh ? novels.count() : null);
`,
    [3, 5, 7],
  ],
  [
    "a then, catch or finally callback that returns an unrun interface-database query is reported",
    `import { novels } from "./novels.ts";

export const counted = Promise.resolve().then(() => novels.count());
export const recovered = Promise.resolve().catch(() => novels.count());
export const settled = Promise.resolve().finally(() => novels.count());
export const total = Promise.resolve().then(function () {
  return novels.count();
});
`,
    [3, 4, 5, 7],
  ],
  [
    "an async function that returns an unrun query behind Promise.resolve is reported",
    `import { novels } from "./novels.ts";

export const count = async () => Promise.resolve(novels.count());
`,
    [3],
  ],
  [
    "an async function that returns unrun queries in an array or a tuple is reported, not the sync callback that builds them",
    `import { novels } from "./novels.ts";

export const counts = async () => [novels.count()];
export async function pair() {
  return [novels.count(), 1] as const;
}
export const mapped = async () =>
  [1].map(() => {
    return novels.count();
  });
`,
    [3, 5, 8],
  ],
  [
    "an async function that returns an unrun query in an object literal, or nested in object literals and arrays, is reported",
    `import { novels } from "./novels.ts";

export const totals = async () => ({ total: novels.count() });
export const page = async () => ({ page: { items: [novels.count()] } });
`,
    [3, 4],
  ],
  [
    "a named function handed to then that returns an unrun query is reported once",
    `import { novels } from "./novels.ts";

function countNovels() {
  return novels.count();
}
async function countLater() {
  return novels.count();
}
export const counted = Promise.resolve().then(countNovels);
export const later = Promise.resolve().then(countLater);
`,
    [7, 9],
  ],
  [
    "resolve called with an unrun query in a new Promise executor is reported",
    `import { novels } from "./novels.ts";

export const counted = new Promise((resolve) => {
  resolve(novels.count());
});
`,
    [4],
  ],
  [
    "an async function that returns an unrun query held by an interface or an object type alias is reported",
    `import type { Datum } from "@antelopejs/interface-database";
import { novels } from "./novels.ts";

interface Totals {
  total: Datum<number>;
}
type Page = { totals: Totals };
function build(): Totals {
  return { total: novels.count() };
}
export const totals = async () => build();
export async function page(): Promise<Page> {
  const result: Page = { totals: build() };
  return result;
}
`,
    [11, 14],
  ],
  [
    "an async function that returns an unrun query held by a mapped, intersected or indexed project type is reported, not a handle holding a table",
    `import type { Datum, Table } from "@antelopejs/interface-database";
import { novels } from "./novels.ts";

interface Totals {
  total: Datum<number>;
}
interface Counts {
  [name: string]: Datum<number>;
}
interface Handles {
  novels: Table<{ title: string }>;
}
declare const frozen: Readonly<Totals>;
declare const partial: Partial<Totals>;
declare const joined: Totals & { page: number };
declare const record: Record<string, Datum<number>>;
declare const counts: Counts;
declare const handles: Readonly<Handles> & Partial<Handles>;
declare const tables: Record<string, Table<{ title: string }>>;
export const values = [
  async () => frozen,
  async () => partial,
  async () => joined,
  async () => record,
  async () => counts,
  async () => handles,
  async () => tables,
];
`,
    [21, 22, 23, 24, 25],
  ],
  [
    "resolve called with an unrun query in a named executor handed to new Promise is reported",
    `import { novels } from "./novels.ts";

function countNovels(resolve: (value: unknown) => void) {
  resolve(novels.count());
}
const countLater = (resolve: (value: unknown) => void) => {
  resolve(novels.count());
};
export const counted = new Promise(countNovels);
export const later = new Promise(countLater);
export const fallback = new Promise(
  (resolve: (value: unknown) => void = () => undefined) => {
    resolve(novels.count());
  },
);
`,
    [4, 7, 13],
  ],
  [
    "resolve called with an unrun query in an overloaded, this-typed, cast, parenthesised or method executor is reported",
    `import { novels } from "./novels.ts";

type Resolve = (value: unknown) => void;
function overloaded(resolve: Resolve): void;
function overloaded(resolve: Resolve, reject: Resolve): void;
function overloaded(resolve: Resolve) {
  resolve(novels.count());
}
function bound(this: void, resolve: Resolve) {
  resolve(novels.count());
}
const cast = ((resolve: Resolve) => {
  resolve(novels.count());
}) as (resolve: Resolve) => void;
const holder = {
  exec(resolve: Resolve) {
    resolve(novels.count());
  },
  field: ((resolve: Resolve) => {
    resolve(novels.count());
  }) satisfies (resolve: Resolve) => void,
};
export const a = new Promise(overloaded);
export const b = new Promise(bound);
export const c = new Promise(cast);
export const d = new Promise(holder.exec);
export const e = new Promise(holder.field);
export const f = new Promise(((resolve: Resolve) => {
  resolve(novels.count());
}) satisfies (resolve: Resolve) => void);
`,
    [7, 10, 13, 17, 20, 29],
  ],
  [
    "resolve called with an unrun query in an angle-bracket cast, a shorthand member or a member behind a declared type is reported",
    `import { novels } from "./novels.ts";

type Resolve = (value: unknown) => void;
interface Exec {
  exec(resolve: Resolve): void;
}
const angle = <(resolve: Resolve) => void>((resolve: Resolve) => {
  resolve(novels.count());
});
const exec = (resolve: Resolve) => {
  resolve(novels.count());
};
const shorthand = { exec };
const annotated: Exec = {
  exec(resolve) {
    resolve(novels.count());
  },
};
class Executor implements Exec {
  exec(resolve: Resolve) {
    resolve(novels.count());
  }
}
const instance: Exec = new Executor();
export const a = new Promise(angle);
export const b = new Promise(shorthand.exec);
export const c = new Promise(annotated.exec);
export const d = new Promise(instance.exec);
`,
    [8, 11, 16, 21],
  ],
  [
    "resolve called with an unrun query in an executor named by a literal-keyed element access is reported",
    `import { novels } from "./novels.ts";

type Resolve = (value: unknown) => void;
interface Exec {
  exec(resolve: Resolve): void;
}
const holder = {
  exec(resolve: Resolve) {
    resolve(novels.count());
  },
};
const annotated: Exec = {
  exec(resolve) {
    resolve(novels.count());
  },
};
export const a = new Promise(holder["exec"]);
export const b = new Promise(annotated[\`exec\`]);
`,
    [9, 14],
  ],
  [
    "an interface-typed handle or a class instance holding a table, and a function never handed to new Promise, are not reported",
    `import type { Table } from "@antelopejs/interface-database";
import { novels } from "./novels.ts";

interface Database {
  novels: Table<{ title: string }>;
}
interface Shelf extends Table<{ title: string }> {
  shelf: number;
}
declare const shelf: Shelf;
declare const tagged: Table<{ title: string }> & { tag: string };
class Repository {
  novels = novels;
  pending = novels.count();
}
interface Repository {
  later: ReturnType<typeof novels.count>;
}
function open(): Database {
  return { novels };
}
export const database = async () => open();
export const repository = async () => new Repository();
export const literal = async () => ({ novels, shelf, tagged });
function report(send: (value: unknown) => void) {
  send(novels.count());
}
export const reported = report;
`,
    [],
  ],
  [
    "run queries in each wrapper, reject or another callee in an executor and a sync function's wrapped query are not reported",
    `import { novels } from "./novels.ts";

export const count = async () => Promise.resolve(novels.count().run());
export const counts = async () => [novels.count().run()];
export const totals = async () => ({ total: await novels.count().run() });
export const wrapped = () => ({ total: novels.count() });
function countNovels() {
  return novels.count().run();
}
export const counted = Promise.resolve().then(countNovels);
function keep(query: unknown) {
  return query;
}
export const kept = new Promise((resolve, reject) => {
  keep(novels.count());
  reject(novels.count());
  resolve(novels.count().run());
});
`,
    [],
  ],
  [
    "a run query, a query a sync function returns, and another object with run() are not reported",
    `import { novels } from "./novels.ts";

export const counted = Promise.resolve().then(() => novels.count().run());
class Job {
  run(): Promise<void> {
    return Promise.resolve();
  }
}
export const job = async () => new Job();
`,
    [],
  ],
];

describe("in a package that depends on interface-database", () => {
  let lines: number[][] = [];
  before(() => {
    lines = reported(CASES.map(([, source]) => source));
  });
  for (const [index, [title, , expected]] of CASES.entries())
    test(title, () => {
      assert.deepEqual(lines[index], expected);
    });
});

test("an unrun query is reported where interface-database is only a transitive dependency in pnpm's store", () => {
  assert.deepEqual(
    reported(
      [
        `import { novels } from "./novels.ts";

export const count = async () => novels.count();
`,
      ],
      transitive,
    ),
    [[3]],
  );
});
