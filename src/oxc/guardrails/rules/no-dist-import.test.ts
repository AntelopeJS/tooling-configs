import { RuleTester } from "oxlint/plugins-dev";

import { noDistImportRule } from "./no-dist-import.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});
const dist = { messageId: "dist" };

tester.run("antelopejs/no-dist-import", noDistImportRule, {
  valid: [
    {
      name: "a published subpath",
      code: 'import { JWTHandler } from "@antelopejs/auth-jwt/jwt";',
    },
    {
      name: "a subpath that only starts like dist: fails one that matches a prefix",
      code: 'import { spread } from "@antelopejs/stats/distribution";',
    },
    {
      name: "dms@ce89d63 packages/interface-dms/tests/verified-request-identity.test.mjs the build of the package itself: fails one that refuses every dist",
      code: 'import * as auth from "../dist/auth/index.js";',
    },
    {
      name: "a package of another scope",
      code: 'import { parse } from "@vue/compiler-sfc/dist/compiler-sfc.js";',
    },
    {
      name: "dms@ce89d63 packages/dms/scripts/docs-playground.mjs:15 the path of a command, which loads no module: fails one that matches any string",
      code: 'const frontendCli = require.resolve("@antelopejs/dms-frontend/dist/index.js");',
    },
  ],
  invalid: [
    {
      name: "auth-oidc@da52d7a src/test/benchmark.ts:8",
      code: 'import { JWTHandler } from "@antelopejs/auth-jwt/dist/jwt";',
      errors: [{ ...dist, data: { name: "@antelopejs/auth-jwt" } }],
    },
    {
      name: "event-store-database@d5b0b71 src/test/helpers/postgres.ts:2",
      code: 'import { WaitForAllIndexes } from "@antelopejs/postgres/dist/implementations/database/schema";',
      errors: [dist],
    },
    {
      name: "dms-saas@38ad94d packages/dms-saas/test/private-admission.test.ts:24 the same files by path: fails one that reads package specifiers alone",
      code: 'import { signup } from "../node_modules/@antelopejs/dms/dist/routes/auth/signup";',
      errors: [{ ...dist, data: { name: "@antelopejs/dms" } }],
    },
    {
      name: "every other way to load a module: fails one that reads import declarations alone",
      code: 'export * from "@antelopejs/dms/dist/a"; export { b } from "@antelopejs/dms/dist/b"; import c = require("@antelopejs/dms/dist/c"); void import("@antelopejs/dms/dist/d"); require("@antelopejs/dms/dist/e"); type F = import("@antelopejs/dms/dist/f").F;',
      errors: 6,
    },
    {
      name: "a type, which breaks when the build moves the file as a value does",
      code: 'import type { Query } from "@antelopejs/mongodb/dist/implementations/database/query.js";',
      errors: [dist],
    },
  ],
});
