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
  "antelopejs/no-read-then-insert callers of a keyed insert",
  noReadThenInsertRule,
  {
    valid: [
      {
        name: "dms-saas@b1e6682:packages/dms-saas/src/operator-actions/journal.ts, fails on a rule that looks for a catch only in the insert's own function",
        code: `async function insertIntent(model, request) {
  await model.insert({ _id: request.operationId, status: "pending" });
  const inserted = await model.get(request.operationId);
  if (!inserted) throw new Error("not persisted");
  return inserted;
}
export async function ensureIntent(model, request) {
  try {
    return await insertIntent(model, request);
  } catch (error) {
    const existing = await model.get(request.operationId);
    if (!existing) throw error;
    return existing;
  }
}`,
      },
      {
        name: "dms@9b73018:packages/dms/src/db/models/setupToken.model.ts, fails on a rule that skips this.method calls, a read back through a method, or a conflict a caller passes",
        code: `const SETUP_TOKEN_ID = "owner";
export class SetupTokenModel extends BasicDataModel(SetupToken, name) {
  private async current() {
    const row = await this.table.get(SETUP_TOKEN_ID).run();
    return row ? SetupTokenModel.fromDatabase(row) : undefined;
  }
  private async write(token: string, conflict: "replace" | undefined) {
    await this.table
      .insert({ _id: SETUP_TOKEN_ID, token }, conflict ? { conflict } : undefined)
      .run();
  }
  async ensure(configured?: string) {
    if (configured) {
      await this.write(configured, "replace");
      return configured;
    }
    const generated = randomBytes(32).toString("base64url");
    try {
      await this.write(generated, undefined);
      return generated;
    } catch (error) {
      const winner = await this.current();
      if (winner) return winner.token;
      throw error;
    }
  }
}`,
      },
      {
        name: "fails on a rule that ignores a conflict the caller passes: a read decides a helper told to update",
        code: `async function write(model, row, conflict) {
  await model.insert(row, conflict ? { conflict } : undefined);
}
export async function seed(model, row) {
  if (await model.get(row._id)) return;
  await write(model, row, "update");
}`,
      },
      {
        name: "fails on a rule that ignores the arguments of a caller in the file: every caller passes a fresh randomUUID",
        code: `import { randomUUID } from "node:crypto";
async function create(model, input) {
  await model.insert({ _id: input.jobId, userId: input.userId });
}
export async function run(model, user) {
  const jobId = randomUUID();
  await create(model, { jobId, userId: user.id });
  await create(model, { jobId: crypto.randomUUID(), userId: user.id });
}`,
      },
    ],
    invalid: [
      {
        name: "fails on a rule that trusts any caller: one caller catches and reads back, another does not",
        code: `async function add(model, tenantId) {
  await model.insert({ _id: tenantId });
}
export async function ensure(model, tenantId) {
  try {
    await add(model, tenantId);
  } catch (error) {
    if (!(await model.get(tenantId))) throw error;
  }
}
export async function force(model, tenantId) {
  await add(model, tenantId);
}`,
        errors: [keyed("tenantId")],
      },
      {
        name: "fails on a rule that trusts any private method: a class field calls it unguarded",
        code: `const TOKEN_ID = "owner";
export class TokenModel {
  private async write(token) {
    await this.table.insert({ _id: TOKEN_ID, token }).run();
  }
  ensure = async (token) => {
    await this.write(token);
  };
}`,
        errors: [keyed("TOKEN_ID")],
      },
      {
        name: "fails on a rule that counts only calls: the private method is also handed on",
        code: `const TOKEN_ID = "owner";
export class TokenModel {
  async #write(token) {
    await this.table.insert({ _id: TOKEN_ID, token }).run();
  }
  async ensure(tokens) {
    await Promise.all(tokens.map(this.#write.bind(this)));
  }
}`,
        errors: [keyed("TOKEN_ID")],
      },
      {
        name: "fails on a rule that visits a function once whatever the _id: the second call passes a request's id",
        code: `import { randomUUID } from "node:crypto";
async function add(model, id) {
  await model.insert({ _id: id });
}
async function run(model, input) {
  await add(model, input.jobId);
  await add(model, input.tenantId);
}
const request = await load();
await run(model, { jobId: randomUUID(), tenantId: request.tenantId });`,
        errors: [keyed("id")],
      },
      {
        name: "fails on a rule that skips this.method calls: a read decides a method that inserts",
        code: `export class SettingsModel {
  async ensure(row) {
    if (await this.table.get(row._id)) return;
    await this.write(row);
  }
  private async write(row) {
    await this.table.insert(row);
  }
}`,
        errors: [{ messageId: "readThenCalledInsert" }],
      },
      {
        name: "fails on a rule that trusts any argument: one caller passes a request's id",
        code: `import { randomUUID } from "node:crypto";
async function create(model, input) {
  await model.insert({ _id: input.jobId });
}
export async function run(model, request) {
  await create(model, { jobId: randomUUID() });
  await create(model, { jobId: request.id });
}`,
        errors: [keyed("input.jobId")],
      },
    ],
  },
);

const workspace = new RuleTester({
  cwd: typedCwd({
    "pnpm-workspace.yaml": "packages: []\n",
    "jobs.ts": `import { randomUUID } from "node:crypto";
export async function startJob(model, user) {
  const jobId = crypto.randomUUID();
  await model.createNewJob({ jobId, userId: user.id });
  await model.createSharedJob({ jobId: randomUUID() });
  await model.createSharedJob({ jobId: user.lastJobId });
  await model.createHandedJob({ jobId: randomUUID() });
}
export const handlers = [user].map(createHandedJob);`,
    "jobs.test.ts": `await model.createNewJob({ jobId: "fixed" });\n`,
    "rows.ts": `export async function createRow(t, row) {
  await t.insert(row);
}
export async function createRowOnce(t, row) {
  try {
    await t.insert(row);
  } catch (error) {
    if (!(await t.get(row._id))) throw error;
  }
}
export const audit = async (row) => {
  await auditModel.insert(row);
};
export async function createModelRow(model, row) {
  await model.table.insert(row);
}
export async function lockedRow(t, row) {
  try {
    await t.insert(row);
  } finally {
    release();
  }
}
export async function rowsOnce(t, rows) {
  try {
    await Promise.all(rows.map((row) => t.insert(row)));
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}`,
  }),
  languageOptions: { parserOptions: { lang: "ts" } },
});

workspace.run(
  "antelopejs/no-read-then-insert across files",
  noReadThenInsertRule,
  {
    valid: [
      {
        name: "dms@9b73018:packages/interface-dms/src/db/internal/exportJobs.model.ts, fails on a rule that ignores callers in other files or counts a test caller",
        code: `export class ExportJobModel extends BasicDataModel(ExportJob, name) {
  async createNewJob(input) {
    await this.insert({ _id: input.jobId, userId: input.userId });
  }
}`,
      },
      {
        name: "fails on a rule that ignores the imported helper's catch",
        code: `import { createRowOnce } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await createRowOnce(t, row);
}`,
      },
      {
        name: "fails on a rule that ignores the call site's catch: the caller reads the imported helper's row back",
        code: `import { createRow } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  try {
    await createRow(t, row);
  } catch (error) {
    if (!(await t.get(row._id))) throw error;
  }
}`,
      },
      {
        name: "fails on a rule that stops at the callback: the helper's catch around Promise.all tolerates a duplicate",
        code: `import { rowsOnce } from "./rows";
export async function seed(t, rows) {
  if (await t.get(rows[0]._id)) return;
  await rowsOnce(t, rows);
}`,
      },
      {
        name: "fails on a rule that reports any imported insert: the helper writes another table",
        code: `import { audit } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await audit(row);
}`,
      },
    ],
    invalid: [
      {
        name: "fails on a rule that trusts a caller's catch on an exported insert other files can call",
        code: `export async function add(model, tenantId) {
  await model.insert({ _id: tenantId });
}
export async function ensure(model, tenantId) {
  try {
    await add(model, tenantId);
  } catch (error) {
    if (!(await model.get(tenantId))) throw error;
  }
}`,
        errors: [keyed("tenantId")],
      },
      {
        name: "fails on a rule that counts only calls: another file hands the method on uncalled",
        code: `export class ExportJobModel extends BasicDataModel(ExportJob, name) {
  async createHandedJob(input) {
    await this.insert({ _id: input.jobId });
  }
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that maps only a bare parameter: the helper inserts into its model's raw table",
        code: `import { createModelRow } from "./rows";
export async function seed(tenants, row) {
  if (await tenants.get(row._id)) return;
  await createModelRow(tenants, row);
}`,
        errors: [{ messageId: "readThenCalledInsert" }],
      },
      {
        name: "fails on a rule that takes any try in a helper: a finally recovers nothing",
        code: `import { lockedRow } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await lockedRow(t, row);
}`,
        errors: [{ messageId: "readThenCalledInsert" }],
      },
      {
        name: "fails on a rule that reads only callers that pass a fresh id: another file passes a stored one",
        code: `export class ExportJobModel extends BasicDataModel(ExportJob, name) {
  async createSharedJob(input) {
    await this.insert({ _id: input.jobId });
  }
}`,
        errors: [keyed("input.jobId")],
      },
      {
        name: "fails on a rule that follows only the calls of its own file: the insert of a row that is no literal sits in an imported helper",
        code: `import { createRow } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await createRow(t, row);
}`,
        errors: [{ messageId: "readThenCalledInsert" }],
      },
    ],
  },
);

const stored = new RuleTester({
  cwd: typedCwd({
    "pnpm-workspace.yaml": "packages: []\n",
    "provisioning-types.ts": `export interface Handles {
  userId?: string;
  tenantId?: string;
}
export interface WorkspaceInput {
  handles: Handles;
  workspaceName: string;
}
export interface Mixed {
  tenantId?: string;
}
export interface Literal {
  tenantId?: string;
}
export interface Defaulted {
  tenantId?: string;
}
export interface Appended {
  tenantId?: string;
}
export interface Silent {
  tenantId?: string;
}
export interface Tested {
  tenantId?: string;
}
export interface Delivery {
  tenantId: string;
}`,
    "provisioning-state.ts": `import { randomUUID } from "node:crypto";
import type { Appended, Defaulted, Delivery, Literal, Mixed, Tested, WorkspaceInput } from "./provisioning-types";
export function beginAttempt(input: WorkspaceInput): void {
  const tenantId = randomUUID();
  input.handles.tenantId = tenantId;
}
export function beginMixed(mixed: Mixed, requestId: string): void {
  mixed.tenantId = crypto.randomUUID();
  mixed.tenantId = requestId;
}
export function beginLiteral(literal: Literal, requestId: string): Literal {
  literal.tenantId = randomUUID();
  const replaced: Literal = { tenantId: requestId };
  return replaced;
}
export function beginDefaulted(defaulted: Defaulted): void {
  defaulted.tenantId ??= randomUUID();
}
export function beginAppended(appended: Appended): void {
  appended.tenantId = randomUUID();
  appended.tenantId += randomUUID();
}
export function beginTested(tested: Tested): void {
  tested.tenantId = randomUUID();
}
export const delivery: Delivery = { tenantId: "from-the-request" };`,
    "provisioning-state.test.ts": `import type { Tested } from "./provisioning-types";
export function seedTested(tested: Tested): void {
  tested.tenantId = "fixed";
}`,
  }),
  languageOptions: { parserOptions: { lang: "ts" } },
});

stored.run(
  "antelopejs/no-read-then-insert a key read from stored state",
  noReadThenInsertRule,
  {
    valid: [
      {
        name: "dms-saas@ea30427:packages/dms-saas/src/workspaces/provisioning.ts, fails on a rule that keys on every name read from a member: the only write of handles.tenantId stores a randomUUID",
        code: `import type { WorkspaceInput } from "./provisioning-types";
export async function createOwnedTenant(model, input: WorkspaceInput) {
  const { handles } = input;
  const tenantId = handles.tenantId;
  if (!tenantId) throw new Error("Provisioning intent must precede tenant creation");
  return runTenantLifecycleOperation(tenantId, async () => {
    await model.insert([{ _id: tenantId, name: input.workspaceName }]);
    return tenantId;
  });
}`,
      },
      {
        name: "fails on a rule that keys on every member read: a member whose only write stores a randomUUID cannot collide",
        code: `import type { Handles } from "./provisioning-types";
export async function create(model, handles: Handles) {
  await model.insert({ _id: handles.tenantId });
}`,
      },
      {
        name: "fails on a rule that matches the property by name: a Delivery of another type stores a request's tenantId",
        code: `import type { WorkspaceInput } from "./provisioning-types";
export async function create(model, input: WorkspaceInput) {
  await model.insert([{ _id: input.handles.tenantId }]);
}`,
      },
      {
        name: "fails on a rule that reads only plain assignments: a ??= default stores a randomUUID too",
        code: `import type { Defaulted } from "./provisioning-types";
export async function create(model, defaulted: Defaulted) {
  await model.insert({ _id: defaulted.tenantId });
}`,
      },
      {
        name: "fails on a rule that counts a test's write: the only write outside the tests stores a randomUUID",
        code: `import type { Tested } from "./provisioning-types";
export async function create(model, tested: Tested) {
  await model.insert({ _id: tested.tenantId });
}`,
      },
    ],
    invalid: [
      {
        name: "fails on a rule that trusts one fresh write: another assignment stores a request's id",
        code: `import type { Mixed } from "./provisioning-types";
export async function create(model, mixed: Mixed) {
  await model.insert({ _id: mixed.tenantId });
}`,
        errors: [keyed("mixed.tenantId")],
      },
      {
        name: "fails on a rule that takes every assignment operator for a store of its right side: += appends to what the property holds",
        code: `import type { Appended } from "./provisioning-types";
export async function create(model, appended: Appended) {
  await model.insert({ _id: appended.tenantId });
}`,
        errors: [keyed("appended.tenantId")],
      },
      {
        name: "fails on a rule that reads only assignments: an object literal of the same type stores a request's id",
        code: `import type { Literal } from "./provisioning-types";
export async function create(model, literal: Literal) {
  await model.insert({ _id: literal.tenantId });
}`,
        errors: [keyed("literal.tenantId")],
      },
      {
        name: "fails on a rule that passes a member nobody writes: no randomUUID ever reaches it",
        code: `import type { Silent } from "./provisioning-types";
export async function create(model, silent: Silent) {
  await model.insert({ _id: silent.tenantId });
}`,
        errors: [keyed("silent.tenantId")],
      },
      {
        name: "fails on a rule that passes a member of an untyped object: the checker resolves no property to trace",
        code: `export async function create(model, request) {
  const tenantId = request.tenantId;
  await model.insert({ _id: tenantId });
}`,
        errors: [keyed("tenantId")],
      },
      {
        name: "fails on a rule that passes a name bound to a member read after a write: the name is reassigned",
        code: `import type { Handles } from "./provisioning-types";
export async function create(model, handles: Handles, requestId: string) {
  let tenantId = handles.tenantId;
  tenantId = requestId;
  await model.insert({ _id: tenantId });
}`,
        errors: [keyed("tenantId")],
      },
    ],
  },
);
