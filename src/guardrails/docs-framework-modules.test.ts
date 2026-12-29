import assert from "node:assert/strict";
import test from "node:test";

import {
  FRAMEWORK_MODULES_END,
  FRAMEWORK_MODULES_START,
  frameworkModulesBlock,
} from "./docs-framework-modules.ts";
import { syncRepository } from "./sync.ts";
import { formatCheck, read, repoWithReadme } from "./helpers/test-repo.ts";

const EMAIL_TABLE = `| Area         | Contracts                                                                                                                                                                                                                                                                                                                                                                                                                  | Providers                                                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API          | [\`interface-api\`](https://github.com/AntelopeJS/interface-api) · [\`interface-api-util\`](https://github.com/AntelopeJS/interface-api-util) · [\`interface-data-api\`](https://github.com/AntelopeJS/interface-data-api)                                                                                                                                                                                                       | [\`api\`](https://github.com/AntelopeJS/api)                                                                                                                                                                                                          |
| Auth         | [\`interface-auth\`](https://github.com/AntelopeJS/interface-auth)                                                                                                                                                                                                                                                                                                                                                           | [\`auth-jwt\`](https://github.com/AntelopeJS/auth-jwt)                                                                                                                                                                                                |
| Database     | [\`interface-database\`](https://github.com/AntelopeJS/interface-database) · [\`interface-database-decorators\`](https://github.com/AntelopeJS/interface-database-decorators) · [\`interface-database-catalog\`](https://github.com/AntelopeJS/interface-database-catalog) · [\`interface-mongodb\`](https://github.com/AntelopeJS/interface-mongodb) · [\`interface-rethinkdb\`](https://github.com/AntelopeJS/interface-rethinkdb) | [\`postgres\`](https://github.com/AntelopeJS/postgres) · [\`mysql\`](https://github.com/AntelopeJS/mysql) · [\`mongodb\`](https://github.com/AntelopeJS/mongodb) · [\`rethinkdb\`](https://github.com/AntelopeJS/rethinkdb)                                 |
| Event store  | [\`interface-event-store\`](https://github.com/AntelopeJS/interface-event-store)                                                                                                                                                                                                                                                                                                                                             | [\`event-store-database\`](https://github.com/AntelopeJS/event-store-database) · [\`clickhouse\`](https://github.com/AntelopeJS/clickhouse)                                                                                                             |
| Redis        | [\`interface-redis\`](https://github.com/AntelopeJS/interface-redis) · [\`interface-redis-scheduler\`](https://github.com/AntelopeJS/interface-redis-scheduler)                                                                                                                                                                                                                                                                | [\`redis\`](https://github.com/AntelopeJS/redis)                                                                                                                                                                                                      |
| Email        | **\`interface-email\`**                                                                                                                                                                                                                                                                                                                                                                                                      | [\`nodemailer\`](https://github.com/AntelopeJS/nodemailer) · [\`brevo\`](https://github.com/AntelopeJS/brevo)                                                                                                                                           |
| File storage | [\`interface-file-storage\`](https://github.com/AntelopeJS/interface-file-storage)                                                                                                                                                                                                                                                                                                                                           | [\`file-storage-local\`](https://github.com/AntelopeJS/file-storage-local) · [\`file-storage-s3\`](https://github.com/AntelopeJS/file-storage-s3)                                                                                                       |
| Payments     | [\`interface-payment\`](https://github.com/AntelopeJS/interface-payment) · [\`interface-subscriptions\`](https://github.com/AntelopeJS/interface-subscriptions) · [\`interface-stripe\`](https://github.com/AntelopeJS/interface-stripe)                                                                                                                                                                                         | [\`stripe\`](https://github.com/AntelopeJS/stripe) · [\`mollie\`](https://github.com/AntelopeJS/mollie) · [\`checkout-com\`](https://github.com/AntelopeJS/checkout-com) · [\`payment-subscriptions\`](https://github.com/AntelopeJS/payment-subscriptions) |`;

const EMAIL_BLOCK = `${FRAMEWORK_MODULES_START}\n\n${EMAIL_TABLE}\n\n${FRAMEWORK_MODULES_END}\n`;

const STALE = `${FRAMEWORK_MODULES_START}

| Area | Contracts | Providers |
| ---- | --------- | --------- |
| Old  | removed   | removed   |

${FRAMEWORK_MODULES_END}
`;

test("the block is the approved framework table with the README's own repository in bold, and oxfmt leaves it as is", (t) => {
  assert.equal(frameworkModulesBlock("interface-email"), EMAIL_BLOCK);
  const root = repoWithReadme(
    t,
    `# Example\n\n${EMAIL_BLOCK}`,
    "@antelopejs/interface-email",
  );
  const check = formatCheck(root, ["README.md"]);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("a stale block is drift that sync rewrites in place for the package's own repository, keeping the text around it", (t) => {
  const root = repoWithReadme(
    t,
    `# Example\n\n## Part of AntelopeJS\n\nIntro.\n\n${STALE}\n## License\n\nApache-2.0.\n`,
    "@antelopejs/interface-email",
  );
  const before = read(root, "README.md");
  const check = syncRepository(root, { check: true });
  assert.deepEqual(check.errors, []);
  assert.ok(check.paths.includes("README.md"));
  assert.equal(read(root, "README.md"), before);
  assert.deepEqual(syncRepository(root).errors, []);
  assert.equal(
    read(root, "README.md"),
    `# Example\n\n## Part of AntelopeJS\n\nIntro.\n\n${EMAIL_BLOCK}\n## License\n\nApache-2.0.\n`,
  );
  assert.deepEqual(syncRepository(root, { check: true }).paths, []);
});

test("a provider README bolds its own repository and links every other one", (t) => {
  const root = repoWithReadme(t, `# Example\n\n${STALE}`, "@antelopejs/mysql");
  assert.deepEqual(syncRepository(root).errors, []);
  const readme = read(root, "README.md");
  assert.match(
    readme,
    /\| \[`postgres`\]\(https:\/\/github\.com\/AntelopeJS\/postgres\) · \*\*`mysql`\*\* · \[`mongodb`\]/,
  );
  assert.match(
    readme,
    /\[`interface-email`\]\(https:\/\/github\.com\/AntelopeJS\/interface-email\)/,
  );
  assert.doesNotMatch(readme, /\*\*`interface-email`\*\*/);
});

test("a package outside the table gets the table with no repository in bold", (t) => {
  const root = repoWithReadme(
    t,
    `# Example\n\n${STALE}`,
    "@antelopejs/interface-core",
  );
  assert.deepEqual(syncRepository(root).errors, []);
  assert.doesNotMatch(read(root, "README.md"), /\*\*/);
  assert.equal(
    read(root, "README.md"),
    `# Example\n\n${frameworkModulesBlock(undefined)}`,
  );
});
