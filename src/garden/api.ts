import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  isObject,
  isString,
  parseJson,
  type JsonObject,
  type JsonValue,
} from "./json.ts";

/** A GitHub or npm answer that is not a success. */
export class ApiError extends Error {
  readonly status: number;
  /** The OAuth scopes GitHub accepts for the call, when the token holds none of them; empty otherwise. */
  readonly missingScopes: readonly string[];

  constructor(
    status: number,
    message: string,
    missingScopes: readonly string[] = [],
  ) {
    super(message);
    this.status = status;
    this.missingScopes = missingScopes;
  }
}

/** Below this many core REST calls or GraphQL points left in the hour, the client sends none, so the rest of the host keeps a share of the quota. */
const BUDGET_FLOOR = 1000;

/** A call refused before it was sent, because an earlier answer left fewer than {@link BUDGET_FLOOR} calls in the `core` bucket or points in the `graphql` one. */
export class BudgetSpent extends Error {
  readonly kind: "REST" | "GraphQL";

  constructor(kind: "REST" | "GraphQL", remaining: number) {
    super(
      `${kind} budget spent: X-RateLimit-Remaining is ${remaining}, under ${BUDGET_FLOOR}`,
    );
    this.kind = kind;
  }
}

export interface RegistryFile {
  path: string;
  content: string;
}

export type WriteMethod = "DELETE" | "PATCH" | "POST" | "PUT";

/** Everything the Gardener touches outside its own process. Tests replace it with recorded answers. */
export interface GardenApi {
  graphql: Graphql;
  json(path: string): Promise<JsonValue>;
  pages(path: string, key?: string): Promise<JsonValue[]>;
  text(path: string): Promise<string>;
  bytes(path: string): Promise<Uint8Array>;
  send(method: WriteMethod, path: string, body?: JsonValue): Promise<void>;
  npm(name: string): Promise<JsonValue | undefined>;
  /** The size a `HEAD` of `url` announces, undefined without a `content-length`; throws {@link ApiError} for an error status. */
  contentLength(url: string): Promise<number | undefined>;
  registryDiffers(files: RegistryFile[]): Promise<boolean>;
  now(): Date;
}

const GITHUB = "https://api.github.com";
const NPM = "https://registry.npmjs.org";
const MAX_ATTEMPTS = 4;

export function ghToken(): string {
  return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function nextLink(header: string | null): string | undefined {
  return header?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
}

function withPaging(path: string): string {
  return path.includes("per_page=")
    ? path
    : `${path}${path.includes("?") ? "&" : "?"}per_page=100`;
}

/** Runs the released `antelopejs-registry --check` against committed manifests copied to a temporary directory. */
function registryCheck(files: RegistryFile[]): boolean {
  const directory = mkdtempSync(join(tmpdir(), "garden-registry-"));
  try {
    for (const file of files) {
      mkdirSync(dirname(join(directory, file.path)), { recursive: true });
      writeFileSync(join(directory, file.path), file.content);
    }
    const result = spawnSync(
      "npx",
      [
        "--yes",
        "--package",
        "@antelopejs/tooling-configs@latest",
        "antelopejs-registry",
        "--check",
        directory,
      ],
      { encoding: "utf8" },
    );
    if (result.error) throw result.error;
    return result.status !== 0;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function githubHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "antelopejs-garden",
  };
}

function scopeList(header: string | null): string[] {
  return (header ?? "")
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean);
}

/** The scopes a refused answer (403 or 404) accepts when the classic token it went to holds none; empty for any other answer or a token GitHub lists no scopes for. */
function missingScopes(response: Response): string[] {
  const held = response.headers.get("x-oauth-scopes");
  if (held === null || (response.status !== 403 && response.status !== 404))
    return [];
  const accepted = scopeList(response.headers.get("x-accepted-oauth-scopes"));
  const holds = new Set(scopeList(held));
  return accepted.some((scope) => holds.has(scope)) ? [] : accepted;
}

interface RequestInit {
  method?: string;
  headers?: { [name: string]: string };
  body?: string;
}

/** Retries a rate-limited or gateway answer, or a thrown network error, up to four times and returns the last answer. */
async function request(
  headers: { [name: string]: string },
  url: string,
  init: RequestInit,
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers: { ...headers, ...init.headers },
      });
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      await pause(attempt * 1000);
      continue;
    }
    const retryAfter = Number(response.headers.get("retry-after") ?? 0);
    const limited =
      response.status === 429 ||
      (response.status === 403 && retryAfter > 0) ||
      response.status >= 502;
    if (!limited || attempt === MAX_ATTEMPTS) return response;
    await pause(Math.max(retryAfter, attempt) * 1000);
  }
}

/** Runs one GitHub GraphQL query and returns its `data`. */
export type Graphql = (
  query: string,
  variables: JsonObject,
) => Promise<JsonValue>;

/** A GraphQL client authenticated like {@link createApi}; an answer that carries `errors` throws. Once an answer reports fewer than {@link BUDGET_FLOOR} points left, every later query throws {@link BudgetSpent} without being sent. */
export function createGraphql(token: string): Graphql {
  const headers = githubHeaders(token);
  let remaining = Number.POSITIVE_INFINITY;
  return async (query, variables) => {
    if (remaining < BUDGET_FLOOR) throw new BudgetSpent("GraphQL", remaining);
    const response = await request(headers, `${GITHUB}/graphql`, {
      method: "POST",
      body: JSON.stringify({ query, variables }),
      headers: { "Content-Type": "application/json" },
    });
    const left = response.headers.get("x-ratelimit-remaining");
    if (
      left !== null &&
      response.headers.get("x-ratelimit-resource") === "graphql"
    )
      remaining = Math.min(remaining, Number(left));
    const text = await response.text();
    if (!response.ok)
      throw new ApiError(
        response.status,
        `POST /graphql: HTTP ${response.status} ${text.slice(0, 200)}`,
      );
    const body = parseJson(text);
    if (!isObject(body))
      throw new ApiError(response.status, "POST /graphql: not an object");
    const errors = Object.hasOwn(body, "errors") ? body.errors : null;
    if (Array.isArray(errors) && errors.length > 0)
      throw new ApiError(
        response.status,
        `POST /graphql: ${JSON.stringify(errors).slice(0, 200)}`,
      );
    return Object.hasOwn(body, "data") ? body.data : null;
  };
}

/**
 * Authenticates with the token `gh` is logged in with and with no other credential. Once a REST answer reports fewer
 * than {@link BUDGET_FLOOR} calls left in the `core` bucket, every later REST call throws {@link BudgetSpent} without
 * being sent. Other buckets, such as `search` with its 30 calls a minute, keep their own count and never stop it.
 */
export function createApi(token: string): GardenApi {
  const headers = githubHeaders(token);
  let remaining = Number.POSITIVE_INFINITY;

  async function rest(url: string, init: RequestInit): Promise<Response> {
    if (remaining < BUDGET_FLOOR) throw new BudgetSpent("REST", remaining);
    const response = await request(headers, url, init);
    const left = response.headers.get("x-ratelimit-remaining");
    if (
      left !== null &&
      response.headers.get("x-ratelimit-resource") === "core"
    )
      remaining = Math.min(remaining, Number(left));
    return response;
  }

  async function get(path: string, accept?: string): Promise<Response> {
    const url = path.startsWith("http") ? path : `${GITHUB}${path}`;
    const response = await rest(url, {
      headers: accept ? { Accept: accept } : {},
    });
    if (!response.ok) {
      const missing = missingScopes(response);
      throw new ApiError(
        response.status,
        missing.length
          ? `GET ${path}: HTTP ${response.status}, the token lacks the ${missing.join(" or ")} scope`
          : `GET ${path}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`,
        missing,
      );
    }
    return response;
  }

  return {
    graphql: createGraphql(token),
    async json(path) {
      return parseJson(await (await get(path)).text());
    },
    async pages(path, key) {
      const items: JsonValue[] = [];
      for (let url: string | undefined = `${GITHUB}${withPaging(path)}`; url;) {
        const response = await get(url);
        const body = parseJson(await response.text());
        const page = key === undefined || !isObject(body) ? body : body[key];
        if (Array.isArray(page)) items.push(...page);
        url = nextLink(response.headers.get("link"));
      }
      return items;
    },
    async text(path) {
      return (await get(path, "application/vnd.github.raw+json")).text();
    },
    async bytes(path) {
      return new Uint8Array(await (await get(path)).arrayBuffer());
    },
    async send(method, path, body) {
      const response = await rest(
        `${GITHUB}${path}`,
        body === undefined
          ? { method }
          : {
              method,
              body: JSON.stringify(body),
              headers: { "Content-Type": "application/json" },
            },
      );
      if (!response.ok)
        throw new ApiError(
          response.status,
          `${method} ${path}: HTTP ${response.status}`,
        );
    },
    async npm(name) {
      const response = await fetch(`${NPM}/${name.replace("/", "%2F")}`);
      if (response.status === 404) return undefined;
      if (!response.ok)
        throw new ApiError(
          response.status,
          `npm ${name}: HTTP ${response.status}`,
        );
      return parseJson(await response.text());
    },
    async contentLength(url) {
      const response = await fetch(url, { method: "HEAD" });
      if (!response.ok)
        throw new ApiError(
          response.status,
          `HEAD ${url}: HTTP ${response.status}`,
        );
      const length = response.headers.get("content-length");
      return length !== null && isString(length) ? Number(length) : undefined;
    },
    async registryDiffers(files) {
      return registryCheck(files);
    },
    now() {
      return new Date();
    },
  };
}
