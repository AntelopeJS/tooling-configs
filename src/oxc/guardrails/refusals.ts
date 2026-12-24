import type { ESTree, SourceCode } from "@oxlint/plugins";
import ts from "../../typescript6.ts";

import { enclosingPackage } from "./self-package.ts";
import { argumentParameters } from "../anti-slop/shared/function-parameters.ts";
import { resolveVariable, unwrapExpression } from "./local-types.ts";
import { isWrapper, typeQuestion } from "./type-checker.ts";
import { lintedSource } from "./vue-script.ts";

const DMS_PACKAGE = /^(@[^/]+\/)?(interface-)?dms(-|$)/;

/** Whether the package around `file` is a DMS module: its name or one of its dependencies is `dms-*`, `interface-dms` or `@scope/dms-*`. */
export function isDmsPackage(file: string): boolean {
  const manifest = enclosingPackage(file)?.manifest;
  if (manifest === undefined) return false;
  return [manifest.name, ...manifest.dependencyNames].some((name) =>
    DMS_PACKAGE.test(name),
  );
}

/** What an expression statically is: a text, with a placeholder segment at each template substitution (`exact` false), or a status number. */
export type Static =
  | { kind: "text"; text: string; exact: boolean }
  | { kind: "number"; value: number };

const SUBSTITUTION_PLACEHOLDER = "x";

function literalValue(literal: {
  raw?: string | null;
  value?: unknown;
}): Static | null {
  const raw = literal.raw ?? "";
  if (/^\d+$/.test(raw)) return { kind: "number", value: Number(raw) };
  return /^["']/.test(raw)
    ? { kind: "text", text: String(literal.value), exact: true }
    : null;
}

function templateValue(
  template: ESTree.TemplateLiteral,
  source: SourceCode,
  seen: Set<string>,
): Static {
  const substitutions = template.expressions.map((expression) => {
    const value = staticValue(expression, source, new Set(seen));
    return value?.kind === "text"
      ? value
      : { text: SUBSTITUTION_PLACEHOLDER, exact: false };
  });
  return {
    kind: "text",
    text: template.quasis
      .map(
        (quasi, index) =>
          (quasi.value.cooked ?? "") + (substitutions[index]?.text ?? ""),
      )
      .join(""),
    exact: substitutions.every((substitution) => substitution.exact),
  };
}

/** The value of a literal, a template literal (a `const` string in a substitution resolves to its text) or a `const` initialised with one, or null when it is not static. */
function staticValue(
  node: ESTree.Node,
  source: SourceCode,
  seen = new Set<string>(),
): Static | null {
  if (
    node.type === "ParenthesizedExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression"
  )
    return staticValue(node.expression, source, seen);
  const expression = node;
  if (expression.type === "Literal") return literalValue(expression);
  if (expression.type === "TemplateLiteral")
    return templateValue(expression, source, seen);
  if (expression.type !== "Identifier" || seen.has(expression.name))
    return null;
  const [definition] = resolveVariable(source, expression)?.defs ?? [];
  if (
    definition?.type !== "Variable" ||
    definition.parent?.type !== "VariableDeclaration" ||
    definition.parent.kind !== "const" ||
    definition.node.type !== "VariableDeclarator" ||
    definition.node.init === null
  )
    return null;
  seen.add(expression.name);
  return staticValue(definition.node.init, source, seen);
}

/** A text a refusal message can hold. */
type RefusalText = Extract<Static, { kind: "text" }>;

/** What a rule's context gives the refusal helpers: the linted file and its source. */
export interface RefusalContext {
  readonly filename: string;
  readonly sourceCode: SourceCode;
}

const REFUSALS = new Set(["assert", "HTTPResult"]);

/** Whether a refusal may read `expression`: an argument, the `message` of an object argument, or a branch of either, in a call of a refusal or of a function the file declares, which may forward it. A literal there needs no type. */
function isRefusalArgument(expression: ts.Expression): boolean {
  const { parent } = expression;
  if (
    ts.isConditionalExpression(parent) ||
    ts.isBinaryExpression(parent) ||
    isWrapper(parent)
  )
    return isRefusalArgument(parent);
  if (ts.isPropertyAssignment(parent))
    return (
      parent.name.getText() === "message" && isRefusalArgument(parent.parent)
    );
  if (
    !(ts.isCallExpression(parent) || ts.isNewExpression(parent)) ||
    !ts.isIdentifier(parent.expression) ||
    parent.expression === expression ||
    ts.isLiteralExpression(expression)
  )
    return false;
  const callee = parent.expression.text;
  const { text } = parent.getSourceFile();
  return (
    REFUSALS.has(callee) ||
    (text.includes(`function ${callee}(`) &&
      [...REFUSALS].some((refusal) => text.includes(`${refusal}(`)))
  );
}

/** The string and the number literals the type of an expression allows. */
const allowedLiterals = typeQuestion({
  matches: ts.isExpression,
  mayAsk: isRefusalArgument,
  answer({ checker }, expression) {
    const type = checker.getTypeAtLocation(expression);
    const members = type.isUnion() ? type.types : [type];
    return {
      strings: members.flatMap((member) =>
        member.isStringLiteral() ? [member.value] : [],
      ),
      numbers: members.flatMap((member) =>
        member.isNumberLiteral() ? [member.value] : [],
      ),
    };
  },
});

/** The literals the checker allows the expression at `node`, undefined when the file has no typed program. */
function literalsOf(
  node: ESTree.Node,
  context: RefusalContext,
): ReturnType<typeof allowedLiterals> {
  const linted = lintedSource(context.filename, context.sourceCode.text);
  const [start, end] = node.range;
  return (
    linted &&
    allowedLiterals(context.filename, linted.text, [
      start + linted.offset,
      end + linted.offset,
    ])
  );
}

function literalTypes(
  message: ESTree.Node,
  context: RefusalContext,
): RefusalText[] {
  return (literalsOf(message, context)?.strings ?? []).map((text) => ({
    kind: "text",
    text,
    exact: true,
  }));
}

/** The numbers a status expression can hold, each read from a number literal type, as an `as const` or imported `const` status has. */
function statusTypes(
  status: ESTree.Node,
  context: RefusalContext,
): readonly number[] {
  return literalsOf(status, context)?.numbers ?? [];
}

/** The texts a refusal message can hold: its static value, otherwise, when `typed` allows it, each string literal its type allows, as a member of an `as const` object read from this file or another one has. Empty when neither tells. */
export function messageTexts(
  message: ESTree.Node,
  context: RefusalContext,
  typed: () => boolean = () => true,
): RefusalText[] {
  const value = staticValue(message, context.sourceCode);
  if (value !== null) return value.kind === "text" ? [value] : [];
  return typed() ? literalTypes(message, context) : [];
}

function messageOf(argument: ESTree.Argument | undefined): ESTree.Node | null {
  if (argument === undefined || argument.type === "SpreadElement") return null;
  const expression = unwrapExpression(argument);
  if (expression.type !== "ObjectExpression") return expression;
  for (const property of expression.properties) {
    if (
      property.type === "Property" &&
      !property.computed &&
      ((property.key.type === "Identifier" &&
        property.key.name === "message") ||
        (property.key.type === "Literal" && property.key.value === "message"))
    )
      return property.value;
  }
  return null;
}

/** The name a callee is exported under: the imported name of an `import { assert as alias }`, otherwise its own name. */
function calleeName(callee: ESTree.Node, source: SourceCode): string | null {
  if (callee.type !== "Identifier") return null;
  const [definition] = resolveVariable(source, callee)?.defs ?? [];
  if (
    definition?.type !== "ImportBinding" ||
    definition.node.type !== "ImportSpecifier"
  )
    return callee.name;
  const { imported } = definition.node;
  return imported.type === "Identifier"
    ? imported.name
    : String(imported.value);
}

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

/** The expressions a message can come from: both branches of a `?:`, both sides of `||`, `??` and `&&`. */
function messageLeaves(node: ESTree.Node): ESTree.Node[] {
  const expression =
    node.type === "ParenthesizedExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression"
      ? node.expression
      : node;
  if (expression !== node) return messageLeaves(expression);
  if (node.type === "ConditionalExpression")
    return [
      ...messageLeaves(node.consequent),
      ...messageLeaves(node.alternate),
    ];
  if (node.type === "LogicalExpression")
    return [...messageLeaves(node.left), ...messageLeaves(node.right)];
  return [node];
}

function parameterIndex(
  identifier: ESTree.Node,
  source: SourceCode,
): { fn: FunctionNode; index: number } | null {
  if (identifier.type !== "Identifier") return null;
  const [definition] = resolveVariable(source, identifier)?.defs ?? [];
  if (definition?.type !== "Parameter") return null;
  const fn = definition.node;
  if (
    fn.type !== "FunctionDeclaration" &&
    fn.type !== "FunctionExpression" &&
    fn.type !== "ArrowFunctionExpression"
  )
    return null;
  const index = argumentParameters(fn).findIndex(
    (param) =>
      (param.type === "AssignmentPattern" ? param.left : param) ===
      definition.name,
  );
  return index < 0 ? null : { fn, index };
}

function calledFunction(
  callee: ESTree.Node,
  source: SourceCode,
): FunctionNode | null {
  if (callee.type !== "Identifier") return null;
  const [definition] = resolveVariable(source, callee)?.defs ?? [];
  if (definition?.type === "FunctionName")
    return definition.node.type === "FunctionDeclaration" ||
      definition.node.type === "FunctionExpression"
      ? definition.node
      : null;
  if (
    definition?.type === "Variable" &&
    definition.node.type === "VariableDeclarator" &&
    (definition.node.init?.type === "ArrowFunctionExpression" ||
      definition.node.init?.type === "FunctionExpression")
  )
    return definition.node.init;
  return null;
}

/** Visitors that call `onRefusal` with the message of each `assert(cond, 4xx, message)` and `new HTTPResult(4xx, message)`, aliased imports included. A `?:` message reports each branch, and a message that is a parameter of a local function reports the argument of each call of that function, through forwarding functions too. */
export function refusalVisitors(
  context: RefusalContext,
  onRefusal: (message: ESTree.Node) => void,
  enabled: () => boolean = () => true,
) {
  const wrapped = new Map<FunctionNode, Set<number>>();
  let calls: ESTree.CallExpression[] = [];
  const reported = new Set<ESTree.Node>();
  function deliver(message: ESTree.Node) {
    for (const leaf of messageLeaves(message)) {
      if (!reported.has(leaf)) {
        reported.add(leaf);
        onRefusal(leaf);
      }
      const parameter = parameterIndex(leaf, context.sourceCode);
      if (parameter === null) continue;
      const indexes = wrapped.get(parameter.fn) ?? new Set<number>();
      indexes.add(parameter.index);
      wrapped.set(parameter.fn, indexes);
    }
  }
  function follow() {
    let size = -1;
    const total = () =>
      [...wrapped.values()].reduce((sum, set) => sum + set.size, 0);
    while (size !== total()) {
      size = total();
      for (const call of calls) {
        const fn = calledFunction(call.callee, context.sourceCode);
        for (const index of (fn && wrapped.get(fn)) ?? []) {
          const argument = call.arguments[index];
          if (argument !== undefined && argument.type !== "SpreadElement")
            deliver(argument);
        }
      }
    }
  }
  function check(
    status: ESTree.Argument | undefined,
    message: ESTree.Node | null,
  ) {
    if (message === null) return;
    if (status === undefined || status.type === "SpreadElement") return;
    const code = staticValue(status, context.sourceCode);
    const codes =
      code === null
        ? statusTypes(status, context)
        : code.kind === "number"
          ? [code.value]
          : [];
    if (codes.some((value) => value >= 400 && value < 500)) deliver(message);
  }
  return {
    CallExpression(node: ESTree.CallExpression) {
      if (!enabled()) return;
      calls.push(node);
      if (calleeName(node.callee, context.sourceCode) !== "assert") return;
      check(node.arguments[1], messageOf(node.arguments[2]));
    },
    NewExpression(node: ESTree.NewExpression) {
      if (!enabled()) return;
      if (calleeName(node.callee, context.sourceCode) !== "HTTPResult") return;
      check(node.arguments[0], messageOf(node.arguments[1]));
    },
    "Program:exit"() {
      if (wrapped.size > 0) follow();
      wrapped.clear();
      calls = [];
      reported.clear();
    },
  };
}
