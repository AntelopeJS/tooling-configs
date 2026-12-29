import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

import { checkDocs } from "./check.mjs";
import { fence, fixture } from "./fixtures.mjs";

it("accepts monorepo links, encoded paths, references, HTML, and heading anchors", (t) => {
  const { root } = fixture(t, {
    "packages/a/README.md": `# Package
[guide][reference]
[self](#package)
[source](../b/index.ts#L1)
[folder](../b/)
[html](../b/docs/guide%20(1).md#explicit)
![image](../b/logo.svg)
<a href="../b/docs/guide%20(1).md#repeat-1">Duplicate heading</a>
<img src='../b/logo.svg'>

[reference]: <../b/docs/guide (1).md?view=1#hello-world>
`,
    "packages/b/docs/guide (1).md": `# Hello *world*
## Repeat
## Repeat
<a name="explicit"></a>
`,
    "packages/b/index.ts": "export {};",
    "packages/b/logo.svg": "<svg/>",
  });
  const result = checkDocs({
    root,
    files: ["packages/a/README.md", "packages/b/docs"],
  });
  assert.deepEqual(result.failures, []);
  assert.equal(result.links, 8);
  assert.equal(result.files, 2);
});

it("rejects missing files and anchors, including images, reference links, and HTML", (t) => {
  const { root } = fixture(t, {
    "README.md": `[file](docs/missing.md)
[anchor](docs/page.md#missing)
[reference][missing]
![image](missing.svg)
<a href="missing.html">Missing</a>
<img src="missing.png">

[missing]: docs/nope.md
`,
    "docs/page.md": "# Present",
  });
  const { failures } = checkDocs({ root, files: ["README.md"] });
  assert.equal(failures.length, 6);
  assert.match(failures.join("\n"), /missing anchor #missing/);
  for (const name of [
    "missing.md",
    "nope.md",
    "missing.svg",
    "missing.html",
    "missing.png",
  ]) {
    assert.ok(
      failures.some((failure) => failure.includes(name)),
      name,
    );
  }
});

it("does not interpret frontmatter, routes, MDC props, comments, or pseudocode as files", (t) => {
  const { root } = fixture(t, {
    "docs/page.mdc": `---
navigation:
  title: '[not a link](missing.md)'
---
# Page
[route](/docs/interfaces/no-local-file#route-anchor)
[external](https://not-a-real-host.invalid/missing)
[network](//not-a-real-host.invalid/missing)
[email](mailto:person@example.com)
<a :href="dynamicValue" data-href="not-a-file">Dynamic</a>
<!-- [not rendered](missing.md) <a id="hidden"> -->
::card{to="/docs/modules/dms/reference"}
Navigation
::
\`[inline example](missing.md)\`
${fence("md", "[example](missing.md)\n<!-- docs-api: missing.ts -->")}
${fence("ts fragment", "const incomplete: string = 42;")}
`,
  });
  const result = checkDocs({ root, files: ["docs"] });
  assert.deepEqual(result.failures, []);
  assert.equal(result.links, 0);
  assert.equal(result.examples, 0);
});

it("handles Unicode, entities, duplicate headings, setext, custom ids, and ignores code headings", (t) => {
  const { root } = fixture(t, {
    "README.md": `# Café &amp; \`Tea\`
## Repeat
## Repeat
## Repeat-1
Setext title
------------
## Custom {#stable}
<span id="html-id"></span>
[unicode](#caf%C3%A9--tea)
[duplicate](#repeat-1)
[collision](#repeat-1-1)
[setext](#setext-title)
[custom](#stable)
[html](#html-id)
${fence("md", "# Not a heading")}
[code is not a heading](#not-a-heading)
`,
  });
  const { failures } = checkDocs({ root, files: ["README.md"] });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /missing anchor #not-a-heading/);
});

const compatibility = (
  range,
  field = "peerDependencies",
  packageName = "@antelopejs/core",
) => `
<!-- docs-compat: ./package.json#${field} -->

| Package | Range |
| --- | --- |
| \`${packageName}\` | \`${range}\` |
`;

it("compares labeled ranges semantically and rejects narrowed, widened, and absent declarations", (t) => {
  const { root, write } = fixture(t, {
    "package.json": JSON.stringify({
      peerDependencies: { "@antelopejs/core": "^1.2.0" },
    }),
  });
  for (const range of ["^1.2.0", ">=1.2.0 <2.0.0", ">=1.2.0   <2"]) {
    write("README.md", compatibility(range));
    assert.deepEqual(
      checkDocs({ root, files: ["README.md"] }).failures,
      [],
      range,
    );
  }
  for (const range of [
    "^1.3.0",
    ">=1.0.0 <2",
    "^2.0.0",
    ">=1.2.0-beta <2",
    "",
  ]) {
    write("README.md", compatibility(range));
    const { failures } = checkDocs({ root, files: ["README.md"] });
    assert.equal(failures.length, 1, range);
    assert.match(failures[0], /compatibility drift/);
  }
  write("README.md", compatibility("^1.2.0", "dependencies"));
  assert.equal(checkDocs({ root, files: ["README.md"] }).failures.length, 1);
  write("README.md", compatibility("^1.2.0", "peerDependencies", "missing"));
  assert.equal(checkDocs({ root, files: ["README.md"] }).failures.length, 1);
  write(
    "package.json",
    JSON.stringify({
      peerDependencies: { "@antelopejs/core": ">=1.2.0-beta <1.2.0" },
    }),
  );
  write("README.md", compatibility(">=1.2.0-beta <1.2.0-0"));
  assert.equal(checkDocs({ root, files: ["README.md"] }).failures.length, 1);
  write("README.md", compatibility(">=1.2.0-beta <1.2.0"));
  assert.deepEqual(checkDocs({ root, files: ["README.md"] }).failures, []);
});

it("checks only labeled rows, accepts matching workspace specs, and fails malformed labels", (t) => {
  const { root, write } = fixture(t, {
    "package.json": JSON.stringify({
      dependencies: { "@antelopejs/core": "workspace:*" },
    }),
    "README.md":
      compatibility("workspace:*", "dependencies") +
      `
| Package | Range |
| --- | --- |
| imaginary | ^99.0.0 |
`,
  });
  assert.deepEqual(checkDocs({ root, files: ["README.md"] }).failures, []);
  write("README.md", compatibility("workspace:^", "dependencies"));
  assert.equal(checkDocs({ root, files: ["README.md"] }).failures.length, 1);
  write(
    "README.md",
    "<!-- docs-compat: ./package.json#peerDependencies -->\n\nMissing table",
  );
  assert.match(
    checkDocs({ root, files: ["README.md"] }).failures[0],
    /needs.*table/,
  );
});

it("rejects paths outside the checkout, missing selections, and empty selections", (t) => {
  const { root } = fixture(t, { "README.md": "[outside](../)" });
  assert.match(
    checkDocs({ root, files: ["README.md"] }).failures[0],
    /escapes consumer checkout/,
  );
  assert.throws(() => checkDocs({ root, files: ["missing"] }), /ENOENT/);
  assert.throws(() => checkDocs({ root, files: [] }), /no Markdown/);
});

it("exposes actionable CLI exit codes for newline-separated action inputs", (t) => {
  const { root, write } = fixture(t, {
    "README.md": "[docs](docs/page.md)",
    "docs/page.md": "# Page",
  });
  const run = () =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./check.mjs", import.meta.url)),
        "--files",
        "README.md\ndocs",
        "--typescript-project",
        "",
      ],
      { cwd: root, encoding: "utf8" },
    );
  const success = run();
  assert.equal(success.status, 0, success.stderr);
  assert.match(
    success.stdout,
    /Docs: 2 files, 1 local links, 0 compatibility tables, 0 checked examples, 0 API pages; 0 failures\./,
  );
  write("docs/page.md", "[broken](missing.md)");
  const failure = run();
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /broken local link missing.md/);
  assert.match(failure.stdout, /0 checked examples, 0 API pages; 1 failures\./);
});

it("runs the CLI through a symlinked path, where comparing argv[1] with the module URL does nothing and exits 0", (t) => {
  const { root } = fixture(t, { "README.md": "[broken](missing.md)" });
  symlinkSync(
    fileURLToPath(new URL(".", import.meta.url)),
    join(root, "action"),
    "dir",
  );
  const run = spawnSync(
    process.execPath,
    [join(root, "action/check.mjs"), "README.md"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /broken local link missing.md/);
});

it("reports a missing docs-compat manifest and docs-api entry against their page and checks the other pages, where a read that throws aborts the run", (t) => {
  const { root } = fixture(t, {
    "docs/compat.md": `<!-- docs-compat: ./gone.json#dependencies -->

| Package | Range |
| --- | --- |
| a | ^1.0.0 |
`,
    "docs/api.md": "<!-- docs-api: ./gone.ts -->\n\n## `x`\n",
    "docs/link.md": "[broken](gone.md)\n",
  });
  const { failures } = checkDocs({ root, files: ["docs"] });
  assert.deepEqual(
    failures.map((failure) =>
      failure.replace(root, "").split(": ")[0].replaceAll("\\", "/"),
    ),
    ["/docs/api.md", "/docs/compat.md", "/docs/link.md"],
  );
  assert.match(failures[0], /docs-api entry \.\/gone\.ts: ENOENT/);
  assert.match(failures[1], /docs-compat cannot read \.\/gone\.json: ENOENT/);
});

it("skips node_modules inside a selected folder, where a walk that enters every folder checks installed packages", (t) => {
  const { root } = fixture(t, {
    "docs/page.md": "# Page\n",
    "docs/node_modules/left/README.md": "[changelog](CHANGELOG.md)\n",
  });
  const result = checkDocs({ root, files: ["docs"] });
  assert.deepEqual(result.failures, []);
  assert.equal(result.files, 1);
});
