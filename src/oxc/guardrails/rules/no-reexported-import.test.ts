import { RuleTester } from "oxlint/plugins-dev";

import { noReexportedImportRule } from "./no-reexported-import.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});
const imported = { messageId: "imported" };
const interfacePackage = { messageId: "interfacePackage" };

tester.run("antelopejs/no-reexported-import", noReexportedImportRule, {
  valid: [
    {
      name: "a barrel, which exists to re-export: fails one that reads the statements alone",
      filename: "src/utils/index.ts",
      code: 'import { SAAS_MODULE_ID } from "./definitions"; export { SAAS_MODULE_ID }; export * from "@antelopejs/interface-dms/utils/internal/time";',
    },
    {
      name: "cloud@d734c6d src/pricing/reads/scope.ts:27 a name the file also reads: fails one that reports every alias of an import",
      code: 'import { MODE_ALL } from "../../db"; export const WORKSPACE_USAGE_SCOPE = MODE_ALL; export const isAll = (scope: string) => scope === MODE_ALL;',
    },
    {
      name: "cloud@d734c6d src/deployment/deploy-progress.ts:84 an alias with a wider type: fails one that ignores the annotation",
      code: 'import { SETTLED_DEPLOYMENT_STATUSES } from "../db"; const TERMINAL_STATUSES: readonly string[] = SETTLED_DEPLOYMENT_STATUSES; export const isTerminal = (status: string) => TERMINAL_STATUSES.includes(status);',
    },
    {
      name: "dms@ce89d63 src/mockup/sketch-css.ts:23 a destructured import: fails one that reads the initializer alone",
      code: 'import { cssTokenizer } from "./sketch-tokens"; const { tokenize, TokenType } = cssTokenizer; tokenize(TokenType);',
    },
    {
      name: "cloud@d734c6d src/npm-registries/service.ts:65 the first value of a variable that changes: fails one that takes `let` for an alias",
      code: 'import { openBaoNpmRegistryBackend } from "./backend"; let backend = openBaoNpmRegistryBackend; export const use = (next: typeof backend) => { backend = next; };',
    },
    {
      name: "a generic type given its argument: fails one that reads the referenced name alone",
      code: 'import type { Row } from "./rows"; export type OrderRow = Row<"order">;',
    },
    {
      name: "an alias inside a function, which captures no module name",
      code: 'import { LIMIT } from "./limits"; export function read() { const limit = LIMIT; return limit; }',
    },
    {
      name: "dms@ce89d63 src/implementations/dms-base/table-view.ts:564 a member of a namespace, which no `export … from` can declare: fails one that takes any exported const for module level",
      code: 'import { publishTableViewMutation } from "./presence"; export namespace internal { export const PublishMutation = publishTableViewMutation; }',
    },
    {
      name: "a local name that shadows the import: fails one that matches names",
      code: 'import { size } from "./size"; size(); { const size = 2; const other = size; void other; }',
    },
    'export { atomKey } from "./atomKey";',
    'import { helper } from "./helper"; const helpers = { helper }; export { helpers };',
    'import "./register"; import unused from "./unused";',
    'import { GetAiConfig } from "@antelopejs/interface-dms/ai"; export const read = () => GetAiConfig();',
  ],
  invalid: [
    {
      name: "dms-saas@38ad94d src/pages/module.ts an import exported in a list",
      code: 'import { SAAS_MODULE_ID } from "./definitions"; export { SAAS_MODULE_ID };',
      errors: [
        {
          ...imported,
          data: { name: "SAAS_MODULE_ID", source: "./definitions" },
        },
      ],
    },
    {
      name: "dms@ce89d63 src/implementations/dms/page.ts:36 a class exported as a value and as a type: fails one that accepts a second use of any kind",
      code: 'import { DMSController as PageDMSController } from "./page/controller"; export const DMSController = PageDMSController; export type DMSController = PageDMSController;',
      errors: [imported],
    },
    {
      name: "cloud@d734c6d src/infra/app-values/chart.ts:5 a default import given a name",
      code: 'import schema from "./schema.json"; export const appValuesSchema = schema;',
      errors: [imported],
    },
    {
      name: "cloud@d734c6d src/test/unit/pricing/fold.test.ts:27 a local alias: fails one that reads exports alone",
      code: 'import { MICRO_UNITS_PER_CURRENCY_UNIT } from "../../../pricing"; const EUR = MICRO_UNITS_PER_CURRENCY_UNIT; export const price = 2 * EUR;',
      errors: [imported],
    },
    {
      name: "cloud@d734c6d src/dms-projects/contract.ts:12 a local type alias",
      code: 'import type { DevelopmentAvailability } from "../settings"; type DmsStarterAvailability = DevelopmentAvailability; export const read = (value: DmsStarterAvailability) => value;',
      errors: [imported],
    },
    {
      name: "an import exported as the default",
      code: 'import { config } from "./config"; export default config;',
      errors: [imported],
    },
    {
      name: "dms-saas@38ad94d src/data-api/platformOwner/hidden-filter.ts:5 a file that forwards an interface package",
      code: 'export * from "@antelopejs/interface-dms-saas/hidden-filter";',
      errors: [
        {
          ...interfacePackage,
          data: { source: "@antelopejs/interface-dms-saas/hidden-filter" },
        },
      ],
    },
    {
      name: "dms-media@5931a67 src/types.ts types of an interface package",
      code: 'export type { AclEntry, AclRight } from "@antelopejs/interface-dms-media";',
      errors: [interfacePackage],
    },
    {
      name: "dms-assistant@35c84d7 src/dms-ai.ts:15 an interface type the file also reads: fails one that asks for no other use",
      code: 'import type { MemberAiState } from "@antelopejs/interface-dms/ai"; export type { MemberAiState }; export interface Port { read(): MemberAiState }',
      errors: [interfacePackage],
    },
    {
      name: "a file whose name only ends in index: fails one that matches the end of the path",
      filename: "src/reindex.ts",
      code: 'export * from "@antelopejs/interface-dms/ai";',
      errors: [interfacePackage],
    },
  ],
});
