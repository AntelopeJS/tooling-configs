import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { useEnv } from "../consumers/helpers/orb.ts";
import { librariesIn, scratch } from "./helpers/cli.ts";
import { windowsProcesses } from "./windows.ts";

test(
  "reading the process table leaves no helper in the temporary folder, which other users may write to (fails when the compiled helper is kept there and loaded from there)",
  {
    skip:
      process.platform !== "win32" &&
      "compiles the helper with Windows PowerShell",
  },
  (t) => {
    const temporary = join(scratch(t), "temporary");
    mkdirSync(temporary);
    useEnv(t, { TEMP: temporary, TMP: temporary });
    assert.ok(windowsProcesses().some(({ pid }) => pid === process.pid));
    assert.deepEqual(librariesIn(temporary), []);
  },
);
