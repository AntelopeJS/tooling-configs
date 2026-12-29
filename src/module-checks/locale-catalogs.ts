import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isObject, type JsonValue } from "../garden/json.ts";
import { isText } from "../oxc/guardrails/self-package.ts";

/** The messages of one language by dotted key, every file of the language merged. */
export type Catalog = ReadonlyMap<string, string>;

/** The catalog of each language by locale, such as `en-GB`. */
export type Catalogs = ReadonlyMap<string, Catalog>;

/** A key a JSON text names twice in one object. */
export interface DuplicateKey {
  /** The dotted path of the key from the root of the text. */
  key: string;
  line: number;
  firstLine: number;
}

const LOCALE_FILE = /-(?<locale>[a-z]{2}-[A-Z]{2})\.json$/u;

const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],\n]/gu;

interface Frame {
  path: string[];
  /** Undefined in an array. */
  keyLines: Map<string, number> | undefined;
  /** The key or the index of the value that comes next. */
  next: string | undefined;
}

/** The keys a JSON text names twice in one object. `JSON.parse` keeps the last one and drops the messages of the first without a word. */
export function duplicateKeysIn(text: string): DuplicateKey[] {
  const duplicates: DuplicateKey[] = [];
  const frames: Frame[] = [];
  let line = 1;
  for (const [token] of text.matchAll(TOKEN)) {
    const frame = frames.at(-1);
    if (token === "\n") line += 1;
    else if (token === "{" || token === "[")
      frames.push({
        path: frame ? [...frame.path, frame.next ?? ""] : [],
        keyLines: token === "{" ? new Map() : undefined,
        next: token === "{" ? undefined : "0",
      });
    else if (token === "}" || token === "]") frames.pop();
    else if (token === "," && frame)
      frame.next = frame.keyLines ? undefined : String(Number(frame.next) + 1);
    else if (frame?.keyLines && frame.next === undefined) {
      const name = String(JSON.parse(token));
      const firstLine = frame.keyLines.get(name);
      if (firstLine === undefined) frame.keyLines.set(name, line);
      else
        duplicates.push({
          key: [...frame.path, name].join("."),
          line,
          firstLine,
        });
      frame.next = name;
    }
  }
  return duplicates;
}

/** Adds the messages under `node` to `messages`, and returns the keys of the values that are no text. */
function collect(
  node: JsonValue,
  key: string,
  messages: Map<string, string>,
): string[] {
  if (isText(node)) {
    messages.set(key, node);
    return [];
  }
  if (!isObject(node)) return [key];
  return Object.entries(node).flatMap(([name, child]) =>
    collect(child, key ? `${key}.${name}` : name, messages),
  );
}

interface CatalogsRead {
  catalogs: Catalogs;
  failures: string[];
}

/** Reads every `<name>-<locale>.json` of `directory`, with the keys a file repeats and the values that are no text. */
export function readCatalogs(directory: string): CatalogsRead {
  const catalogs = new Map<string, Map<string, string>>();
  const failures: string[] = [];
  for (const file of readdirSync(directory).toSorted()) {
    const locale = LOCALE_FILE.exec(file)?.groups?.locale;
    if (locale === undefined) continue;
    const text = readFileSync(join(directory, file), "utf8");
    for (const { key, line, firstLine } of duplicateKeysIn(text))
      failures.push(
        `${file}:${line}: "${key}" repeats the key of line ${firstLine}, so its first messages are lost`,
      );
    const messages = catalogs.get(locale) ?? new Map<string, string>();
    catalogs.set(locale, messages);
    const parsed: JsonValue = JSON.parse(text);
    for (const key of collect(parsed, "", messages))
      failures.push(`${file}: "${key}" is not a text`);
  }
  return { catalogs, failures };
}
