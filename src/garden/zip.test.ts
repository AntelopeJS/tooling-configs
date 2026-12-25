import assert from "node:assert/strict";
import test from "node:test";

import { zip } from "./helpers/fake-api.ts";
import { firstZipEntry } from "./zip.ts";

test("a deflated and a stored entry both decode, not only the stored one", () => {
  const report = JSON.stringify({ files: { "a.ts": { mutants: [] } } });
  assert.equal(firstZipEntry(zip("report.json", report)), report);
  assert.equal(firstZipEntry(zip("report.json", report, false)), report);
});

test("bytes that are not a ZIP archive are rejected rather than read as an empty report", () => {
  assert.throws(() => firstZipEntry(new Uint8Array(40)), /Not a ZIP archive/);
});

test("an entry that inflates past the cap throws instead of filling the memory of the run", () => {
  const archive = zip("report.json", "0".repeat(33 * 1024 * 1024));
  assert.ok(archive.byteLength < 1024 * 1024);
  assert.throws(() => firstZipEntry(archive), { code: "ERR_BUFFER_TOO_LARGE" });
});
