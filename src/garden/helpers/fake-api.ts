import { readFileSync } from "node:fs";
import { deflateRawSync, crc32 } from "node:zlib";

import {
  ApiError,
  type GardenApi,
  type RegistryFile,
  type WriteMethod,
} from "../api.ts";
import { GardenContext } from "../context.ts";
import {
  child,
  isObject,
  list,
  object,
  optStr,
  parseJson,
  str,
  strings,
  type JsonObject,
  type JsonValue,
} from "../json.ts";

export const NOW = new Date("2026-10-28T20:00:00Z");

export interface WriteCall {
  method: WriteMethod;
  path: string;
  body?: JsonValue;
}

/** A check run of a merge-queue check suite and the annotations it carries. */
export interface QueueCheck {
  id: number;
  /** `SUCCESS` when left out. */
  conclusion?: string;
  annotations: JsonValue[];
}

export interface GraphqlCall {
  query: string;
  operation: string;
  variables: JsonObject;
}

export interface RepoSpec {
  name: string;
  pack?: string;
  tier?: string;
  language?: string;
  archived?: boolean;
}

export function fixture(name: string): JsonValue {
  return parseJson(
    readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"),
  );
}

/** A GraphQL connection page of `size` items from `start`, its cursor the index of the next item. */
function page<T>(
  items: readonly T[],
  start: number,
  size: number,
  node: (item: T) => JsonValue,
): JsonObject {
  const end = start + size;
  return {
    nodes: items.slice(start, end).map(node),
    pageInfo: { hasNextPage: end < items.length, endCursor: String(end) },
  };
}

function withoutQuery(path: string): string {
  return path.split("?")[0];
}

/** Serves recorded answers by path; an unknown path is a 404, exactly like GitHub's. */
export class FakeApi implements GardenApi {
  readonly writes: WriteCall[] = [];
  readonly requests: string[] = [];
  /** Each GraphQL query, its operation name (empty when unnamed) and its variables, in order. */
  readonly queries: GraphqlCall[] = [];
  registryDrift = false;
  private readonly routes = new Map<string, JsonValue | ApiError>();
  private readonly texts = new Map<string, string>();
  private readonly archives = new Map<string, Uint8Array>();
  private readonly packages = new Map<string, JsonValue>();
  private readonly lengths = new Map<string, number>();
  private readonly refusals = new Map<string, number>();
  private readonly checkRunAnnotations = new Map<string, JsonValue[]>();
  private readonly checkSuites = new Map<string, QueueCheck[]>();
  private readonly truncated = new Set<string>();
  private readonly renovated = new Set<string>();

  route(path: string, body: JsonValue | ApiError): this {
    this.routes.set(path, body);
    return this;
  }

  /** Makes a search of each repository named for the issues and pull requests of the Renovate app find one. */
  renovating(...names: string[]): this {
    for (const name of names) this.renovated.add(name);
    return this;
  }

  /** How many results the last query's search finds: as on GitHub, none unless it names a result kind, and `OR` only works in an advanced search. */
  renovateCount(search: string): number {
    const [, name = "", kind = ""] =
      /^repo:AntelopeJS\/(\S+) author:app\/renovate ?(.*)$/u.exec(search) ?? [];
    const answers =
      kind === "(is:issue OR is:pull-request)" &&
      /search\(type: ISSUE_ADVANCED,/u.test(this.queries.at(-1)?.query ?? "");
    return answers && this.renovated.has(name) ? 1 : 0;
  }

  file(path: string, content: string): this {
    this.texts.set(path, content);
    return this;
  }

  /** Makes GraphQL answer the file's text cut short and flagged truncated, as it does for a large blob. */
  truncate(path: string): this {
    this.truncated.add(path);
    return this;
  }

  archive(path: string, content: Uint8Array): this {
    this.archives.set(path, content);
    return this;
  }

  npmPackage(name: string, body: JsonValue): this {
    this.packages.set(name, body);
    return this;
  }

  size(url: string, bytes: number): this {
    this.lengths.set(url, bytes);
    return this;
  }

  /** Makes a write to the path fail with the status; the attempt is not recorded as a write. */
  refuse(path: string, status: number): this {
    this.refusals.set(path, status);
    return this;
  }

  /** The organization listing and its `pack` and `tier` properties for the given repositories. */
  org(repos: RepoSpec[]): this {
    this.route(
      "/orgs/AntelopeJS/repos",
      repos.map((repo) => ({
        name: repo.name,
        archived: repo.archived === true,
        private: false,
        language: repo.language ?? "TypeScript",
        default_branch: "main",
      })),
    );
    this.route(
      "/orgs/AntelopeJS/properties/values",
      repos.map((repo) => ({
        repository_name: repo.name,
        properties: [
          { property_name: "pack", value: repo.pack ?? "full" },
          { property_name: "tier", value: repo.tier ?? "N1" },
        ],
      })),
    );
    return this;
  }

  /** A repository's default-branch tree and the contents of the given files. */
  repo(name: string, files: { [path: string]: string }): this {
    this.route(`/repos/AntelopeJS/${name}/git/trees/main`, {
      tree: Object.keys(files).map((path) => ({ path })),
    });
    for (const [path, content] of Object.entries(files))
      this.file(`/repos/AntelopeJS/${name}/contents/${path}`, content);
    return this;
  }

  /** Completed push runs of ci.yml, newest first, and the checks reported on the newest head. */
  ci(name: string, runs: JsonValue[], checks: JsonValue[] = []): this {
    this.route(`/repos/AntelopeJS/${name}/actions/workflows/ci.yml/runs`, {
      workflow_runs: runs,
    });
    const head = runs.find((entry) => isObject(entry));
    const sha = head !== undefined && isObject(head) ? head.head_sha : "main";
    this.route(`/repos/AntelopeJS/${name}/commits/${String(sha)}/check-runs`, {
      check_runs: checks,
    });
    this.route(`/repos/AntelopeJS/${name}/commits/main/check-runs`, {
      check_runs: checks,
    });
    return this.callerChanged(name, undefined);
  }

  /**
   * Completed merge-queue runs of ci.yml, then for each check suite its check runs and their annotations, served by
   * {@link FakeApi.graphql} under the node ids `CS_<suite>` and `CR_<id>`. The listing shares its route with
   * {@link FakeApi.ci}, which the later call replaces.
   */
  mergeQueue(
    name: string,
    runs: JsonValue[],
    suites: { [checkSuiteId: number]: QueueCheck[] },
  ): this {
    this.route(`/repos/AntelopeJS/${name}/actions/workflows/ci.yml/runs`, {
      workflow_runs: runs,
    });
    for (const [suite, checks] of Object.entries(suites)) {
      this.checkSuites.set(`CS_${suite}`, checks);
      for (const check of checks)
        this.checkRunAnnotations.set(`CR_${check.id}`, check.annotations);
    }
    return this;
  }

  /** The newest commit touching ci.yml on the branch was committed at the date; undefined means no commit touched it. */
  callerChanged(name: string, committed?: string, branch = "main"): this {
    return this.fileChanged(
      name,
      ".github/workflows/ci.yml",
      committed,
      branch,
    );
  }

  /** The newest commit touching the file on the branch was committed at the date; undefined means no commit touched it. */
  fileChanged(
    name: string,
    path: string,
    committed?: string,
    branch = "main",
  ): this {
    return this.route(
      `/repos/AntelopeJS/${name}/commits?path=${path}&sha=${branch}&per_page=1`,
      committed === undefined
        ? []
        : [{ commit: { committer: { date: committed } } }],
    );
  }

  context(): GardenContext {
    return new GardenContext(this);
  }

  private lookup(path: string): JsonValue {
    this.requests.push(path);
    return this.routed(path);
  }

  private routed(path: string): JsonValue {
    const body = this.routes.get(path) ?? this.routes.get(withoutQuery(path));
    if (body === undefined) throw new ApiError(404, `GET ${path}: HTTP 404`);
    if (body instanceof ApiError) throw body;
    return body;
  }

  /** The routed body; a workflow-run listing keeps only the runs of the `event` the query names, as GitHub filters them. */
  async json(path: string): Promise<JsonValue> {
    const body = this.lookup(path);
    const query = new URL(path, "https://api.github.com").searchParams;
    const event = query.get("event");
    const status = query.get("status");
    if (!isObject(body) || !Array.isArray(body.workflow_runs)) return body;
    return {
      ...body,
      workflow_runs: body.workflow_runs.filter(
        (run) =>
          isObject(run) &&
          (!event || run.event === event) &&
          (!status || (run.status ?? "completed") === status),
      ),
    };
  }

  async pages(path: string, key?: string): Promise<JsonValue[]> {
    const body = this.lookup(path);
    if (key === undefined || !isObject(body))
      return Array.isArray(body) ? body : [];
    const page = Object.hasOwn(body, key) ? body[key] : undefined;
    return Array.isArray(page) ? page : [];
  }

  async text(path: string): Promise<string> {
    this.requests.push(path);
    const text = this.texts.get(path) ?? this.texts.get(withoutQuery(path));
    if (text === undefined) throw new ApiError(404, `GET ${path}: HTTP 404`);
    return text;
  }

  async bytes(path: string): Promise<Uint8Array> {
    const content = this.archives.get(path);
    if (content === undefined) throw new ApiError(404, `GET ${path}: HTTP 404`);
    return content;
  }

  async send(
    method: WriteMethod,
    path: string,
    body?: JsonValue,
  ): Promise<void> {
    const refused = this.refusals.get(path);
    if (refused !== undefined)
      throw new ApiError(refused, `${method} ${path}: HTTP ${refused}`);
    this.writes.push(
      body === undefined ? { method, path } : { method, path, body },
    );
  }

  /**
   * Answers a named query from the same recorded answers the Gardener's REST reads use, a check suites query (variables `ids`) 50 check runs a suite, those whose conclusion the variable `ran` lists when it is set, and 100 annotations a check run, or a check
   * run's annotations query (variable `id`) 100 annotations a page; each cursor is the index of the next item.
   */
  async graphql(query: string, variables: JsonObject): Promise<JsonValue> {
    const operation = /query (\w+)/.exec(query)?.[1] ?? "";
    this.queries.push({ query, operation, variables });
    const answer = ANSWERS.get(operation);
    if (answer !== undefined) return answer(this, variables);
    const after = Number(optStr(variables, "after") ?? 0);
    const ran = Object.hasOwn(variables, "ran")
      ? strings(variables, "ran")
      : undefined;
    if (Object.hasOwn(variables, "ids"))
      return {
        nodes: strings(variables, "ids").map((id) => {
          const checks = (this.checkSuites.get(id) ?? []).filter(
            ({ conclusion = "SUCCESS" }) => ran?.includes(conclusion) ?? true,
          );
          return {
            id,
            checkRuns: page(checks, after, 50, (check) => ({
              id: `CR_${check.id}`,
              annotations: page(check.annotations, 0, 100, (note) => note),
            })),
          };
        }),
      };
    const notes = this.checkRunAnnotations.get(str(variables, "id"));
    if (notes === undefined) return { node: null };
    return { node: { annotations: page(notes, after, 100, (note) => note) } };
  }

  /** The text of a file at a ref, or null where none is recorded. */
  blob(name: string, expression: string): JsonValue {
    const at = expression.indexOf(":");
    const path = `/repos/AntelopeJS/${name}/contents/${expression.slice(at + 1)}`;
    const text =
      this.texts.get(
        `${path}?ref=${encodeURIComponent(expression.slice(0, at))}`,
      ) ?? this.texts.get(path);
    if (text === undefined) return null;
    return this.truncated.has(path)
      ? { text: text.slice(0, 10), isTruncated: true }
      : { text, isTruncated: false };
  }

  /** A route's recorded REST answer, which a GraphQL answer is built from. */
  recorded(path: string): JsonValue {
    return this.routed(path);
  }

  async npm(name: string): Promise<JsonValue | undefined> {
    return this.packages.get(name);
  }

  async contentLength(url: string): Promise<number | undefined> {
    return this.lengths.get(url);
  }

  async registryDiffers(_files: RegistryFile[]): Promise<boolean> {
    return this.registryDrift;
  }

  now(): Date {
    return NOW;
  }
}

/** A one-entry ZIP archive, as an Actions artifact download is. */
export function zip(name: string, content: string, deflate = true): Uint8Array {
  const raw = Buffer.from(content);
  const data = deflate ? deflateRawSync(raw) : raw;
  const method = deflate ? 8 : 0;
  const label = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc32(raw), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(label.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(crc32(raw), 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(label.length, 28);
  const offset = local.length + label.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + label.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([local, label, data, central, label, end]);
}

function indexed(variables: JsonObject, prefix: string): string[] {
  const values: string[] = [];
  for (let index = 0; Object.hasOwn(variables, `${prefix}${index}`); index++)
    values.push(str(variables, `${prefix}${index}`));
  return values;
}

function restPull(value: JsonValue): JsonValue {
  const source = object(value, "pull request");
  const head = object(source.head ?? null, "head");
  const repo = head.repo ?? null;
  return {
    number: source.number ?? null,
    merged: (source.merged_at ?? null) !== null,
    headRefOid: head.sha ?? null,
    headRepository: isObject(repo)
      ? { nameWithOwner: repo.full_name ?? null }
      : null,
  };
}

function committed(value: JsonValue): string {
  return str(
    child(child(object(value, "commit"), "commit"), "committer"),
    "date",
  );
}

type Answer = (api: FakeApi, variables: JsonObject) => JsonValue;

const ANSWERS = new Map<string, Answer>([
  [
    "GardenRenovate",
    (api, variables) =>
      Object.fromEntries(
        indexed(variables, "q").map((search, index) => [
          `r${index}`,
          { issueCount: api.renovateCount(search) },
        ]),
      ),
  ],
  [
    "GardenFiles",
    (api, variables) => {
      const name = str(variables, "name");
      return {
        repository: Object.fromEntries(
          indexed(variables, "e").map((expression, index) => [
            `f${index}`,
            api.blob(name, expression),
          ]),
        ),
      };
    },
  ],
  [
    "GardenBranches",
    (api, variables) => {
      const name = str(variables, "name");
      const tips = indexed(variables, "o");
      return {
        repository: Object.fromEntries(
          indexed(variables, "h").flatMap((branch, index) => [
            [
              `p${index}`,
              {
                nodes: list(
                  api.recorded(
                    `/repos/AntelopeJS/${name}/pulls?state=closed&head=AntelopeJS:${encodeURIComponent(branch)}`,
                  ),
                  "closed pulls",
                ).map(restPull),
                pageInfo: { hasNextPage: false },
              },
            ],
            [
              `c${index}`,
              {
                committedDate: committed(
                  api.recorded(
                    `/repos/AntelopeJS/${name}/commits/${tips[index]}`,
                  ),
                ),
              },
            ],
          ]),
        ),
      };
    },
  ],
  [
    "GardenLastChange",
    (api, variables) => ({
      repository: {
        object: {
          history: {
            nodes: list(
              api.recorded(
                `/repos/AntelopeJS/${str(variables, "name")}/commits?path=${str(variables, "path")}&sha=${encodeURIComponent(str(variables, "ref"))}&per_page=1`,
              ),
              "commits",
            ).map((commit) => ({ committedDate: committed(commit) })),
          },
        },
      },
    }),
  ],
  [
    "GardenMergeSettings",
    (api, variables) => {
      const body = object(
        api.recorded(`/repos/AntelopeJS/${str(variables, "name")}`),
        "repository",
      );
      return {
        repository: {
          deleteBranchOnMerge: body.delete_branch_on_merge === true,
          viewerPermission: Object.hasOwn(body, "delete_branch_on_merge")
            ? "WRITE"
            : "READ",
        },
      };
    },
  ],
]);
