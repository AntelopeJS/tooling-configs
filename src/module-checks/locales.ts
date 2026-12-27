import { baseCompile } from "@intlify/message-compiler";
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  readCatalogs,
  type Catalog,
  type Catalogs,
} from "./locale-catalogs.ts";
import {
  keysNamed,
  sourceFiles,
  type KeyReference,
  type SourceFile,
} from "./locale-keys.ts";

export {
  duplicateKeysIn,
  type Catalog,
  type Catalogs,
  type DuplicateKey,
} from "./locale-catalogs.ts";

/** Keys a source names in a way of its own, such as the argument of a helper that builds the key. */
export interface KeyPattern {
  /** The directory whose sources are read, from the module root. */
  in: string;
  /** Matches each use, with the `g` flag. A template reads as the text it makes, its constants written out. */
  pattern: RegExp;
  /** The keys a use needs, from what the first group of `pattern` captured. */
  keys: (captured: string) => readonly string[];
  /** The fewest different texts `pattern` captures, so a pattern that stops matching fails. Defaults to 1. */
  atLeast?: number;
}

/** Keys that must have a message for a reason no source shows, such as a value of an enum the backend sends. */
export interface RequiredKeys {
  keys: Iterable<string>;
  /** Why each key needs a message, printed in the failure. */
  reason: string;
}

/** Words a language never uses. */
export interface ForbiddenWords {
  locale: string;
  pattern: RegExp;
  /** What to write instead. */
  use: string;
}

/** What `locales.config.mts` adds to the checks every module gets. */
export interface LocaleChecks {
  /** The fewest times the sources name a key, repeats included. Defaults to 1. */
  atLeast?: number;
  /** The strings of the backend that are keys without the `$`, such as `/^my_module\.errors\./`. None by default. */
  backendKeys?: RegExp;
  /** The strings of the frontend that look like a key and are none, such as permission ids. */
  notKeys?: RegExp;
  /** Keys that must hold messages, such as `dms_mailing.templates`. */
  namespaces?: readonly string[];
  keys?: readonly KeyPattern[];
  required?: readonly RequiredKeys[];
  /** Fails a text of several words that a translation leaves as in the source. Defaults to false. */
  untranslated?: boolean;
  /** The number of forms every plural of a locale has, such as `{ "fr-FR": 3 }`. */
  pluralForms?: Readonly<Record<string, number>>;
  forbidden?: readonly ForbiddenWords[];
  /** The module's own invariants: returns one line per failure. */
  check?: (catalogs: Catalogs) => Iterable<string>;
}

/** Types the default export of `locales.config.mts`. */
export function defineLocaleChecks(checks: LocaleChecks): LocaleChecks {
  return checks;
}

const LOCALES = "frontend-vue/i18n/locales";
const SOURCE_LOCALE = "en-GB";
const BACKEND = "src";
const FRONTEND = "frontend-vue/app";

/** A named placeholder as vue-i18n reads it, spaces and hyphens included, such as `{ name }` or `{user-name}`. */
const PLACEHOLDER = /\{\s*(?<name>[\w$-]+)\s*\}/gu;
/** Text that vue-i18n shows as written, such as `{'@'}` or `{'{name}'}`. */
const LITERAL = /\{\s*'(?:[^'\\]|\\.)*'\s*\}/gu;
/** What a translation keeps as it is: a placeholder or a path. */
const KEPT = /\{[^}]*\}|\S*\/\S*/gu;
const WORD = /\p{L}[\p{L}\w-]+/gu;

function placeholders(message: string): string {
  const names = [...message.replaceAll(LITERAL, "").matchAll(PLACEHOLDER)].map(
    ({ groups }) => groups?.name,
  );
  return [...new Set(names)].toSorted().join(", ");
}

/** What keeps vue-i18n from showing `message` as written, undefined when nothing does. */
function messageDefect(message: string): string | undefined {
  const errors: string[] = [];
  baseCompile(message, { onError: (error) => errors.push(error.message) });
  if (errors.length > 0) return `does not compile: ${errors.join(", ")}`;
  const text = message.replaceAll(LITERAL, "").replaceAll(PLACEHOLDER, "");
  if (/[{}@]/u.test(text)) return "has a stray brace or an unescaped @";
  return message.trim() === message ? undefined : "starts or ends with a space";
}

function messageFailures(
  locale: string,
  catalog: Catalog,
  { pluralForms = {}, forbidden = [] }: LocaleChecks,
): string[] {
  const forms = new Map(Object.entries(pluralForms)).get(locale);
  const words = forbidden.filter((entry) => entry.locale === locale);
  return [...catalog].flatMap(([key, message]) => {
    const failures = words
      .filter(({ pattern }) => message.search(pattern) !== -1)
      .map(({ pattern, use }) => `matches ${pattern}; write ${use}`);
    const error = messageDefect(message);
    if (error !== undefined) failures.push(error);
    const shown = message.replaceAll(LITERAL, "");
    if (
      forms !== undefined &&
      shown.includes("|") &&
      shown.split("|").length !== forms
    )
      failures.push(`is a plural without ${forms} forms`);
    return failures.map((failure) => `${locale}: "${key}" ${failure}`);
  });
}

function translationFailures(
  messages: Catalog,
  [locale, translated]: readonly [string, Catalog],
  untranslated: boolean,
): string[] {
  const extra = [...translated.keys()]
    .filter((key) => !messages.has(key))
    .map((key) => `${SOURCE_LOCALE}: "${key}" of ${locale} is missing`);
  const failures = [...messages].flatMap(([key, message]) => {
    const translation = translated.get(key);
    if (translation === undefined)
      return [`${locale}: "${key}" of ${SOURCE_LOCALE} is missing`];
    if (placeholders(translation) !== placeholders(message))
      return [
        `${locale}: "${key}" has the placeholders {${placeholders(translation)}}, not {${placeholders(message)}} as in ${SOURCE_LOCALE}`,
      ];
    const words = message.replaceAll(KEPT, " ").match(WORD) ?? [];
    return untranslated && words.length > 1 && translation === message
      ? [`${locale}: "${key}" is left as in ${SOURCE_LOCALE}: ${message}`]
      : [];
  });
  return [...extra, ...failures];
}

function hasStart(catalog: Catalog, starts: readonly string[]): boolean {
  return starts.some((start) =>
    [...catalog.keys()].some((key) => key.startsWith(start)),
  );
}

/** The longest path every key of `catalog` starts with, such as `page.marketing`, or each top-level name when they share none. */
function namespacesOf(catalog: Catalog): string[] {
  const parents = [...catalog.keys()].map((key) => key.split(".").slice(0, -1));
  const [first = []] = parents;
  const length = first.findIndex((name, index) =>
    parents.some((path) => path[index] !== name),
  );
  const common = first.slice(0, length === -1 ? first.length : length);
  return common.length > 0
    ? [common.join(".")]
    : [...new Set(parents.flatMap(([name]) => name ?? []))];
}

function patternReferences(
  { in: directory, pattern, keys, atLeast = 1 }: KeyPattern,
  files: readonly SourceFile[],
) {
  const uses = files.flatMap(({ path, text }) =>
    [...text.matchAll(pattern)].map(([, captured = ""]) => ({
      captured,
      file: path,
    })),
  );
  const count = new Set(uses.map(({ captured }) => captured)).size;
  return {
    references: uses.flatMap(({ captured, file }): KeyReference[] =>
      keys(captured).map((key) => ({ key, file, starts: [] })),
    ),
    failures:
      count < atLeast
        ? [
            `${directory}: ${pattern} matches ${count} keys, fewer than ${atLeast}`,
          ]
        : [],
  };
}

/** The keys the sources name that a catalog lacks. */
function sourceFailures(
  root: string,
  catalogs: Catalogs,
  namespaces: readonly string[],
  checks: LocaleChecks,
): string[] {
  const { atLeast = 1, backendKeys, notKeys } = checks;
  const failures: string[] = [];
  const named = [BACKEND, FRONTEND].flatMap((directory) => {
    if (!existsSync(join(root, directory))) return [];
    const found = keysNamed(sourceFiles(root, directory), namespaces, (text) =>
      directory === BACKEND
        ? backendKeys !== undefined && text.search(backendKeys) !== -1
        : notKeys === undefined || text.search(notKeys) === -1,
    );
    if (found.length === 0) failures.push(`${directory}: names no key`);
    return found;
  });
  const patterns = (checks.keys ?? []).map((pattern) =>
    patternReferences(pattern, sourceFiles(root, pattern.in)),
  );
  failures.push(...patterns.flatMap((pattern) => pattern.failures));
  if (named.length < atLeast)
    failures.push(
      `the sources name ${named.length} keys, fewer than ${atLeast}`,
    );
  const references = [
    ...named,
    ...patterns.flatMap((pattern) => pattern.references),
  ];
  for (const [locale, catalog] of catalogs)
    for (const { key, file, starts } of references)
      if (!catalog.has(key) && !hasStart(catalog, starts))
        failures.push(
          `${locale}: ${file} names "${key}", which has no message`,
        );
  return failures;
}

/** Checks the locale catalogs of the module at `root`, and returns each failure. */
export function checkLocales(root: string, checks: LocaleChecks): string[] {
  const { catalogs, failures } = readCatalogs(join(root, LOCALES));
  const messages = catalogs.get(SOURCE_LOCALE);
  if (messages === undefined)
    return [...failures, `${LOCALES}: no <name>-${SOURCE_LOCALE}.json file`];
  const translations = [...catalogs].filter(
    ([locale]) => locale !== SOURCE_LOCALE,
  );
  if (translations.length === 0)
    failures.push(`${LOCALES}: no language beside ${SOURCE_LOCALE}`);
  for (const translation of translations)
    failures.push(
      ...translationFailures(
        messages,
        translation,
        checks.untranslated ?? false,
      ),
    );
  const required = (checks.required ?? []).map(({ keys, reason }) => ({
    keys: [...keys],
    reason,
  }));
  for (const [locale, catalog] of catalogs) {
    failures.push(...messageFailures(locale, catalog, checks));
    for (const namespace of checks.namespaces ?? [])
      if (!hasStart(catalog, [`${namespace}.`]))
        failures.push(`${locale}: no message under "${namespace}"`);
    for (const { keys, reason } of required)
      for (const key of keys)
        if (!catalog.get(key))
          failures.push(`${locale}: "${key}" has no message: ${reason}`);
  }
  failures.push(
    ...sourceFailures(root, catalogs, namespacesOf(messages), checks),
    ...(checks.check?.(catalogs) ?? []),
  );
  return [...new Set(failures)];
}
