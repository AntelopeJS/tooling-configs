# `antelopejs/no-dist-import`

The files under a module's `dist` are its build output. A release that moves one of them breaks every file that imports it, though the module's public API did not change.

## What it flags

An import of `@antelopejs/<module>/dist/…`, or of the same files by path (`../node_modules/@antelopejs/<module>/dist/…`): `import`, `import type`, `export … from`, `import()`, `require()`, `import x = require()` and `import("…").Type`.

These pass:

- Any import in a test file, because the preset turns the rule off there: a file under `test`, `tests` or `__tests__`, or named `*.test.*` or `*.spec.*`. Some modules publish no entry for what their consumers' tests read.
- A subpath the module publishes, such as `@antelopejs/interface-dms/ai`.
- The `dist` of the package itself by relative path, such as `../dist/index.js`.
- `require.resolve("@antelopejs/<module>/dist/cli.js")`, which returns a path and loads nothing.
- Packages of other scopes.

## Fix

- Import what the module publishes in its `exports`, or the interface package that declares the contract.
- When the module publishes no such thing, add the export to that module first, then import it.

## Example

```ts flagged fragment [src/tokens.ts]
import { JWTHandler } from "@antelopejs/auth-jwt/dist/jwt";

export const handler = new JWTHandler();
```

```ts fixed fragment [src/tokens.ts]
import { SignRaw } from "@antelopejs/interface-auth";

export const sign = (userId: string) => SignRaw({ userId });
```
