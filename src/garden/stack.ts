const FRAMEWORK = new Set(["antelopejs", "tooling-configs", "dms"]);
const MODULES = new Set([
  "adyen",
  "api",
  "auth-jwt",
  "auth-oidc",
  "brevo",
  "brevo-private",
  "cdn",
  "checkout-com",
  "clickhouse",
  "event-store-database",
  "mailchimp",
  "mollie",
  "mongodb",
  "mqtt",
  "mysql",
  "nodemailer",
  "payment-subscriptions",
  "paypal",
  "postgres",
  "postmark",
  "redis",
  "resend",
  "rethinkdb",
  "sendgrid",
  "ses",
  "stripe",
]);
const FAMILIES = ["interface-", "file-storage-", "template-", "dms-"] as const;
const RETIRED = new Set(["dms-builder"]);

/** Whether a repository belongs to the framework and DMS stack, whose clones must keep LF line endings: the framework, its interfaces, modules and templates, and the DMS repositories. */
export function isStackRepo(name: string): boolean {
  if (RETIRED.has(name)) return false;
  return (
    FRAMEWORK.has(name) ||
    MODULES.has(name) ||
    FAMILIES.some((prefix) => name.startsWith(prefix))
  );
}
