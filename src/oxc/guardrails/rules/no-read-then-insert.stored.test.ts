import { RuleTester } from "oxlint/plugins-dev";

import { typedCwd } from "../../helpers/typed-cwd.ts";
import { noReadThenInsertRule } from "./no-read-then-insert.ts";

const keyed = (key: string) => ({
  message: `Insert keyed on _id: ${key} races any concurrent writer of the same key: catch the duplicate and read the row back, or upsert with { conflict: "update" }.`,
});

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
}
export interface Assigned {
  tenantId?: string;
}
export interface Indexed {
  tenantId?: string;
}
export interface Computed {
  tenantId?: string;
}
export interface FreshOnly {
  tenantId?: string;
}
export interface RequestOnly {
  tenantId?: string;
}`,
    "provisioning-state.ts": `import { randomUUID } from "node:crypto";
import type { Appended, Assigned, Computed, Defaulted, Delivery, FreshOnly, Indexed, Literal, Mixed, RequestOnly, Tested, WorkspaceInput } from "./provisioning-types";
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
export const delivery: Delivery = { tenantId: "from-the-request" };
export function beginAssigned(assigned: Assigned, requestId: string): void {
  assigned.tenantId = randomUUID();
  Object.assign(assigned, { tenantId: requestId });
}
export function beginIndexed(indexed: Indexed, requestId: string): void {
  indexed.tenantId = randomUUID();
  indexed["tenantId"] = requestId;
}
export function beginComputed(requestId: string): Computed {
  const computed: Computed = { tenantId: randomUUID() };
  return requestId ? { ["tenantId"]: requestId } : computed;
}
export function beginFreshOnly(fresh: FreshOnly, other: RequestOnly, requestId: string): void {
  fresh.tenantId = randomUUID();
  other.tenantId = requestId;
}`,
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
        name: "fails on a rule that reads only assignments and typed literals: Object.assign stores a request's id",
        code: `import type { Assigned } from "./provisioning-types";
export async function create(model, assigned: Assigned) {
  await model.insert({ _id: assigned.tenantId });
}`,
        errors: [keyed("assigned.tenantId")],
      },
      {
        name: "fails on a rule that reads only dotted assignments: an element access stores a request's id",
        code: `import type { Indexed } from "./provisioning-types";
export async function create(model, indexed: Indexed) {
  await model.insert({ _id: indexed.tenantId });
}`,
        errors: [keyed("indexed.tenantId")],
      },
      {
        name: "fails on a rule that reads only plain literal keys: a computed string key stores a request's id",
        code: `import type { Computed } from "./provisioning-types";
export async function create(model, computed: Computed) {
  await model.insert({ _id: computed.tenantId });
}`,
        errors: [keyed("computed.tenantId")],
      },
      {
        name: "fails on a rule that caches a verdict under one declaration of a union: the second key also reads a field that stores a request's id",
        code: `import type { FreshOnly, RequestOnly } from "./provisioning-types";
export async function create(model, fresh: FreshOnly, either: FreshOnly | RequestOnly) {
  await model.insert({ _id: fresh.tenantId });
  await model.insert({ _id: either.tenantId });
}`,
        errors: [keyed("either.tenantId")],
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
