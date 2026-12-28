# Documentation checks

Keep package documentation in `<package>/docs/` and make its README the entrypoint.
Use relative links for files and headings in the checkout. Keep runtime guides in
runtime documentation and interface reference in the owning interface package.
The website mounts core reference at `/docs/interfaces` and extension reference at
`/docs/modules/<slug>/reference`; those routes are not filesystem paths.

## Run the action

Use Node.js 22.18 or newer. Pin the action to a reviewed **full commit SHA** from
this repository; it does not require an npm release or a reference to unmerged
`main`. Replace `<full-commit-sha>` below with that SHA.

Add these steps after the consumer checkout in `.github/workflows/ci.yml`:

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: "24"
- uses: AntelopeJS/tooling-configs/actions/docs@<full-commit-sha>
  with:
    files: |
      README.md
      docs
```

`files` defaults to `README.md` and `docs`. Each line is a file or directory
relative to the checkout root, **not a glob**. Directories recursively select
`.md` and `.mdc` files, outside `node_modules` folders. Missing paths and selections with no Markdown fail. In a
monorepo, list each package's README and docs directory explicitly, for example
`packages/interface-dms/README.md` and `packages/interface-dms/docs`. Paths with
spaces work. Local links resolve from their containing document, including links
to sibling packages inside the checkout.

The only other input is `typescript-project`, a consumer-owned tsconfig path.
When it is empty and the selected files contain a TypeScript fence or a
`docs-api` page, the checkout's root `tsconfig.json` is used; without one the
check fails and names the input. Install the consumer's locked dependencies
first: TypeScript must resolve from that config's directory, and third-party
packages must already exist. The repository's own packages need no build (see
below). The action does not install the consumer, build project references, or
execute examples.

## Keep versions in the generated compatibility block

`antelopejs-sync` writes each package's `@antelopejs/*` ranges into a block in
its README:

```md
<!-- antelopejs-docs-compat:start -->

| Package                      | Supported        | Tested with |
| ---------------------------- | ---------------- | ----------- |
| `@antelopejs/interface-core` | `>=0.2.4 <1.0.0` | `0.3.0`     |

<!-- antelopejs-docs-compat:end -->
```

The action checks each block against the `package.json` in the same directory.
Every `@antelopejs/*` entry of `peerDependencies`, `dependencies`, and
`optionalDependencies` needs a row (the peer range wins when a package is in
more than one), its Supported cell must agree with the manifest under the
semver comparison below, and a row for anything else fails. A block with no
`package.json` beside it, a missing end marker, or a block without `Package` and
`Supported` columns fails too. Tested with is not checked: it records what the
lockfile resolved. Each failure says to run `antelopejs-sync`.

`antelopejs-sync` replaces legacy `docs-compat` tables, described next, with the
block.

## Generated compatibility block

`antelopejs-sync` (full profile) writes the compatibility table of every package
that is not private and declares an `@antelopejs/*` peer, runtime or optional
dependency: the root package and each workspace package (pnpm-workspace.yaml
`packages`, else package.json `workspaces`). The block lives in the package's
`README.md`:

```md
<!-- antelopejs-docs-compat:start -->

| Package                      | Supported        | Tested with |
| ---------------------------- | ---------------- | ----------- |
| `@antelopejs/interface-core` | `>=0.2.4 <1.0.0` | `0.3.0`     |

<!-- antelopejs-docs-compat:end -->
```

Supported is the declared range, a `catalog:` spec shown as the range its
catalog entry gives, taken from `peerDependencies` before
`dependencies` before `optionalDependencies`. Tested with is the version
`pnpm-lock.yaml` resolves for that package; a workspace link shows the version
in the linked package's `package.json`, and a dependency the lockfile does not
resolve shows `—`. A release that bumps a linked package leaves the README stale
until sync runs again, so its `after:bump` hook runs `pnpm --dir ../.. run sync`.
When `.npmrc` sets `shared-workspace-lockfile=false` (or `pnpm-workspace.yaml`
sets `sharedWorkspaceLockfile: false`), each package keeps its own
`pnpm-lock.yaml` and sync reads that one. Without the lockfile a pnpm repository
fails sync until `pnpm install` writes it; other package managers get `—` in
every Tested with cell.

Sync replaces the block between its markers. A README without them gets the
block in place of its first `<!-- docs-compat: ./package.json#... -->` table
(other such tables are removed), else right under its `## Compatibility`
heading, else in a new `## Compatibility` section at the end. It looks for the
markers, the legacy tables and the heading outside fenced code blocks, so a
fenced example of them stays as written. A README that holds anything but one
start marker followed by one end marker fails sync. Prose outside the
markers stays; delete hand-written compatibility prose yourself. Do not edit the
block: `antelopejs-sync --check` reports it as drift. When a package no longer
depends on any `@antelopejs/*` package, sync removes the block and its markers
and leaves the rest of the README as it is.

Sync also sets the `docs-files` input of every job calling `ci-node.yml` in
`.github/workflows/ci.yml`. It lists the existing `README.md` and `docs` of the
root and of every workspace package that is not private, then keeps the paths
already listed there that still exist, so hand-added entries such as a site's
content directory stay covered. A listed path that no longer exists is dropped.
The caller's other inputs stay as they are.

## Generated DMS module table

`antelopejs-sync` (full profile) keeps one table of the AntelopeJS DMS modules
identical in every README that opts in. Put both markers anywhere in the
`README.md` of the root package or of a workspace package that is not private:

```md
<!-- antelopejs-dms-modules:start -->
<!-- antelopejs-dms-modules:end -->
```

Sync writes the table between them, from the list in `src/guardrails/docs-modules.ts`,
so adding or renaming a module changes that list once. A README without the
markers gets nothing. Text outside the markers stays. `antelopejs-sync --check`
reports a README whose table differs as drift, and fails on any README that
does not hold exactly one start marker followed by one end marker. Markers in a
fenced code block do not count.

## Generated framework module table

The framework interfaces and providers close their README with a
`## Part of AntelopeJS` section. Its table of areas, contracts and providers
comes from `antelopejs-sync` (full profile) the same way as the DMS module
table. Put both markers in that section:

```md
<!-- antelopejs-framework-modules:start -->
<!-- antelopejs-framework-modules:end -->
```

Sync writes one row per area (API, Auth, Database, Event store, Redis, Email,
File storage, Payments) from the list in
`src/guardrails/docs-framework-modules.ts`. Each cell
links the repositories under `https://github.com/AntelopeJS/`. The README's own
repository, taken from the `@antelopejs/<repo>` name in the `package.json`
beside it, is in bold and unlinked. A package outside the table gets the table
with nothing in bold. Templates and tooling keep the section's sentence and
leave the markers out. The markers, drift and error rules are the ones of the
DMS module table.

## Framework strip banner

A framework README opens with a 1200x150 strip banner at
`.github/readme/strip.svg`. It uses the layout and embedded Geist fonts of the
DMS strips, in the framework blue `#4f8cff`, with the hexagon of the framework
hero and a `Star AntelopeJS` button. Write it from the repository root with the
repository's kind and name:

```bash
pnpm exec antelopejs-readme-strip --kind interface --name email
pnpm exec antelopejs-readme-strip --kind provider --name postgres
```

`--kind` is `interface`, `provider`, `template` or `tooling`. `--name` is the
name the label shows, in lowercase words joined by hyphens: the repository name
without its `interface-` or `template-` prefix (`interface-email` passes
`email`, `template-blank-typescript` passes `blank-typescript`), which the
command refuses to repeat. The label reads `INTERFACE · EMAIL`, with
hyphens shown as spaces (`file-storage-s3` becomes `FILE STORAGE S3`). The
command prints nothing on success, and fails without writing on any other kind
or name. Rerun it after a release of this package changes the strip, and
commit the file. Link the strip to the framework, as the DMS READMEs link
theirs:

```md
<a href="https://github.com/AntelopeJS/antelopejs"><img data-illustration src="./.github/readme/strip.svg" width="100%" alt="INTERFACE · EMAIL: part of AntelopeJS, hexagonal architecture beyond your own code. A glowing button reads Star AntelopeJS."></a>
```

The fonts are Geist, under the SIL Open Font License in
`assets/readme/OFL.txt`.

## Declare compatibility explicitly

Put a `docs-compat` comment immediately before a top-level Markdown table with
`Package` and `Range` columns. Its path is relative to the document, and its
fragment selects `peerDependencies`, `dependencies`, `optionalDependencies`, or
`devDependencies`. Use multiple labeled tables to document different fields.

For a README beside a manifest whose `peerDependencies` hold the range in this
table:

```md
<!-- docs-compat: ./package.json#peerDependencies -->

| Package            | Range    |
| ------------------ | -------- |
| `@antelopejs/core` | `^1.2.0` |
```

Every listed package must exist in that field and its documented range must agree
with the manifest. Semver ranges use containment in both directions; common
equivalent spellings such as `^1.2.0` and `>=1.2.0 <2.0.0` pass. Workspace, file,
link, and other non-semver specs must match exactly. Copying the manifest's range
is the clearest convention. Escape table pipes as `\|` in semver unions.

Unlabeled tables are not checked. This check does not
require a table for every dependency or establish that a dependency range is
actually supported at runtime.

## Typecheck every TypeScript example

Every `ts`, `typescript`, `tsx`, `mts`, and `cts` fence is typechecked as a
complete module. Imports resolve as if the example were a module beside the
Markdown file. Each example is isolated, so examples cannot depend on variables
in other fences.

For example, in `docs/usage.md`:

````md
```ts
import { createClient } from "../src/index.js";

const client = createClient({ timeout: 5000 });
await client.connect();
```
````

A fence opts out only with the word `fragment` in its info string. Use it for
partial snippets, option excerpts, and pseudocode. MDC filename labels and
highlight groups are not flags, so the marker may come before or after them:

````md
```ts fragment
antelopePreset({ antiSlop: false });
```

```ts [nuxt.config.ts] fragment
modules: ["@antelopejs/dms"],
```
````

Other languages (`js`, `bash`, `json`, `vue`, …) are not checked. The former
`docs-check` opt-in is still accepted and does nothing on a TypeScript fence:
complete is the default. On any other fence it still fails.

### The repository's own packages resolve to source

An import of the repository's own package name, and of every workspace package's
name in a monorepo, resolves to that package's TypeScript source, never to a
`node_modules` copy or a stale or missing `dist`. Workspace packages come from
`pnpm-workspace.yaml` `packages` or `package.json` `workspaces` (negated `!`
patterns excluded). For each package export subpath (or `types`/`main` without
`exports`), the checker takes:

1. a `source` condition, used as is;
2. otherwise a build target (`types`, `import`, `default`, …) mapped from the
   package tsconfig's `outDir` to its `rootDir`, then from `dist` to `src`, with
   the output extension replaced by `.ts`, `.tsx`, `.mts`, `.cts`, or `/index.ts`.

Wildcard exports (`"./*": "./dist/*.js"`) map the same way. A subpath with no
matching source file keeps its normal resolution. These mappings override the
tsconfig's own `paths` for the same specifier.

### The docs program

Pass the tsconfig in the action when the root one does not fit:

```yaml
- uses: AntelopeJS/tooling-configs/actions/docs@<full-commit-sha>
  with:
    files: |
      README.md
      docs
    typescript-project: docs/tsconfig.json
```

For a typical package, `docs/tsconfig.json` can extend its normal compiler settings:

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": { "module": "NodeNext", "noUnusedLocals": false },
  "include": ["../src/**/*.ts", "./**/*.ts"]
}
```

Adjust this config to the package's actual module resolution, JSX, ambient types,
and workspace layout. Examples follow its `module` setting, so top-level `await`
needs an ES module target. The checker checks the project's included sources as
well as virtual example modules. It forces `noEmit: true` and `noCheck: false`,
clears `rootDir`, `outDir`, `declarationDir`, `tsBuildInfoFile`, and
`emitDeclarationOnly`, disables `composite` and `incremental`, and ignores
project references: virtual examples live beside the Markdown files, outside
any build layout. It never emits files.

Diagnostics name the Markdown file, the line inside it, and the TypeScript code,
for example `docs/usage.md:14: TS2322: Type 'string' is not assignable to type
'number'.` Diagnostics in other files name that file relative to the checkout.

## Check a reference page against public exports

One `docs-api` comment per reference page identifies the actual public TypeScript
entrypoint, relative to that page. Each public export needs a heading whose entire
content is its name in backticks. This convention reuses visible reference
headings instead of maintaining a second list of export names.

For an entrypoint exporting only `createClient` and the type `ClientOptions`:

```md
<!-- docs-api: ../src/index.ts -->

## `createClient`

Describe the function's inputs, result, and lifecycle here.

## `ClientOptions`

Describe the supported options here.
```

This uses the same tsconfig as the examples. Named re-exports, type exports, `export
*`, and the name `default` count. Missing headings and headings naming removed
exports fail. On a declared API page, reserve headings consisting solely of an
inline-code name for exports. Use ordinary text for other headings. Use a separate
page for each entrypoint.

The check covers **top-level export names**, not namespace/class members,
signatures in prose, or the quality of descriptions. Authors must choose the real
public entrypoints and review those details. It does not infer package export
coverage from `package.json`, enforce docs location, or require annotations.

## Link coverage and intentional exclusions

The checker validates relative Markdown links and images, resolved reference
links, literal HTML `<a href>`/`<img src>` destinations, and local heading links.
It recognizes GitHub-style heading slugs (including duplicates), explicit HTML
`id`/anchor `name` attributes, and heading `{#custom-id}` suffixes. Encoded paths
and fragments are decoded; query strings do not change the target file.

Only Markdown targets get anchor checks. Source-code line fragments and asset
fragments are left to their viewers. Links to existing directories are accepted.
Targets must stay inside the checkout, including through symlinks. Selected files
are checked, while linked Markdown outside the selection is read only for anchors.

Absolute `/...` routes, protocol-relative URLs, and URLs with a scheme are not
fetched or checked. YAML frontmatter, code examples, comments, and dynamic MDC/Vue
attributes are not navigation. This is a Markdown check, **not a Nuxt/MDC renderer**:
website route mounts, redirects, component navigation, renderer-specific anchors,
and unresolved reference-like text still need website checks and author review.
Keep a blank line around Markdown inside HTML containers, as in CommonMark.

All content checks run locally. The action downloads its locked public npm
dependencies with lifecycle scripts and auditing disabled; it sends no consumer
documents, source, or diagnostics to an external checking service. It works with
public or private checkouts and needs no extra token. Use ordinary `pull_request`
CI, not privileged `pull_request_target` execution of untrusted checkout code.

## Standard mode

Standard mode is the AntelopeJS documentation standard. A repository opts in with `"antelopeJs": { "docs": { "standard": true } }` in its root `package.json`. The action reads the opt-in from the checkout, so a caller passes no new input and a released default branch keeps running the old checks. Without the opt-in, nothing below runs.

With the opt-in, every selected Markdown file is checked for these. Inside a selected folder, a top-level `design` folder and any `.md` file whose name contains `grill` are not selected, because antelope-web never publishes them (`design/**` and `**/*grill*.md` in its docs sources). A file named directly in `docs-files` is always checked.

- **Frontmatter.** A page needs `title`, `description` and `mode`, and `mode` is `tutorial`, `how-to`, `reference` or `explanation`. The check reads the frontmatter as YAML, and frontmatter that is not valid YAML is one failure at its line. A `README.md` is exempt, because GitHub shows its frontmatter as a table.
- **No body H1.** The title comes from frontmatter. A `README.md` keeps its H1.
- **Page length.** A page has at most 3,000 words. Fenced code at any depth, such as in a list item, and frontmatter do not count. A longer page gets shorter, and splits only when it covers two subjects. The commit hook runs the same count on the staged pages that `docs-files` selects, through `antelopejs-check-docs-length`, so a long page fails before the push. `antelopejs-sync` writes that hook in each repository that opts in.
- **Folder size.** A folder shows at most 12 entries: its pages, `index.md` included, and its subfolders that hold a page. What is not selected does not count, such as a top-level `design` folder, and neither does a page with `navigation: false`, which the sidebar leaves out.
- **Node versions.** Prose names no Node version range, such as "Node.js 22" or "Node >= 22.18". State the range once in `engines`. `antelopejs-sync` writes it between `<!-- antelopejs-docs-node:start -->` and `<!-- antelopejs-docs-node:end -->` in each published package's README, under `## Requirements` when the markers are absent, and the check allows a version there. Code spans, fences at any depth, HTML, comments, link targets and URLs are exempt.
- **Dependency versions.** Prose and the frontmatter name no framework, runtime or tool version, such as "AdonisJS 6", "Vue 3.5", "pnpm v10", "TypeScript version 5.6" or "Vue 3.6.0-beta.1". Point at the pin in `package.json` or `.nvmrc` instead. The check knows AdonisJS, Angular, Bun, Deno, Express, Fastify, MongoDB, MySQL, NestJS, Next.js, npm, Nuxt, pnpm, PostgreSQL, Postgres, React, Redis, Svelte, Tailwind CSS, TypeScript, Vite, Vitest, Vue and Yarn, spelled that way, with or without `.js` and emphasis, and with the version on the same line. A version hard-wrapped onto the next line is not flagged, as with Node. A version has a major below 100, so a year or an HTTP status is not one. Neither is a ratio such as "3/173", a decimal comma, or a measure such as "99.9%", "100 ms" or "12:30". Code spans, fences at any depth, HTML, comments, link targets and URLs are exempt.
- **Images.** An image is either an `output` of a scene in `docs/captures.ts`, or marked `illustration`: the Markdown title `![Alt](path "illustration")`, or `data-illustration` on an `<img>` tag. The check reads `docs/captures.ts` as text and finds `output: "..."` string literals; it never runs the file. An `<img>` inside an HTML comment is not an image.
- **English.** A paragraph of prose is not English when other-language function words outnumber English ones, or when most of its letters are not Latin. Fences at any depth, inline code, comments, HTML tags and URLs are skipped, and so is a paragraph shorter than five words. It checks whole paragraphs and does not detect a foreign sentence inside an English paragraph.
- **Vale.** The generated style in `actions/docs/vale/` reports no warning. The action installs the pinned Vale with `install-vale.sh` when the repository opts in. Locally, set `VALE_BIN` to a Vale binary or put `vale` on `PATH`. A Vale run that exits above 1 or dies on a signal is a failure, not a clean report.

Each failure names the file and, where it has one, the line.

## The writing rules table

`src/docs/unslop-rules.ts` holds the numbered rules of the `unslop` skill as data: the id other skills cite, the section, the skill's own wording, and, for the rules a machine can check, the check. Two outputs come from it.

- The rule section of the `unslop` skill. `pnpm run sync:check` fails unless `.agents/skills/unslop/SKILL.md` equals the skill text with that section rendered from the table.
- The Vale style in `actions/docs/vale/`. Run `pnpm run docs:generate` after you change the table. `src/docs/vale-style.test.ts` fails when the committed style differs from what the table generates.

The style has one Vale rule per checked unslop rule (`Unslop07.yml` for rule 7), plus two rules that belong to the AntelopeJS standard and not to the skill: `Names.yml` requires `AntelopeJS` and `DMS` spelled that way, and `Procedure.yml` bans "simply", "easy", "easily", "quickly" and "please". Every rule is a warning, and `vale.ini` reports warnings and above. Vale skips code spans and fences. `vale.ini` also skips the YAML props block under an MDC component such as `::block-playground{...}`, from the component line to the closing `---`; the component's body prose is still checked.

`actions/docs/vale.test.mjs` runs a Vale binary over a sentence that breaks each rule and over clean prose. `actions/docs/install-vale.sh <directory>` downloads the pinned Vale release for Linux x64 or Windows, checks its SHA-256 and prints the binary path. On another platform, such as macOS or Linux arm64, it exits 1: install Vale yourself and set `VALE_BIN`. The tests read it from `VALE_BIN`, or from `PATH`. They skip when Vale is missing, except in CI, where a missing Vale fails them.

## Capture screenshots

`antelopejs-capture [--check] [--scene <id>] [--demo-ref <ref>]` regenerates the screenshots a docs repository references, from the scenes in `docs/captures.ts`. It prints failures only.

```ts
import { defineScenes } from "@antelopejs/tooling-configs/capture";

export default defineScenes([
  {
    id: "onboarding",
    route: "/",
    setup: true,
    steps: [
      {
        action: "fill",
        selector: "input[name=email]",
        value: "admin@helio.example",
      },
    ],
  },
  {
    id: "dashboard-overview",
    route: "/home",
    crop: "main",
    output: "docs/images/dashboard-overview.webp",
  },
]);
```

A screenshot scene sets an `id` in kebab-case, a `route`, an `output` path ending in `.webp`, and optionally a `viewport` (default 1440 by 900), `steps` and a `crop` selector. A setup scene sets `setup: true`, takes no `output`, and runs once before any screenshot. The setup scenes share one browser context. Each screenshot scene opens a fresh context with the cookies, `localStorage` and IndexedDB the setup scenes left (Playwright does not save `sessionStorage`), so a scene that signs out or clears storage changes no other scene. A screenshot scene with `signedOut: true` opens an empty context instead, for a page such as the sign-in form. The steps are `click`, `fill`, `press` and `wait`.

A run does this:

1. Checks that the module is built: every entry file a published package declares in `main`, `module`, `types`, `typings`, `bin` or `exports` exists, wildcard export patterns aside. Otherwise it fails before it starts anything, names each missing file, and asks for `pnpm run build`. Build output that no manifest declares, such as a sidecar, is not checked.
2. Clones AntelopeJS/template-dms-demo at `--demo-ref` (default `main`) into a temporary directory, and sets the pnpm overrides there so every published package of the current repository resolves to the working tree. The demo's own overrides are kept next to them, in `package.json` and in `pnpm-workspace.yaml`, because the pnpm that installs decides which one it reads. The demo's `antelope.config.ts` moves to `antelope.capture-base.config.ts`, and a generated `antelope.config.ts` returns its config with every module whose source is `{ type: "package" }` for one of those packages loaded from the package's folder (`{ type: "local" }`): @antelopejs/core fetches a `package` source from the registry into its own module cache, which the pnpm overrides never reach. Nothing is committed.
3. Starts an empty PostgreSQL in a `postgres:17` Docker container on a free loopback port, passed as `DATABASE_URL`, an empty MongoDB with `mongodb-memory-server`, and the demo's `pnpm run capture:start`, with `HELIO_NOW=2026-06-15T09:00:00Z`, `HELIO_SIMULATORS=off` and `TZ=UTC`.
4. Opens Chromium dark, at 2x, with the browser clock frozen on `HELIO_NOW` (`new Date()` stays on that instant, `Date.now()` follows real time, so the app's event listeners still fire and its waits end), runs the setup scenes in one context and saves its session, then captures each scene in a fresh context seeded with that session, as lossless WebP.
5. Writes the files. A scene whose committed file differs by no more than 0.1% of the pixels (pixelmatch) keeps its committed bytes, so render noise changes no file. With `--check` it compares each scene the same way, fails above 0.1% changed pixels, and writes nothing.

Just before a shot, `Date.now()` goes back to that instant for 1.1 s, so a relative time such as "Updated 12 s ago" redraws as 0 s.

A scene is shot once its page is ready, all seen in one look: the app has set `data-dms-ready` on `<html>`, the font faces its text and form fields use are loaded, and no request has started or ended for 500 ms. A page that is not ready within 60 s is not shot: its scene fails and names what was still pending. An event stream (`EventSource`) or a WebSocket is not waited for; any other request that never ends keeps the page from being ready. Add a `wait` step for a change the page makes later without a request. A `local()` face the host lacks is drawn with the next font of its stack; a font file that does not download, or is not a font, fails the scene, which names it. A scene that fails to render fails the run, and its id leads the failure line. A setup scene that fails ends the run: no later scene plays, no file is written or changed, and the failure line of a failed step also names the step, its action and its selector or key, such as `scene onboarding: step 2 (wait "main"): ...`. A failed screenshot scene does not stop the others. When a run fails, the logs the demo wrote under `.antelope/capture` are copied out of the deleted checkout, and the last failure line names the directory that holds them. Set `ANTELOPEJS_CAPTURE_DEMO_URL` to clone the demo from another URL or a local path.

The repository installs `playwright-core`, `sharp`, `pixelmatch` and `mongodb-memory-server` as development dependencies, and Chromium with `pnpm exec playwright-core install chromium`. The run needs a running Docker; it removes its PostgreSQL container when it ends. On SIGINT, SIGTERM or SIGHUP it stops the demo, PostgreSQL and MongoDB, deletes its checkout, and exits 130, 143 or 129. They are optional peers of this package, so a repository without captures installs none of them. Because the demo, its MongoDB and its ports are a shared machine resource, take `flock ~/.cache/campaign/capture.lock` around a run on a shared machine.

## Run locally at the same revision

Run from the consumer checkout root, replacing the SHA with the one used in CI:

```bash
DOCS_SHA="<full-commit-sha>"
guardrail=$(mktemp -d)
git clone --quiet https://github.com/AntelopeJS/tooling-configs.git "$guardrail"
git -C "$guardrail" checkout --quiet "$DOCS_SHA"
npm ci --prefix "$guardrail/actions/docs" --omit=dev --ignore-scripts --no-audit --no-fund
node "$guardrail/actions/docs/check.mjs" README.md docs
# Add --typescript-project docs/tsconfig.json when the root tsconfig.json does not fit.
rm -rf "$guardrail"
```

When contributing to this repository, run `pnpm install --frozen-lockfile` and
`pnpm checks` for the existing presets. Test the independent action with:

```bash
npm ci --prefix actions/docs --ignore-scripts --no-audit --no-fund
npm test --prefix actions/docs
node actions/docs/check.mjs README.md docs
```

CI runs the action tests and the composite action itself on Node.js 22.18 and 24.
No package publication is part of this workflow.
