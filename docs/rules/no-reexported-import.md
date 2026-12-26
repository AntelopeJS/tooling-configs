# `antelopejs/no-reexported-import`

A name imported only to be exported again, or to be given a second name, can then be imported from two places. Readers follow one more file to reach the declaration, and a rename has to touch both.

## What it flags

- An import whose every use in the file exports or aliases it: `export { a }`, `export default a`, a module-level `const b = a` or `type B = a`, exported or not.
- A re-export of an `@antelopejs/interface-*` package: `export … from`, `export * from`, or an import of it listed in an `export { … }`, even when the file also uses the import.

These pass:

- A barrel: any `index.ts`, `index.js` or other `index` script file.
- An import the file also uses in another way, unless it comes from an interface package and an `export { … }` lists it.
- An alias that changes the type or the value: `const names: readonly string[] = NAMES`, `type Orders = Rows<"order">`, `const { first } = settings`, `let current = initial`.
- An alias inside a function or a `namespace`.
- `export { a } from "./a"` for a module that is not an interface package.

In a `.vue` file the rule reads the script, not the template.

## Fix

- Import the name from the module that declares it, in each file that uses it, and delete the line. When the file wants another name, rename it in the import: `import { MICRO_UNITS_PER_CURRENCY_UNIT as EUR } from "./pricing"`.
- When several files need one entry point to a directory, name it `index.ts`.

## Example

```ts flagged fragment [src/pages/module.ts]
import { MODULE_ID } from "./definitions";

export { MODULE_ID };

export type { AclEntry } from "@antelopejs/interface-dms-media";
```

```ts fixed fragment [src/pages/page.ts]
import type { AclEntry } from "@antelopejs/interface-dms-media";
import { MODULE_ID } from "./definitions";

export function pageKey(entry: AclEntry): string {
  return `${MODULE_ID}:${entry.subject}`;
}
```
