import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  checkDependencyRanges,
  describeViolation,
  localVersions,
  readFloor,
} from "./dependency-ranges.ts";
import { moveDependencyRanges } from "./dependency-ranges-sync.ts";
import { commit, put, testRepo } from "./helpers/test-repo.ts";
import { parseManifest, serializeManifest } from "./package.ts";

const expected = (
  spec: string,
  name = "@antelopejs/interface-database",
): string | null | undefined =>
  checkDependencyRanges({ dependencies: { [name]: spec } }).map(
    (violation) => violation.expected ?? null,
  )[0];

describe("checkDependencyRanges", () => {
  it("accepts only a tilde on 0.x, where a check that also accepts the bounded form or a caret keeps ranges Renovate can only widen", () => {
    assert.equal(expected("~0.4.0"), undefined);
    assert.equal(expected("~0.3.1"), undefined);
    for (const spec of [">=0.4.0 <0.5.0", ">=0.4.0 <0.5", "^0.4.0"])
      assert.equal(expected(spec), "~0.4.0", spec);
  });

  it("refuses a 0.x range crossing the next minor or major with the tilde on its floor, where a check that keeps the bounded suggestion tells the user to write a range Renovate cannot bump", () => {
    assert.equal(expected(">=0.4.0 <1.0.0"), "~0.4.0");
    assert.equal(expected(">=0.4.0 <2.0.0"), "~0.4.0");
    assert.equal(expected(">=0.4.0"), "~0.4.0");
    assert.equal(expected("^0.4.0 || ^1.0.0"), "~0.4.0");
  });

  it("accepts only a tilde from 1.0, where a check that accepts the bounded form leaves a range Renovate cannot bump", () => {
    assert.equal(expected("~1.24.6", "@antelopejs/core"), undefined);
    assert.equal(expected(">=1.24.6 <1.25.0", "@antelopejs/core"), "~1.24.6");
  });

  it("refuses a 1.x range open past the next minor with the tilde on its floor, where a check that stops at 0.x lets a caret pull a breaking core minor", () => {
    assert.equal(expected("^1.24.6", "@antelopejs/core"), "~1.24.6");
    assert.equal(expected(">=1.24.6 <2.0.0", "@antelopejs/core"), "~1.24.6");
    assert.equal(expected(">=1.24.6 <2", "@antelopejs/core"), "~1.24.6");
    assert.equal(expected(">=1.24.6 <1.26.0", "@antelopejs/core"), "~1.24.6");
  });

  it("refuses an exact pin or a 0.0.x caret, where a check that only caps from above lets a pin break module startup at the next patch", () => {
    assert.equal(expected("0.1.7"), "~0.1.7");
    assert.equal(expected("1.10.1", "@antelopejs/core"), "~1.10.1");
    assert.equal(expected("^0.0.11"), "~0.0.11");
  });

  it("flags a range that admits exactly the releases of its tilde, where a flag set on every violation lets sync rewrite a cross-minor range and one never set leaves the compound form in place", () => {
    const sameReleases = (spec: string) =>
      checkDependencyRanges({
        dependencies: { "@antelopejs/interface-database": spec },
      })[0]?.sameReleases;
    for (const spec of [">=0.4.0 <0.5.0", ">=0.4.0 <0.5", "^0.4.0"])
      assert.equal(sameReleases(spec), true, spec);
    assert.equal(sameReleases(">=1.24.6 <1.25.0"), true);
    for (const spec of [
      ">=0.4.0 <1.0.0",
      ">=0.4.0",
      "0.4.0",
      "^0.0.4",
      "^1.24.6",
      ">=1.24.6 <2.0.0",
      "*",
    ])
      assert.equal(sameReleases(spec), undefined, spec);
  });

  it("accepts an exact pin on a preview `next` publishes and refuses any other prerelease or a range on a preview, where a check that reads no prerelease refuses the pin and one that skips every prerelease passes a beta", () => {
    assert.equal(expected("0.5.2-next.926.gdaa3203"), undefined);
    assert.equal(
      expected("1.22.0-next.3.g0abc12f", "@antelopejs/core"),
      undefined,
    );
    for (const spec of [
      "0.5.2-beta.1",
      "0.5.2-next.926",
      "^0.5.2-next.926.gdaa3203",
      ">=0.5.2-next.926.gdaa3203 <1.0.0",
    ])
      assert.notEqual(expected(spec), undefined, spec);
  });
});

describe("checkDependencyRanges in a repository", () => {
  it("refuses a preview pin on a package in the same repository and moves it to the range on its version there, where a check that exempts every preview keeps a pin the sibling's release has left", () => {
    const [violation] = checkDependencyRanges(
      {
        dependencies: {
          "@antelopejs/interface-dms-builder": "0.5.2-next.1.gabc1234",
        },
      },
      new Map([["@antelopejs/interface-dms-builder", "0.7.0"]]),
    );
    assert.equal(violation?.expected, "~0.7.0");
  });

  it("reports a spec with no floor without suggesting one, where a check that skips what it cannot read passes `*` and `latest`", () => {
    assert.equal(expected("*"), null);
    assert.equal(expected("latest"), null);
  });

  it("checks every dependency field and only AntelopeJS packages, where a check limited to dependencies misses the devDependency and peer ranges that resolve a breaking release too", () => {
    const violations = checkDependencyRanges({
      dependencies: { semver: "^7.0.0" },
      devDependencies: { "@antelopejs/tooling-configs": ">=0.5.0 <1.0.0" },
      peerDependencies: { "@antelopejs/core": ">=1.21.0 <2" },
      optionalDependencies: { "@antelopejs/interface-redis": "^1.0.0" },
    });
    assert.deepEqual(
      violations.map(({ field, name }) => `${field} ${name}`),
      [
        "devDependencies @antelopejs/tooling-configs",
        "peerDependencies @antelopejs/core",
        "optionalDependencies @antelopejs/interface-redis",
      ],
    );
  });

  it("caps a range on a package in the same repository below the minor after its version there, where a check that reads only the declared floor keeps a range the sibling's release has left", () => {
    const local = new Map([["@antelopejs/interface-dms-mailing", "0.5.0"]]);
    const check = (spec: string) =>
      checkDependencyRanges(
        { devDependencies: { "@antelopejs/interface-dms-mailing": spec } },
        local,
      );
    assert.equal(check("~0.4.0")[0]?.expected, "~0.5.0");
    assert.equal(check("~0.4.0")[0]?.local, "0.5.0");
    assert.equal(check("~0.4.0")[0]?.sameReleases, undefined);
    assert.deepEqual(check("~0.5.0"), []);
    assert.equal(check("^0.5.0")[0]?.expected, "~0.5.0");
  });

  it("keeps the prerelease of a sibling at a release candidate, where a check that reads only its release moves `~0.5.0-rc.1` to `~0.5.0`, which does not admit it", () => {
    const local = new Map([
      ["@antelopejs/interface-dms-mailing", "0.5.0-rc.1"],
    ]);
    const check = (spec: string) =>
      checkDependencyRanges(
        { devDependencies: { "@antelopejs/interface-dms-mailing": spec } },
        local,
      );
    assert.deepEqual(check("~0.5.0-rc.1"), []);
    assert.equal(check("~0.5.0")[0]?.expected, "~0.5.0-rc.1");
    assert.equal(check("~0.4.0")[0]?.expected, "~0.5.0-rc.1");
  });

  it("keeps the floor of a compound range that admits the version in the same repository, where a check that takes the floor from that version narrows `>=0.5.0 <0.6.0` to `~0.5.2` instead of the tilde with the same releases", () => {
    const [violation] = checkDependencyRanges(
      {
        devDependencies: {
          "@antelopejs/interface-dms-mailing": ">=0.5.0 <0.6.0",
        },
      },
      new Map([["@antelopejs/interface-dms-mailing", "0.5.2"]]),
    );
    assert.equal(violation?.expected, "~0.5.0");
    assert.equal(violation?.sameReleases, true);
  });

  it("leaves file and link specs alone, where a check that reads them fails a module built against a linked folder", () => {
    for (const spec of ["file:../interface", "link:../interface"])
      assert.equal(expected(spec), undefined, spec);
  });

  it("judges a workspace spec as pnpm publishes it, where a check that skips every workspace spec lets `workspace:^` publish a caret past the next minor on 1.x, and one that forces `workspace:~` widens a 0.0.x caret to the whole minor", () => {
    const check = (spec: string, version: string, isPrivate = false) =>
      checkDependencyRanges(
        {
          private: isPrivate,
          dependencies: { "@antelopejs/interface-demo": spec },
        },
        new Map([["@antelopejs/interface-demo", version]]),
      ).map((violation) => violation.expected);
    assert.deepEqual(check("workspace:^", "1.2.3"), ["workspace:~"]);
    assert.deepEqual(check("workspace:>=0.3.0", "0.4.0"), ["workspace:~"]);
    assert.deepEqual(check("workspace:*", "0.4.0"), ["workspace:~"]);
    assert.deepEqual(check("workspace:~", "1.2.3"), []);
    assert.deepEqual(check("workspace:^", "0.6.1"), []);
    assert.deepEqual(check("workspace:^", "0.0.4"), []);
    assert.deepEqual(check("workspace:^0.0.4", "0.0.4"), ["workspace:~"]);
    assert.deepEqual(check("workspace:~", "0.6.1"), []);
    assert.deepEqual(check("workspace:^", "1.2.3", true), []);
    assert.deepEqual(check("workspace:~", "1.2.3-beta.1"), []);
    assert.deepEqual(check("workspace:^", "0.4.0-rc.0"), []);
    assert.deepEqual(check("workspace:~", "0.4.0-rc.0"), []);
    assert.deepEqual(
      checkDependencyRanges({
        dependencies: { "@antelopejs/interface-demo": "workspace:^" },
      }),
      [],
    );
  });
});

describe("localVersions", () => {
  it("leaves out a name tracked at two versions, where a map that keeps the last manifest lets a test fixture move every range back to its version", () => {
    const versions = localVersions([
      { name: "@antelopejs/interface-x", version: "0.5.0" },
      { name: "@antelopejs/interface-x", version: "0.1.0" },
      { name: "@antelopejs/interface-y", version: "1.2.0" },
      { name: "@antelopejs/interface-y", version: "1.2.0" },
    ]);
    assert.deepEqual([...versions], [["@antelopejs/interface-y", "1.2.0"]]);
  });
});

describe("describeViolation", () => {
  it("names the field, package, spec, sibling version and fix, where a terse message leaves the reader to work out which range moves where", () => {
    const [violation] = checkDependencyRanges(
      { peerDependencies: { "@antelopejs/interface-dms": "^0.11.0" } },
      new Map([["@antelopejs/interface-dms", "0.12.3"]]),
    );
    assert.ok(violation);
    assert.equal(
      describeViolation(violation),
      'peerDependencies["@antelopejs/interface-dms"] is "^0.11.0": AntelopeJS packages ship breaking changes in minor releases and Renovate bumps only a tilde, so it must be a tilde on the minor of its floor and admit 0.12.3, the version in this repository or pin a preview exactly, such as "0.5.2-next.926.gdaa3203"; use "~0.12.3"',
    );
  });
});

describe("readFloor", () => {
  it("reads the lowest release from the start of a spec, where a reader that needs the whole shape gives no fix for an open range", () => {
    assert.deepEqual(readFloor(">=0.1.7 <1.0.0"), [0, 1, 7]);
    assert.deepEqual(readFloor(">=0.4.0"), [0, 4, 0]);
    assert.deepEqual(readFloor("^1.2.3 || ^2.0.0"), [1, 2, 3]);
    assert.equal(readFloor("latest"), undefined);
  });
});

describe("a package.json saved with a byte order mark", () => {
  const BOM = "\uFEFF";

  it("has its ranges checked, where a reader that parses the raw text drops the manifest", (t) => {
    const root = testRepo(t, false);
    put(
      root,
      "packages/a/package.json",
      `${BOM}${JSON.stringify({ name: "a", dependencies: { "@antelopejs/interface-core": "^0.4.0" } }, null, 2)}\n`,
    );
    commit(root);
    assert.deepEqual(moveDependencyRanges(root, true).paths, [
      "packages/a/package.json",
    ]);
  });

  it("keeps the mark when sync rewrites the manifest, where a writer that serializes the object alone drops it", () => {
    const text = `${BOM}{\n  "name": "a"\n}\n`;
    assert.equal(serializeManifest(parseManifest(text), text), text);
  });
});
