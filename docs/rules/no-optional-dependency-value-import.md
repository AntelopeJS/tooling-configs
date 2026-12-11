# `antelopejs/no-optional-dependency-value-import`

A package listed under `optionalDependencies` may be absent after an install, so a value import of it throws while the importing module loads and takes every importer down with it.

## What it flags

In a file, a static `import`, `export … from`, `import x = require()`, or a `require()` or `import()` outside any function and `try` block, of a package the nearest `package.json` lists under `optionalDependencies` (including its subpaths).

These pass:

- Test files and helpers: `*.test.*`, `*.spec.*` and anything under `test`, `tests` or `__tests__` directories. A test runs only where the development install has the optional package.
- `import type` and imports whose specifiers are all type-only.
- A dynamic `import()` or `require()` inside a function, or inside a `try` block.

## Fix

Keep types with `import type`, and load the package inside a function that handles its absence:

```ts fragment
async function loadSharp() {
  try {
    return (await import("sharp")).default;
  } catch {
    return undefined;
  }
}
```

## Example

```json [package.json]
{
  "name": "@acme/images",
  "optionalDependencies": { "sharp": "^0.33.0" }
}
```

```ts flagged fragment [src/resize.ts]
import sharp from "sharp";

export function resize(input: Buffer) {
  return sharp(input).resize(64).toBuffer();
}
```

```ts fixed fragment [src/resize.ts]
export async function resize(input: Buffer) {
  const { default: sharp } = await import("sharp");
  return sharp(input).resize(64).toBuffer();
}
```
