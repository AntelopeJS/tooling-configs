# `antelopejs/no-read-then-insert`

Two replicas that start on an empty table both read nothing and both insert, so one writes a duplicate row or fails on the key.

## What it flags

- A call to `insert`, `insertOne` or `insertMany` on a table that an earlier `get`, `getAll`, `count`, `find`, `findOne`, `getBy…` or `findBy…` call read in the same function.
- An insert, on any table, in a function of the same file or a method of the same class (`this.write(row)`) that runs only when an awaited read found nothing: the call sits in the branch an `if`, `?:`, `&&`, `||` or `??` takes on the empty result. The read is awaited directly, through `.run()` or through `.then`, so `Map.get` and `headers.get` do not count.
- The same call to a function another file exports, such as `createRow(t, row)` imported from `./rows`, whether `./rows` exports it inline, in a list such as `export { createRow as makeRow }`, or re-exports it from another module, such as `export { createRow } from "./create-row.js"`, when that function inserts into the table the read touched and no `try` or `.catch` that tolerates the lost race, as below, holds its insert.
- An insert of an object literal whose `_id` is a name or a member, such as `_id: tenantId` or `_id: request.tenantId`, wherever the read that decides it sits. Another writer of the same key can win the race.

These pass:

- An upsert: `insert(row, { conflict: "update" })`.
- An `_id` bound once to `randomUUID()` and never reassigned.
- An `_id` that is a member, or a name bound once to one, such as `_id: handles.tenantId`, when the type checker resolves it to a field of an interface, type literal or class of the workspace and every write of that field in the files the tsconfig lists, tests left out, stores a fresh `randomUUID()`: an assignment by name or string element (`=`, `??=`, `||=`, `&&=`), a class field initializer, or a property of an object literal typed by the field's type or copied onto it by `Object.assign`. Any other write, such as `+=` or a request's id, a field nobody writes, and a file no tsconfig lists keep the report. A value that reaches the field through another type, `any` or a file the tsconfig does not list is not seen.
- A keyed insert that every caller guards: each call in the file to its function, an unexported function or a private method that neither the class name, an instance typed as the class, nor `other.#name` calls inside the class, sits in a `try` whose `catch` tolerates the lost race, or passes a `conflict` of `"update"` or `"replace"` that its options take, as `insert(row, conflict ? { conflict } : undefined)` does. The `catch` may read the row back through a function of the file, such as `await this.current()`, from the table the call hands the insert: `add(auditModel, id)` needs a read of `auditModel`.
- A keyed insert whose `_id` comes from a parameter, such as `input.jobId`, when every caller passes a fresh `randomUUID()` there, or a name whose nearest binding is a `const` holding one: the calls in the file, and for an exported function or a public method every call of the same name, or of a name an import or export renames it to, in the pnpm workspace or git checkout, test files left out. A default export never passes this way, because an importer can call it by any name.
- An insert inside a `try` that awaits it and whose `catch` tolerates the lost race: it rethrows nothing, rethrows only when a condition does not recognise a duplicate-key error, or reads the row back and rethrows only when the row is still missing. A `.catch(...)` handler that does the same also passes.
- An insert handed to a helper that also receives the table, such as `insertRowOnce(model, id, () => model.insert(row))`.
- A read and an insert on different tables, an insert before the read, and route handlers that one function registers side by side.
- A read and an insert that one call never runs both: a read inside a `return` the insert is outside of (`if (id !== null) return t.get(id); return t.insert(row);`), unless a `try` around that `return` holds the insert in its `catch` or `finally`, and a read and an insert in opposite arms of an `if` or `?:`, or in `switch` cases where the read's case exits first, unless a loop of the function holds them.

## Fix

Key the row by a stable id, so every replica writes the same key. Then pick one shape:

- Upsert: `insert(row, { conflict: "update" })`.
- Wrap the insert in `try`/`catch`, read the row back in the `catch`, and rethrow only when it is still missing.
- Wrap the insert in `try`/`catch` and rethrow only when the error is not a duplicate-key error.

## Example

```ts fragment [src/settings-table.ts]
export interface Settings {
  _id: string;
  locale: string;
}

export interface SettingsTable {
  get(id: string): Promise<Settings | undefined>;
  insert(rows: Settings[]): Promise<void>;
}
```

```ts flagged fragment [src/settings.ts]
import type { SettingsTable } from "./settings-table.ts";

export async function ensureSettings(table: SettingsTable): Promise<void> {
  if (await table.get("settings")) return;
  await table.insert([{ _id: "settings", locale: "en" }]);
}
```

```ts fixed fragment [src/settings.ts]
import type { SettingsTable } from "./settings-table.ts";

export async function ensureSettings(table: SettingsTable): Promise<void> {
  if (await table.get("settings")) return;
  try {
    await table.insert([{ _id: "settings", locale: "en" }]);
  } catch (error) {
    if (!(await table.get("settings"))) throw error;
  }
}
```
