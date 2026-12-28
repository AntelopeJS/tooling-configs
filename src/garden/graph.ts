import type { Graphql } from "./api.ts";
import { closedPull, type ClosedPull } from "./decode.ts";
import {
  child,
  children,
  flag,
  num,
  object,
  optChild,
  optStr,
  time,
  type JsonObject,
  type JsonValue,
} from "./json.ts";

/** Files one {@link filesQuery} reads. */
const FILES_PER_QUERY = 50;
/** Branches one {@link branchesQuery} reads. */
const BRANCHES_PER_QUERY = 40;
/** Repositories one {@link renovateQuery} searches. */
const SEARCHES_PER_QUERY = 50;

/** When the newest commit of a ref that touched a path was committed. */
const LAST_CHANGE = `query GardenLastChange($owner: String!, $name: String!, $ref: String!, $path: String!) {
  repository(owner: $owner, name: $name) {
    object(expression: $ref) {
      ... on Commit { history(first: 1, path: $path) { nodes { committedDate } } }
    }
  }
}`;

/** Whether merged head branches are deleted, and what the token may do on the repository. */
const MERGE_SETTINGS = `query GardenMergeSettings($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { deleteBranchOnMerge viewerPermission }
}`;

function indexes(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

/** Reads `count` blobs, the alias `f<i>` answering the expression `$e<i>` (`<ref>:<path>`). */
function filesQuery(count: number): string {
  const variables = indexes(count).map((index) => `$e${index}: String!`);
  const fields = indexes(count).map(
    (index) =>
      `f${index}: object(expression: $e${index}) { ... on Blob { text isTruncated } }`,
  );
  return `query GardenFiles($owner: String!, $name: String!, ${variables.join(", ")}) {
  repository(owner: $owner, name: $name) {
    ${fields.join("\n    ")}
  }
}`;
}

/** Runs `count` searches: the alias `r<i>` counts the issues and pull requests the search `$q<i>` finds. */
function renovateQuery(count: number): string {
  const variables = indexes(count).map((index) => `$q${index}: String!`);
  const fields = indexes(count).map(
    (index) =>
      `r${index}: search(type: ISSUE_ADVANCED, query: $q${index}, first: 1) { issueCount }`,
  );
  return `query GardenRenovate(${variables.join(", ")}) {
  ${fields.join("\n  ")}
}`;
}

/**
 * Reads `count` branches: the alias `p<i>` lists the closed and merged pull requests whose head is the branch named
 * `$h<i>`, newest first, and `c<i>` is its tip commit `$o<i>`.
 */
function branchesQuery(count: number): string {
  const variables = indexes(count).map(
    (index) => `$h${index}: String!, $o${index}: GitObjectID!`,
  );
  const fields = indexes(count).map(
    (index) =>
      `p${index}: pullRequests(headRefName: $h${index}, states: [CLOSED, MERGED], first: 100, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { number merged headRefOid headRepository { nameWithOwner } }
      pageInfo { hasNextPage }
    }
    c${index}: object(oid: $o${index}) { ... on Commit { committedDate } }`,
  );
  return `query GardenBranches($owner: String!, $name: String!, ${variables.join(", ")}) {
  repository(owner: $owner, name: $name) {
    ${fields.join("\n    ")}
  }
}`;
}

/** The repository a query reads. */
export interface RepoRef {
  owner: string;
  name: string;
}

/** A blob as the files query answers it; `unread` when GraphQL truncated it or gave no text. */
export type BlobText =
  | { kind: "text"; text: string }
  | { kind: "missing" }
  | { kind: "unread" };

/** What the stale-branches check reads of a branch past its keep rules. */
export interface BranchHistory {
  /** Closed and merged pull requests whose head is the branch of this repository, not a fork's namesake, newest first. */
  closed: ClosedPull[];
  /** When the tip commit was committed, in milliseconds. */
  tipTime: number;
}

/** Repository permissions that can read merge settings. */
const SETTINGS_READERS = new Set(["ADMIN", "MAINTAIN", "WRITE"]);

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    result.push(items.slice(start, start + size));
  return result;
}

function repository(answer: JsonValue, query: string): JsonObject {
  return child(object(answer, query), "repository");
}

/** The text of each path at the ref, 50 paths a query. */
export async function blobTexts(
  graphql: Graphql,
  repo: RepoRef,
  ref: string,
  paths: readonly string[],
): Promise<BlobText[]> {
  const texts: BlobText[] = [];
  for (const chunk of chunks(paths, FILES_PER_QUERY)) {
    const blobs = repository(
      await graphql(filesQuery(chunk.length), {
        ...repo,
        ...Object.fromEntries(
          chunk.map((path, index) => [`e${index}`, `${ref}:${path}`]),
        ),
      }),
      "files query",
    );
    for (const index of chunk.keys()) {
      const blob = optChild(blobs, `f${index}`);
      const text = blob === undefined ? undefined : optStr(blob, "text");
      if (blob === undefined) texts.push({ kind: "missing" });
      else if (text === undefined || flag(blob, "isTruncated"))
        texts.push({ kind: "unread" });
      else texts.push({ kind: "text", text });
    }
  }
  return texts;
}

/**
 * The names among `names`, repositories of `owner`, that hold an issue or pull request authored by the Renovate app,
 * one search a repository and 50 searches a query, so no repository falls past the 1,000 results of one search. GitHub
 * answers 0 to a search that names neither kind, and to `OR` outside an advanced search.
 */
export async function renovatingRepos(
  graphql: Graphql,
  owner: string,
  names: readonly string[],
): Promise<Set<string>> {
  const active = new Set<string>();
  for (const chunk of chunks(names, SEARCHES_PER_QUERY)) {
    const answer = object(
      await graphql(
        renovateQuery(chunk.length),
        Object.fromEntries(
          chunk.map((name, index) => [
            `q${index}`,
            `repo:${owner}/${name} author:app/renovate (is:issue OR is:pull-request)`,
          ]),
        ),
      ),
      "renovate query",
    );
    for (const [index, name] of chunk.entries())
      if (num(child(answer, `r${index}`), "issueCount") > 0) active.add(name);
  }
  return active;
}

/** What each branch needs past the keep rules, in the order of `branches`, 40 branches a query. */
export async function branchHistories(
  graphql: Graphql,
  repo: RepoRef,
  branches: readonly { name: string; sha: string }[],
): Promise<BranchHistory[]> {
  const histories: BranchHistory[] = [];
  for (const chunk of chunks(branches, BRANCHES_PER_QUERY)) {
    const answer = repository(
      await graphql(branchesQuery(chunk.length), {
        ...repo,
        ...Object.fromEntries(
          chunk.flatMap(({ name, sha }, index) => [
            [`h${index}`, name],
            [`o${index}`, sha],
          ]),
        ),
      }),
      "branches query",
    );
    for (const [index, { name }] of chunk.entries()) {
      const pulls = child(answer, `p${index}`);
      if (flag(child(pulls, "pageInfo"), "hasNextPage"))
        throw new Error(`${name} heads more than 100 closed pull requests`);
      histories.push({
        closed: children(pulls, "nodes")
          .map(closedPull)
          .filter((pull) => pull.headRepo === `${repo.owner}/${repo.name}`),
        tipTime: time(child(answer, `c${index}`), "committedDate"),
      });
    }
  }
  return histories;
}

/** When the newest commit of the ref that touched the path was committed, in milliseconds; undefined when none did. */
export async function lastChange(
  graphql: Graphql,
  repo: RepoRef,
  ref: string,
  path: string,
): Promise<number | undefined> {
  const [newest] = children(
    child(
      child(
        repository(
          await graphql(LAST_CHANGE, { ...repo, ref, path }),
          "last change query",
        ),
        "object",
      ),
      "history",
    ),
    "nodes",
  );
  return newest === undefined ? undefined : time(newest, "committedDate");
}

/** Whether GitHub deletes a pull request's head branch once it merges; throws when the token cannot read it. */
export async function deletesBranchOnMerge(
  graphql: Graphql,
  repo: RepoRef,
): Promise<boolean> {
  const settings = repository(
    await graphql(MERGE_SETTINGS, { ...repo }),
    "merge settings query",
  );
  if (!SETTINGS_READERS.has(optStr(settings, "viewerPermission") ?? ""))
    throw new Error(
      "delete_branch_on_merge is not readable; merge settings need a token with contents write access",
    );
  return flag(settings, "deleteBranchOnMerge");
}
