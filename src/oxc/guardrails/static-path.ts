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

function combinations(lists: readonly string[][]): string[][] {
  return lists.reduce<string[][]>(
    (prefixes, values) =>
      prefixes.flatMap((prefix) => values.map((value) => [...prefix, value])),
    [[]],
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
): ESTree.Expression[] {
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
      : [argument];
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
): string[] {
  const variable = resolveVariable(context.source, node);
  const definition = variable?.defs[0];
  if (variable === null || definition === undefined) {
    if (node.name === "__filename") return [context.filename];
    return node.name === "__dirname" ? [dirname(context.filename)] : [];
  }
  if (seen.has(variable)) return [];
  const within = new Set([...seen, variable]);
  if (definition.type === "Parameter")
    return passedArguments(context.source, definition).flatMap((argument) =>
      staticPaths(context, argument, within),
    );
  const declarator = definition.node;
  return declarator.type === "VariableDeclarator" &&
    declarator.id.type === "Identifier" &&
    declarator.init !== null &&
    definition.parent?.type === "VariableDeclaration" &&
    definition.parent.kind === "const"
    ? staticPaths(context, declarator.init, within)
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
  calls: string[][],
): string[] {
  switch (name) {
    case "fileURLToPath":
      return calls.flatMap((parts) => parts.slice(0, 1));
    case "dirname":
      return calls.flatMap((parts) =>
        parts.slice(0, 1).map((path) => dirname(path)),
      );
    case "join":
      return calls.map((parts) => join(...parts));
    case "resolve":
      return calls.map((parts) => resolve(context.cwd, ...parts));
    case "cwd":
      return [context.cwd];
    default:
      return [];
  }
}

/**
 * The paths an expression may hold, worked out from the file alone: through its constants, its `node:path` and URL
 * calls, and what its own calls pass to a function parameter. A path with an unknown part is left out.
 */
export function staticPaths(
  context: PathContext,
  expression: ESTree.Expression,
  seen: ReadonlySet<Variable> = new Set(),
): string[] {
  const node = unwrapExpression(expression);
  const evaluate = (parts: readonly ESTree.Argument[]) =>
    combinations(
      parts.map((part) =>
        part.type === "SpreadElement" ? [] : staticPaths(context, part, seen),
      ),
    );
  switch (node.type) {
    case "Literal":
      return "regex" in node ? [] : [String(node.value)];
    case "TemplateLiteral":
      return evaluate(node.expressions).map((values) =>
        node.quasis
          .map(({ value }, index) => `${value.cooked}${values[index] ?? ""}`)
          .join(""),
      );
    case "Identifier":
      return namePaths(context, node, seen);
    case "MemberExpression":
      return memberPaths(context, node);
    case "NewExpression":
      return calleeName(node.callee) === "URL" && node.arguments.length === 2
        ? evaluate(node.arguments).flatMap(([reference, base]) =>
            urlPaths(reference, base),
          )
        : [];
    case "CallExpression":
      return callPaths(
        context,
        calleeName(node.callee),
        evaluate(node.arguments),
      );
    default:
      return [];
  }
}
