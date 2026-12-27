import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface KeyReference {
  key: string;
  file: string;
  /** When the source completes the key elsewhere, what a message that proves it starts with. Empty for a whole key. */
  starts: readonly string[];
}

/** A source file whose constants are written out where a template interpolates them. */
export interface SourceFile {
  path: string;
  text: string;
  /** The text each constant in scope holds. */
  constants: ReadonlySet<string>;
}

const CONSTANT =
  /\bconst\s+(?<name>[A-Za-z_$][\w$]*)\s*=\s*(?<quote>["'`])(?<value>[^"'`\n]*)\k<quote>/gu;

const INTERPOLATION = /\$\{(?<name>[A-Za-z_$][\w$]*)\}/gu;

/** The name of a constant that other files import, and not a local variable of one function. */
const SHARED_NAME = /^[A-Z][A-Z0-9_]*$/u;

/** The most constants a key is built through, as `${PAGE}.title` with ``PAGE = `${MODULE}.page` ``. */
const MAX_NESTING = 3;

function constantsOf(text: string): [string, string][] {
  return [...text.matchAll(CONSTANT)].map(({ groups }) => [
    groups?.name ?? "",
    groups?.value ?? "",
  ]);
}

/** The constants a file may import, without those that two files give different values. */
function sharedConstants(texts: readonly string[]): [string, string][] {
  const values = new Map<string, Set<string>>();
  for (const [name, value] of texts.flatMap(constantsOf))
    if (SHARED_NAME.test(name))
      values.set(name, (values.get(name) ?? new Set()).add(value));
  return [...values].flatMap(([name, [value = "", ...others]]) =>
    others.length === 0 ? [[name, value]] : [],
  );
}

function inlined(text: string, constants: ReadonlyMap<string, string>): string {
  let result = text;
  for (let depth = 0; depth < MAX_NESTING; depth += 1)
    result = result.replaceAll(
      INTERPOLATION,
      (whole, name: string) => constants.get(name) ?? whole,
    );
  return result;
}

/** The TypeScript and Vue files of `directory`, tests left out. */
export function sourceFiles(root: string, directory: string): SourceFile[] {
  const files = readdirSync(join(root, directory), {
    recursive: true,
    encoding: "utf8",
  })
    .map((file) => file.replaceAll("\\", "/"))
    .filter(
      (file) =>
        /\.(?:ts|vue)$/u.test(file) &&
        !/(?:^|\/)tests?\/|\.(?:test|spec)\.|\.d\.ts$/u.test(file),
    )
    .toSorted()
    .map((file) => ({
      path: `${directory}/${file}`,
      text: readFileSync(join(root, directory, file), "utf8"),
    }));
  const shared = sharedConstants(files.map(({ text }) => text));
  return files.map(({ path, text }) => {
    const constants = new Map([...shared, ...constantsOf(text)]);
    return {
      path,
      text: inlined(text, constants),
      constants: new Set(
        [...constants.values()].map((value) => inlined(value, constants)),
      ),
    };
  });
}

const KEY_FORMS = [
  String.raw`(?<![\w$.-])\$(?<marked>KEY)(?<rest>\.?\$\{|\.(?![\w-]))?`,
  String.raw`(?<![\w.])\$?t\(\s*(?<call>["'\x60])(?<called>KEY)(?:\k<call>|(?<callRest>\.?\$\{))`,
  String.raw`(?<quote>["'\x60])(?<quoted>KEY)\k<quote>`,
];

/** The start of the messages a `t()` key completed at run time stands for, after `rest`, the `${` or `.${` that cuts it; none for a whole key. */
function startsOfCall(key: string, rest: string | undefined): string[] {
  if (rest === undefined) return [];
  return [rest === "${" ? key : `${key}.`];
}

/** The starts of the messages a key in quotes may stand for: a constant that keys are built on, or a text completed with `_title`. */
function startsOfQuoted(key: string): string[] {
  return key.endsWith("_") ? [key] : [`${key}.`, `${key}_`];
}

/**
 * Every key under one of `namespaces` that `files` name: `$key`, `t("key")`,
 * and `"key"` as a whole string when `isPlainKey` accepts it, because event
 * types and permissions are written the same way.
 * A key completed at run time is only checked up to where it is cut.
 */
export function keysNamed(
  files: readonly SourceFile[],
  namespaces: readonly string[],
  isPlainKey: (text: string) => boolean,
): KeyReference[] {
  if (namespaces.length === 0) return [];
  const roots = namespaces.map((name) => name.replaceAll(".", String.raw`\.`));
  const key = String.raw`(?:${roots.join("|")})(?:\.[\w-]+)+`;
  const reference = new RegExp(
    KEY_FORMS.map((form) => form.replace("KEY", () => key)).join("|"),
    "gu",
  );
  return files.flatMap(({ path, text, constants }) =>
    [...text.matchAll(reference)].flatMap(({ groups = {} }) => {
      const { marked, rest, called, callRest, quoted } = groups;
      if (quoted !== undefined)
        return isPlainKey(quoted)
          ? [{ key: quoted, file: path, starts: startsOfQuoted(quoted) }]
          : [];
      if (marked === undefined)
        return {
          key: called ?? "",
          file: path,
          starts: startsOfCall(called ?? "", callRest),
        };
      const isConstant = constants.has(marked) || constants.has(`$${marked}`);
      if (rest === undefined && !isConstant)
        return { key: marked, file: path, starts: [] };
      return {
        key: marked,
        file: path,
        starts: [rest === "${" ? marked : `${marked}.`],
      };
    }),
  );
}
