import { readdirSync, readFileSync } from "node:fs";

/** The bytes of a capture the test just wrote or left alone. */
export function bytesOf(path: string): Buffer {
  return readFileSync(path);
}

/** The names a run left in a directory. */
export function entriesOf(path: string): string[] {
  return readdirSync(path);
}

/** The text a stand-in command wrote. */
export function textOf(path: string): string {
  return readFileSync(path, "utf8");
}
