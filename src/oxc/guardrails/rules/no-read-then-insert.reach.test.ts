import { RuleTester } from "oxlint/plugins-dev";

import { typedCwd } from "../../helpers/typed-cwd.ts";
import { noReadThenInsertRule } from "./no-read-then-insert.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});

const keyed = (key: string) => ({
  message: `Insert keyed on _id: ${key} races any concurrent writer of the same key: catch the duplicate and read the row back, or upsert with { conflict: "update" }.`,
});

tester.run(
  "antelopejs/no-read-then-insert reach of a keyed insert",
  noReadThenInsertRule,
  {
    valid: [
      {
        name: "fails on a rule that compares receiver text across functions: the catch reads back the table the helper is handed",
        code: `async function addAudit(model, id) {
  await model.insert({ _id: id });
}
export async function ensure(model, auditModel, id) {
  try {
    await addAudit(auditModel, id);
  } catch (error) {
    if (!(await auditModel.get(id))) throw error;
  }
}`,
      },
      {
        name: "fails on a rule that takes any member of a method's name as another instance's call: the private insert wrapper writes through this.table.insert",
        code: `export class M {
  private async insert(id: string) {
    await this.table.insert({ _id: id }).run();
  }
  async ensure(id: string) {
    try {
      await this.insert(id);
    } catch (error) {
      if (!(await this.table.get(id))) throw error;
    }
  }
  log(message: string) {
    process.stdout.write(message);
  }
}`,
      },
      {
        name: "fails on a rule that settles only a call awaited in place: a callback returns it, a const holds it, a condition or an assertion wraps it",
        code: `async function add(model, id) {
  await model.insert({ _id: id });
}
export async function ensure(model, id, ids, skip) {
  try {
    await retry(async () => {
      return add(model, id);
    });
    const pending = add(model, id);
    await pending;
    const tasks = ids.map((each) => add(model, each));
    await Promise.all(tasks);
    await (skip ? undefined : add(model, id));
    await (add(model, id) satisfies Promise<void>);
  } catch (error) {
    if (!(await model.get(id))) throw error;
  }
}`,
      },
    ],
    invalid: [
      {
        name: "fails on a rule that follows a self-call whose table is derived from its parameter without end: the helper recurses on model.child",
        code: `async function add(model, id) {
  await model.insert({ _id: id });
  if (id) await add(model.child, id);
}
export async function entry(model, id) {
  await add(model, id);
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that drops a derived-receiver recursion reached from a guarded caller: the catch reads back the root table only",
        code: `async function add(model, id) {
  await model.insert({ _id: id });
  if (id) await add(model.child, id);
}
export async function entry(model, id) {
  try {
    await add(model, id);
  } catch (error) {
    if (!(await model.get(id))) throw error;
  }
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that maps only plain parameters: the helper's table parameter has a default",
        code: `async function addAudit(model = defaultModel, id) {
  await model.insert({ _id: id });
}
export async function ensure(model, auditModel, id) {
  try {
    await addAudit(auditModel, id);
  } catch (error) {
    if (!(await model.get(id))) throw error;
  }
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that skips computed members: another instance calls the private method by a string key",
        code: `export class M {
  private async save(id: string) {
    await this.table.insert({ _id: id }).run();
  }
  async ensure(id: string) {
    try {
      await this.save(id);
    } catch (error) {
      if (!(await this.table.get(id))) throw error;
    }
  }
  async copy(other: M, id: string) {
    await other["save"](id);
  }
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that compares receiver text across functions: the catch reads another table than the helper inserts into",
        code: `async function addAudit(model, id) {
  await model.insert({ _id: id });
}
export async function ensure(model, auditModel, id) {
  try {
    await addAudit(auditModel, id);
  } catch (error) {
    if (!(await model.get(id))) throw error;
  }
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that takes any call in a try as caught: the call is not awaited",
        code: `async function add(model, tenantId) {
  await model.insert({ _id: tenantId });
}
export async function ensure(model, tenantId) {
  try {
    add(model, tenantId);
  } catch (error) {
    if (!(await model.get(tenantId))) throw error;
  }
}`,
        errors: [keyed("tenantId")],
      },
      {
        name: "fails on a rule that takes any insert in a try as caught: the insert is not awaited",
        code: `export async function ensure(model, tenantId) {
  try {
    model.insert({ _id: tenantId });
  } catch (error) {
    if (!(await model.get(tenantId))) throw error;
  }
}`,
        errors: [keyed("tenantId")],
      },
      {
        name: "fails on a rule that counts only this.method calls of a private method: another instance calls it",
        code: `export class M {
  private async write(id: string) {
    await this.table.insert({ _id: id }).run();
  }
  async ensure(id: string) {
    try {
      await this.write(id);
    } catch (error) {
      if (!(await this.table.get(id))) throw error;
    }
  }
  async copy(other: M, id: string) {
    await other.write(id);
  }
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that counts only this.method calls of a #private method: another instance calls it",
        code: `export class M {
  async #write(id) {
    await this.table.insert({ _id: id }).run();
  }
  async ensure(id) {
    try {
      await this.#write(id);
    } catch (error) {
      if (!(await this.table.get(id))) throw error;
    }
  }
  async copy(other, id) {
    await other.#write(id);
  }
}`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that counts only this.method calls of a private static method: the class calls it by name",
        code: `export class M {
  private static async write(id: string) {
    await M.table.insert({ _id: id }).run();
  }
  static async ensure(id: string) {
    try {
      await this.write(id);
    } catch (error) {
      if (!(await M.table.get(id))) throw error;
    }
  }
  static async force(id: string) {
    await M.write(id);
  }
}`,
        errors: [keyed("id")],
      },
    ],
  },
);

const workspace = new RuleTester({
  cwd: typedCwd({
    "pnpm-workspace.yaml": "packages: []\n",
    "fresh.ts": `import { randomUUID } from "node:crypto";
import createDefaultJob, { createAliasedJob, createShadowedJob, createLoopedJob } from "./file";
const jobId = randomUUID();
export async function fresh(model) {
  await createDefaultJob(model, { jobId: randomUUID() });
  await createAliasedJob(model, { jobId: randomUUID() });
  await createShadowedJob(model, { jobId });
}
export async function shadowed(model, jobId: string) {
  await createShadowedJob(model, { jobId });
}
export async function looped(model, ids: string[]) {
  const jobId = randomUUID();
  await createLoopedJob(model, { jobId });
  for (const jobId of ids) await createLoopedJob(model, { jobId });
}`,
    "stored.ts": `import make from "./file";
import { createAliasedJob as alias } from "./file";
export async function stored(model, request) {
  await make(model, { jobId: request.id });
  await alias(model, { jobId: request.id });
}`,
    "odd.ts": `export { createOddJob as "odd(job" } from "./file";\n`,
    "rows.ts": `export async function wrapRow(t, row) {
  try {
    await t.insert(row);
  } catch (error) {
    throw new Error("conflict inserting " + row._id);
  }
}
export async function readRow(t, row) {
  try {
    await t.insert(row);
  } catch (error) {
    const found = await t.get(row._id);
    throw new Error("failed " + found);
  }
}`,
  }),
  languageOptions: { parserOptions: { lang: "ts" } },
});

workspace.run(
  "antelopejs/no-read-then-insert reach across files",
  noReadThenInsertRule,
  {
    valid: [],
    invalid: [
      {
        name: "fails on a rule that matches callers by the export's name: another file default-imports it under another name",
        code: `export default async function createDefaultJob(model, input) {
  await model.insert({ _id: input.jobId });
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that matches callers by the export's name: another file imports it under an alias",
        code: `export async function createAliasedJob(model, input) {
  await model.insert({ _id: input.jobId });
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that sees only const declarations: a parameter shadows a module-level randomUUID",
        code: `export async function createShadowedJob(model, input) {
  await model.insert({ _id: input.jobId });
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that sees only const statements: a loop variable shadows a randomUUID",
        code: `export async function createLoopedJob(model, input) {
  await model.insert({ _id: input.jobId });
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that builds its name pattern unescaped: another file re-exports it under a string name",
        code: `export async function createOddJob(model, input) {
  await model.insert({ _id: input.jobId });
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that takes any helper catch as tolerant: it only rethrows",
        code: `import { wrapRow } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await wrapRow(t, row);
}`,
        errors: [{ messageId: "readThenCalledInsert" }],
      },
      {
        name: "fails on a rule that takes any read in a helper catch as recovery: it reads and always throws",
        code: `import { readRow } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await readRow(t, row);
}`,
        errors: [{ messageId: "readThenCalledInsert" }],
      },
    ],
  },
);
