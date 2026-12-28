import { RuleTester } from "oxlint/plugins-dev";

import { typedCwd } from "../../helpers/typed-cwd.ts";
import { noReadThenInsertRule } from "./no-read-then-insert.ts";

const HELPERS = `export async function nestedOnce(t, row) {
  try {
    try {
      await t.insert(row);
    } catch (error) {
      log(error);
      throw error;
    }
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}
export async function recheckOnce(t, row) {
  await t.insert(row).catch((error) =>
    isDuplicateKey(error) ? undefined : Promise.reject(error),
  );
}
export async function rawOnce(t, row) {
  try {
    await t.table.insert(row);
  } catch (error) {
    if (!(await t.get(row._id))) throw error;
  }
}
export async function rejectArrow(t, row) {
  await t.insert(row).catch((error) => Promise.reject(error));
}
export async function rejectReturn(t, row) {
  try {
    await t.insert(row);
  } catch (error) {
    log(isDuplicateKey(error));
    return Promise.reject(error);
  }
}
export async function rejectNamed(t, row) {
  await t.insert(row).catch(fail);
}
export async function otherTable(t, row) {
  try {
    await t.insert(row);
  } catch (error) {
    if (!(await audit.get(row._id))) throw error;
  }
}
export async function bound(this: void, t, row) {
  await t.insert(row);
}`;

const tester = new RuleTester({
  cwd: typedCwd({
    "pnpm-workspace.yaml": "packages: []\n",
    "rows.ts": HELPERS,
  }),
  languageOptions: { parserOptions: { lang: "ts" } },
});

const seed = (helper: string) => `import { ${helper} } from "./rows";
export async function seed(t, row) {
  if (await t.get(row._id)) return;
  await ${helper}(t, row);
}`;
const errors = [{ messageId: "readThenCalledInsert" }];

tester.run(
  "antelopejs/no-read-then-insert in an imported helper",
  noReadThenInsertRule,
  {
    valid: [
      {
        name: "an outer catch tolerates what the inner one rethrows, where a rule that stops at the nearest catch reports",
        code: seed("nestedOnce"),
      },
      {
        name: "an arrow handler that rejects only what is no duplicate, where a rule that takes any Promise.reject for a rethrow reports",
        code: seed("recheckOnce"),
      },
      {
        name: "a read-back through the model of the raw table, where a rule that compares receivers by equality alone reports",
        code: seed("rawOnce"),
      },
    ],
    invalid: [
      {
        name: "an arrow handler that always rejects, where a rule that looks for `throw` alone passes it",
        code: seed("rejectArrow"),
        errors,
      },
      {
        name: "a catch that returns a rejection, where a rule that counts any `return` as an end passes it",
        code: seed("rejectReturn"),
        errors,
      },
      {
        name: "a handler passed by a name that says nothing of duplicates, where a rule that finds no `throw` in it passes it",
        code: seed("rejectNamed"),
        errors,
      },
      {
        name: "a read-back of another table, where a rule that takes any read for one passes it",
        code: seed("otherTable"),
        errors,
      },
      {
        name: "a declared `this`, where a rule that counts it as a parameter takes the row for the table",
        code: seed("bound"),
        errors,
      },
    ],
  },
);
