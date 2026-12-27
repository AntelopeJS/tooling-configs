import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { Definition, ESTree, SourceCode, Variable } from "@oxlint/plugins";
import { argumentParameters } from "../anti-slop/shared/function-parameters.ts";
import {
  enclosingFunction,
  resolveVariable,
  unwrapExpression,
} from "./local-types.ts";
import { memberName } from "./shared.ts";

/** The file a path is read in, and the directory its relative paths start from. */
export interface PathContext {
  source: SourceCode;
  filename: string;
  cwd: string;
}

/** The last name of a callee: `join` in `join(...)` and in `path.join(...)`. */
export function calleeName(callee: ESTree.Expression): string | null {
  if (callee.type === "Identifier") return callee.name;
  return callee.type === "MemberExpression" ? memberName(callee) : null;
}

/** A path an expression may hold, with the call each function parameter it went through was read from. */
interface Bound {
  path: string;
  calls: ReadonlyMap<ESTree.Node, ESTree.CallExpression>;
}

/** The two choices merged, or null when they read one function's parameters from different calls. */
function merged(
  left: Bound["calls"],
  right: Bound["calls"],
): Bound["calls"] | null {
  const calls = new Map(left);
  for (const [fn, call] of right) {
    if ((calls.get(fn) ?? call) !== call) return null;
    calls.set(fn, call);
  }
  return calls;
}

/** Each way to pick one value per list, keeping only picks that read every function's parameters from one call. */
function combinations(
  lists: readonly Bound[][],
): Array<{ parts: string[]; calls: Bound["calls"] }> {
  return lists.reduce<Array<{ parts: string[]; calls: Bound["calls"] }>>(
    (prefixes, values) =>
      prefixes.flatMap((prefix) =>
        values.flatMap((value) => {
          const calls = merged(prefix.calls, value.calls);
          return calls === null
            ? []
            : [{ parts: [...prefix.parts, value.path], calls }];
        }),
      ),
    [{ parts: [], calls: new Map() }],
  );
}

function functionVariable(
  source: SourceCode,
  fn: NonNullable<ReturnType<typeof enclosingFunction>>,
): Variable | null {
  if (fn.type === "FunctionDeclaration" && fn.id)
    return resolveVariable(source, fn.id);
  const holder = fn.parent;
  return holder?.type === "VariableDeclarator" &&
    holder.id.type === "Identifier"
    ? resolveVariable(source, holder.id)
    : null;
}

function passedArguments(
  source: SourceCode,
  parameter: Definition,
): Array<{
  fn: NonNullable<ReturnType<typeof enclosingFunction>>;
  call: ESTree.CallExpression;
  argument: ESTree.Expression;
}> {
  const fn = enclosingFunction(parameter.name);
  if (fn === null) return [];
  const index = argumentParameters(fn).findIndex(
    (param) => param === parameter.name,
  );
  const references = functionVariable(source, fn)?.references ?? [];
  return references.flatMap(({ identifier }) => {
    const call = identifier.parent;
    if (call?.type !== "CallExpression" || call.callee !== identifier)
      return [];
    const argument = call.arguments[index];
    return argument === undefined || argument.type === "SpreadElement"
      ? []
      : [{ fn, call, argument }];
  });
}

function urlPaths(reference: string, base: string): string[] {
  const url = URL.parse(reference, pathToFileURL(base));
  return url?.protocol === "file:" && url.host === ""
    ? [fileURLToPath(url)]
    : [];
}

function namePaths(
  context: PathContext,
  node: ESTree.IdentifierReference,
  seen: ReadonlySet<Variable>,
): Bound[] {
  const variable = resolveVariable(context.source, node);
  const definition = variable?.defs[0];
  const free = (path: string): Bound[] => [{ path, calls: new Map() }];
  if (variable === null || definition === undefined) {
    if (node.name === "__filename") return free(context.filename);
    return node.name === "__dirname" ? free(dirname(context.filename)) : [];
  }
  if (seen.has(variable)) return [];
  const within = new Set([...seen, variable]);
  if (definition.type === "Parameter")
    return passedArguments(context.source, definition).flatMap(
      ({ fn, call, argument }) =>
        boundPaths(context, argument, within).flatMap(({ path, calls }) => {
          const chosen = merged(calls, new Map([[fn, call]]));
          return chosen === null ? [] : [{ path, calls: chosen }];
        }),
    );
  const declarator = definition.node;
  return declarator.type === "VariableDeclarator" &&
    declarator.id.type === "Identifier" &&
    declarator.init !== null &&
    definition.parent?.type === "VariableDeclaration" &&
    definition.parent.kind === "const"
    ? boundPaths(context, declarator.init, within)
    : [];
}

function memberPaths(
  context: PathContext,
  node: ESTree.MemberExpression,
): string[] {
  if (node.object.type !== "MetaProperty") return [];
  const name = memberName(node);
  if (name === "url" || name === "filename") return [context.filename];
  return name === "dirname" ? [dirname(context.filename)] : [];
}

function callPaths(
  context: PathContext,
  name: string | null,
  parts: string[],
): string[] {
  switch (name) {
    case "fileURLToPath":
      return parts.slice(0, 1);
    case "dirname":
      return parts.slice(0, 1).map((path) => dirname(path));
    case "join":
      return [join(...parts)];
    case "resolve":
      return [resolve(context.cwd, ...parts)];
    case "cwd":
      return [context.cwd];
    default:
      return [];
  }
}

/** The values of `parts` worked out together, each combination mapped by `build` to the paths it holds. */
function combined(
  context: PathContext,
  parts: readonly ESTree.Argument[],
  seen: ReadonlySet<Variable>,
  build: (values: string[]) => string[],
): Bound[] {
  return combinations(
    parts.map((part) =>
      part.type === "SpreadElement" ? [] : boundPaths(context, part, seen),
    ),
  ).flatMap(({ parts: values, calls }) =>
    build(values).map((path) => ({ path, calls })),
  );
}

function boundPaths(
  context: PathContext,
  expression: ESTree.Expression,
  seen: ReadonlySet<Variable>,
): Bound[] {
  const node = unwrapExpression(expression);
  switch (node.type) {
    case "Literal":
      return "regex" in node
        ? []
        : [{ path: String(node.value), calls: new Map() }];
    case "TemplateLiteral":
      return combined(context, node.expressions, seen, (values) => [
        node.quasis
          .map(({ value }, index) => `${value.cooked}${values[index] ?? ""}`)
          .join(""),
      ]);
    case "Identifier":
      return namePaths(context, node, seen);
    case "MemberExpression":
      return memberPaths(context, node).map((path) => ({
        path,
        calls: new Map(),
      }));
    case "NewExpression":
      return calleeName(node.callee) === "URL" && node.arguments.length === 2
        ? combined(context, node.arguments, seen, ([reference, base]) =>
            urlPaths(reference, base),
          )
        : [];
    case "CallExpression":
      return combined(context, node.arguments, seen, (values) =>
        callPaths(context, calleeName(node.callee), values),
      );
    default:
      return [];
  }
}

/**
 * The paths an expression may hold, worked out from the file alone: through its constants, its `node:path` and URL
 * calls, and what its own calls pass to a function parameter, the parameters of one function read from one call at a
 * time. A path with an unknown part is left out.
 */
export function staticPaths(
  context: PathContext,
  expression: ESTree.Expression,
): string[] {
  return boundPaths(context, expression, new Set()).map(({ path }) => path);
}
