import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";

import {
  bin,
  PACKAGE_ROOT,
  put,
  testRepo,
} from "../guardrails/helpers/test-repo.ts";
import type { JsonObject } from "../garden/json.ts";

const LOCALES = "frontend-vue/i18n/locales";
const ENGLISH = `${LOCALES}/mail-en-GB.json`;
const FRENCH = `${LOCALES}/mail-fr-FR.json`;
const PAGE = "src/page.ts";
const VIEW = "frontend-vue/app/View.vue";

const catalog = (mail: JsonObject) => JSON.stringify({ mail }, null, 2);

const FILES = {
  [ENGLISH]: catalog({
    title: "Mail",
    errors: { full: "The box is full" },
    list: { count: "one mail | {count} mails", empty_title: "No mail" },
  }),
  [FRENCH]: catalog({
    title: "Courrier",
    errors: { full: "La boîte est pleine" },
    list: { count: "un message | {count} messages", empty_title: "Rien" },
  }),
  [PAGE]: 'export const page = { title: "$mail.title" };\n',
  [VIEW]: "<script setup>t('mail.list.count')</script>\n",
};

function check(t: TestContext, files: Record<string, string>, config = "") {
  const root = testRepo(t);
  for (const [path, text] of Object.entries({ ...FILES, ...files }))
    put(root, path, text);
  if (config !== "") {
    const module = pathToFileURL(
      join(PACKAGE_ROOT, "src/module-checks/locales.ts"),
    ).href;
    put(
      root,
      "locales.config.mts",
      `import { defineLocaleChecks } from "${module}";\nexport default defineLocaleChecks(${config});\n`,
    );
  }
  const { status, stderr } = bin(root, "check-locales");
  assert.equal(status, stderr === "" ? 0 : 1);
  return stderr;
}

const titles = (english: string, french: string) => ({
  [ENGLISH]: catalog({ title: english }),
  [FRENCH]: catalog({ title: french }),
  [VIEW]: "<script setup>t('mail.title')</script>\n",
});

const both = (change: (text: string) => string) => ({
  [ENGLISH]: change(FILES[ENGLISH] ?? ""),
  [FRENCH]: change(FILES[FRENCH] ?? ""),
});

for (const [name, files] of [
  ["complete catalogs", {}],
  [
    "a key built on constants of the file and of another one",
    {
      "src/module.ts": 'export const MODULE = "$mail";\n',
      [PAGE]:
        "const ERRORS = `${MODULE}.errors`;\nexport const full = `${ERRORS}.full`;\n",
    },
  ],
  [
    "a key completed at run time",
    {
      [PAGE]: "export const text = (name) => `$mail.errors.${name}`;\n",
      [VIEW]:
        "<script setup>const key = 'mail.list.empty'; t(`${key}_title`)</script>\n",
    },
  ],
  [
    "a brace literal that both languages show",
    titles("Write {'{name}'}", "Écrivez {'{name}'}"),
  ],
  [
    "a literal with an escaped quote before its braces",
    titles(String.raw`Write {'\'{name}'}`, String.raw`Écrivez {'\'{name}'}`),
  ],
  [
    "a placeholder beside a literal of the same name",
    titles("Write {'{name}'} for {name}", "Écrivez à {name}"),
  ],
  [
    "placeholders with spaces or a hyphen in their braces",
    titles("Hi { name }, {user-name}", "Salut {name}, { user-name }"),
  ],
  [
    "an event type of the backend and a key only a test names",
    {
      "src/events.ts": 'export const SENT = "mail.sent";\n',
      "src/test/page.ts": 'export const other = "$mail.nope";\n',
    },
  ],
  [
    "a locale group with a toString key",
    {
      [ENGLISH]: catalog({
        title: "Mail",
        list: { count: "one | {count}" },
        nested: { toString: "Show" },
      }),
      [FRENCH]: catalog({
        title: "Courrier",
        list: { count: "un | {count}" },
        nested: { toString: "Afficher" },
      }),
    },
  ],
] as const)
  test(`${name}: passes`, (t) => {
    assert.equal(check(t, files), "");
  });

for (const [name, files, failure] of [
  [
    "a key only English has",
    { [FRENCH]: catalog({ title: "Courrier" }) },
    /fr-FR: "mail\.errors\.full" of en-GB is missing/u,
  ],
  [
    "a key only French has",
    { [ENGLISH]: catalog({ title: "Mail" }) },
    /en-GB: "mail\.errors\.full" of fr-FR is missing/u,
  ],
  [
    "a placeholder French lacks",
    { [FRENCH]: FILES[FRENCH]?.replace("{count}", "des") ?? "" },
    /fr-FR: "mail\.list\.count" has the placeholders/u,
  ],
  [
    "a placeholder French has where English shows a literal",
    titles("Write {'{name}'}", "Écrivez {name}"),
    /fr-FR: "mail\.title" has the placeholders \{name\}, not \{\}/u,
  ],
  [
    "a literal French shows where English has a placeholder",
    titles("Write {name}", "Écrivez {'{name}'}"),
    /fr-FR: "mail\.title" has the placeholders \{\}, not \{name\}/u,
  ],
  [
    "a block written twice",
    {
      [ENGLISH]:
        FILES[ENGLISH]?.replace('"title"', '"errors": {},\n"title"') ?? "",
    },
    /mail-en-GB\.json:5: "mail\.errors" repeats the key of line 3/u,
  ],
  [
    "a number",
    both((text) => text.replace(/"title": "\w+"/u, '"title": 3')),
    /mail-en-GB\.json: "mail\.title" is not a text/u,
  ],
  [
    "an unescaped @",
    both((text) => text.replace(/"title": "\w+"/u, '"title": "me @ home"')),
    /en-GB: "mail\.title" /u,
  ],
  [
    "a space at the end",
    both((text) => text.replace(/"title": "\w+"/u, '"title": "Mail "')),
    /en-GB: "mail\.title" starts or ends with a space/u,
  ],
  [
    "a marked key without message",
    { [PAGE]: 'export const page = "$mail.errors.nope";\n' },
    /fr-FR: src\/page\.ts names "mail\.errors\.nope"/u,
  ],
  [
    "a marked key that is a block of messages",
    { [PAGE]: 'export const page = { title: "$mail.errors" };\n' },
    /en-GB: src\/page\.ts names "mail\.errors"/u,
  ],
  [
    "a quoted key of the front end without message",
    { [VIEW]: "<script setup>const label = 'mail.titl'</script>\n" },
    /View\.vue names "mail\.titl"/u,
  ],
  [
    "a key a t() call completes at run time under a missing block",
    {
      [VIEW]:
        "<script setup>t('mail.title'); t(`mail.nope.${name}`)</script>\n",
    },
    /View\.vue names "mail\.nope"/u,
  ],
  [
    "a backend that names no key",
    { [PAGE]: "export {};\n" },
    /src: names no key/u,
  ],
] as const)
  test(`${name}: fails`, (t) => {
    assert.match(check(t, files), failure);
  });

const CONFIGURED = {
  "src/blocks.ts": 'block("list");\nexport const SENT = "mail.sent";\n',
  ...both((text) =>
    text.replace('"title"', '"note": "Some english words",\n"title"'),
  ),
};

test("the files the config cases read pass without a config", (t) => {
  assert.equal(check(t, CONFIGURED), "");
});

for (const [config, failure] of [
  ['{ namespaces: ["mail.errors", "mail.sends"] }', /under "mail\.sends"/u],
  [
    '{ required: [{ keys: ["mail.errors.full", "mail.errors.lost"], reason: "the API answers it" }] }',
    /"mail\.errors\.lost" has no message: the API answers it/u,
  ],
  [
    '{ keys: [{ in: "src", pattern: /block\\("(\\w+)"\\)/g, keys: (name) => [`mail.${name}.empty_title`, `mail.${name}.name`] }] }',
    /src\/blocks\.ts names "mail\.list\.name"/u,
  ],
  [
    '{ keys: [{ in: "src", pattern: /block\\("(\\w+)"\\)/g, keys: () => [], atLeast: 2 }] }',
    /matches 1 keys, fewer than 2/u,
  ],
  ["{ backendKeys: /^mail\\.sent/ }", /src\/blocks\.ts names "mail\.sent"/u],
  ["{ atLeast: 3 }", /the sources name 2 keys, fewer than 3/u],
  ["{ untranslated: true }", /"mail\.note" is left as in en-GB/u],
  [
    '{ pluralForms: { "fr-FR": 3 } }',
    /fr-FR: "mail\.list\.count" is a plural/u,
  ],
  [
    '{ forbidden: [{ locale: "fr-FR", pattern: /messages/, use: "courriers" }] }',
    /fr-FR: "mail\.list\.count" .*write courriers/u,
  ],
  [
    '{ check: (catalogs) => [`${catalogs.get("fr-FR").get("mail.title")} is short`] }',
    /^Courrier is short$/mu,
  ],
] as const)
  test(`the config ${config} fails`, (t) => {
    assert.match(check(t, CONFIGURED, config), failure);
  });

test("notKeys leaves out a string of the front end that is no key", (t) => {
  const files = {
    [VIEW]: "<script>can('mail.read'); t('mail.title')</script>",
  };
  assert.match(check(t, files), /names "mail\.read"/u);
  assert.equal(check(t, files, "{ notKeys: /^mail\\.read$/ }"), "");
});

test("a pipe shown as a literal is no plural, where a check that splits the message on every pipe counts two forms", (t) => {
  assert.equal(
    check(
      t,
      titles("A {'|'} B", "A {'|'} B"),
      '{ pluralForms: { "fr-FR": 3 } }',
    ),
    "",
  );
});

test("required keys given as an iterator are checked in every locale, where a check that iterates them once per locale reads them for the first locale only", (t) => {
  const failures = check(
    t,
    {},
    '{ required: [{ keys: new Map([["mail.title", 1], ["mail.errors.lost", 1]]).keys(), reason: "the API answers it" }] }',
  );
  assert.match(failures, /en-GB: "mail\.errors\.lost" has no message/u);
  assert.match(failures, /fr-FR: "mail\.errors\.lost" has no message/u);
});
