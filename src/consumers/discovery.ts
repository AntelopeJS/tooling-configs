import { ciProfile, INTEGRATION_BRANCHES } from "../guardrails/ci-profile.ts";
import { runCommand } from "../guardrails/run-command.ts";
import { parseManifest, RUN_ENV } from "./install.ts";
import {
  child,
  children,
  type JsonValue,
  list,
  object,
  optChild,
  optStr,
  parseJson,
  str,
} from "../garden/json.ts";

/** The name of this package, which every consumer depends on. */
export const PACKAGE = "@antelopejs/tooling-configs";
/** The GitHub organization of the consumers. */
export const ORG = "AntelopeJS";

const BLOB = "{ ... on Blob { text } }";
/**
 * One variable and one manifest per integration branch, both named by {@link manifestAlias}. The query holds no `"`,
 * which cmd.exe cannot pass to gh on Windows.
 */
const INTEGRATION_VARIABLES = INTEGRATION_BRANCHES.map(
  (branch) => `, $${manifestAlias(branch)}: String!`,
).join("");
const INTEGRATION_MANIFESTS = INTEGRATION_BRANCHES.map(
  (branch) =>
    `${manifestAlias(branch)}: object(expression: $${manifestAlias(branch)}) ${BLOB}`,
).join(" ");
const QUERY = `query($endCursor: String, $org: String!, $manifest: String!${INTEGRATION_VARIABLES}) { organization(login: $org) { repositories(first: 100, after: $endCursor, isArchived: false) { pageInfo { hasNextPage endCursor } nodes { name packageJson: object(expression: $manifest) ${BLOB} ${INTEGRATION_MANIFESTS} } } } }`;

function manifestAlias(branch: string): string {
  return `packageJson${INTEGRATION_BRANCHES.indexOf(branch)}`;
}

function dependsOnPackage(manifest: Record<string, JsonValue>): boolean {
  return ["dependencies", "devDependencies", "peerDependencies"].some((key) => {
    const group = optChild(manifest, key);
    return group !== undefined && Object.hasOwn(group, PACKAGE);
  });
}

/** The manifest of the repo in `node` under `alias`, empty when it has none there. */
function nodeManifest(
  node: Record<string, JsonValue>,
  alias: string,
): Record<string, JsonValue> {
  return parseManifest(optStr(optChild(node, alias) ?? {}, "text"));
}

/**
 * The repos in the pages of the org query that depend on the package and have a `lint` script, sorted by name, each
 * read on the integration branch of its CI profile when it has one, else on its default branch. The package's own repo
 * is left out. Throws when none is left, so a run that checked nothing never looks clean.
 */
export function parseConsumers(pages: JsonValue): string[] {
  const consumers = list(pages, "pages").flatMap((page) => {
    const repositories = child(
      child(child(object(page, "page"), "data"), "organization"),
      "repositories",
    );
    return children(repositories, "nodes").flatMap((node) => {
      const onDefault = nodeManifest(node, "packageJson");
      const branch = ciProfile(optStr(onDefault, "name")).integrationBranch;
      const manifest =
        branch === undefined
          ? onDefault
          : nodeManifest(node, manifestAlias(branch));
      const lint = optStr(optChild(manifest, "scripts") ?? {}, "lint");
      if (lint === undefined || !dependsOnPackage(manifest)) return [];
      if (optStr(manifest, "name") === PACKAGE) return [];
      return [str(node, "name")];
    });
  });
  if (!consumers.length)
    throw new Error(
      `No repo of ${ORG} depends on ${PACKAGE} and has a lint script.`,
    );
  return consumers.toSorted((a, b) => a.localeCompare(b));
}

/** Every consumer of the org, found with one paginated GraphQL query through `gh`, as {@link parseConsumers} reads it. */
export async function discoverConsumers(): Promise<string[]> {
  const result = await runCommand(
    "gh",
    [
      "api",
      "graphql",
      "--paginate",
      "--slurp",
      "-f",
      `query=${QUERY}`,
      "-f",
      `org=${ORG}`,
      "-f",
      "manifest=HEAD:package.json",
      ...INTEGRATION_BRANCHES.flatMap((branch) => [
        "-f",
        `${manifestAlias(branch)}=${branch}:package.json`,
      ]),
    ],
    { cwd: process.cwd(), env: { ...process.env, ...RUN_ENV } },
  );
  if (result.status !== 0)
    throw new Error(`gh api graphql failed:\n${result.output}`);
  return parseConsumers(parseJson(result.stdout));
}
