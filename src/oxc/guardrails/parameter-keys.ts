import type { ESTree, SourceCode } from "@oxlint/plugins";
import ts from "../../typescript6.ts";

import { resolveVariable, unwrapExpression } from "./local-types.ts";
import { isNullPrototypeTable } from "./null-prototype.ts";
import { typeQuestion } from "./type-checker.ts";
import { lintedSource } from "./vue-script.ts";

/** The key types that name no key outside the ones they list: string literals, and the primitives that never convert to the name of an `Object.prototype` property. */
const CLOSED_KEY =
  ts.TypeFlags.StringLiteral |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null |
  ts.TypeFlags.Never;

/** Whether a key declared `declared` has a union member outside {@link CLOSED_KEY}, each type parameter standing for its base constraint and one with no constraint for any value. */
function isOpenKeyType(checker: ts.TypeChecker, declared: ts.Type): boolean {
  const type = checker.getBaseConstraintOfType(declared) ?? declared;
  const members = type.isUnion() ? type.types : [type];
  return members.some((member) => (member.flags & CLOSED_KEY) === 0);
}

/**
 * A key read from an annotated parameter whose declared type, as the program
 * of the file's tsconfig checks it, can hold a string outside a closed set of
 * literals. False in a file no tsconfig lists.
 */
export function isOpenStringParameter(
  key: ESTree.Node,
  source: SourceCode,
  filename: string,
): boolean {
  if (key.type !== "Identifier") return false;
  const [definition] = resolveVariable(source, key)?.defs ?? [];
  if (
    definition?.type !== "Parameter" ||
    definition.name.type !== "Identifier" ||
    definition.name.typeAnnotation == null
  )
    return false;
  return declarationOf(key, source, filename)?.open === true;
}

function isPlainStringAnnotation(type: ESTree.TSType): boolean {
  if (type.type === "TSStringKeyword") return true;
  return (
    type.type === "TSUnionType" &&
    type.types.some((member) => member.type === "TSStringKeyword") &&
    type.types.every(
      (member) =>
        member.type === "TSStringKeyword" ||
        member.type === "TSUndefinedKeyword" ||
        member.type === "TSNullKeyword",
    )
  );
}

const PLAIN_STRING =
  ts.TypeFlags.String | ts.TypeFlags.Undefined | ts.TypeFlags.Null;

/** Whether `type` is `string`, alone or with `undefined` or `null`. */
function isPlainStringType(type: ts.Type): boolean {
  const members = type.isUnion() ? type.types : [type];
  return (
    members.some((member) => (member.flags & ts.TypeFlags.String) !== 0) &&
    members.every((member) => (member.flags & PLAIN_STRING) !== 0)
  );
}

function mayNameAnnotatedParameter(key: ts.Identifier): boolean {
  return (
    ts.findAncestor(
      key,
      (node) =>
        ts.isFunctionLike(node) &&
        node.parameters.some(
          ({ name, type }) =>
            type !== undefined && name.getText().includes(key.text),
        ),
    ) !== undefined
  );
}

/** How the program of the file's tsconfig declares the name or the member a key reads: `open` when it can hold a string outside a closed set of literals, `plainString` when it is `string`, `string | undefined` or `string | null`. */
const declaredKey = typeQuestion({
  matches: (node): node is ts.Identifier | ts.PropertyAccessExpression =>
    ts.isIdentifier(node) || ts.isPropertyAccessExpression(node),
  mayAsk: (key) =>
    (ts.isElementAccessExpression(key.parent) ||
      ts.isComputedPropertyName(key.parent)) &&
    (!ts.isIdentifier(key) || mayNameAnnotatedParameter(key)),
  answer({ checker }, key) {
    const symbol = checker.getSymbolAtLocation(
      ts.isIdentifier(key) ? key : key.name,
    );
    const declared = symbol && checker.getTypeOfSymbol(symbol);
    return {
      open: declared === undefined || isOpenKeyType(checker, declared),
      plainString: declared !== undefined && isPlainStringType(declared),
    };
  },
});

function declarationOf(
  key: ESTree.Node,
  source: SourceCode,
  filename: string,
): ReturnType<typeof declaredKey> {
  const linted = lintedSource(filename, source.text);
  const [start, end] = key.range;
  return (
    linted &&
    declaredKey(filename, linted.text, [
      start + linted.offset,
      end + linted.offset,
    ])
  );
}

/** Whether a destructured binding sits in a parameter or variable pattern that carries a type annotation, as `name` in `([name, config]: Entry)`. */
function isInAnnotatedPattern(name: ESTree.Node): boolean {
  for (let node = name.parent; node !== null; node = node.parent) {
    if (
      (node.type === "ArrayPattern" || node.type === "ObjectPattern") &&
      node.typeAnnotation != null
    )
      return true;
    if (
      node.type !== "ArrayPattern" &&
      node.type !== "ObjectPattern" &&
      node.type !== "Property" &&
      node.type !== "AssignmentPattern" &&
      node.type !== "RestElement"
    )
      return false;
  }
  return false;
}

function typedKeyIsString(
  key: ESTree.Node,
  source: SourceCode,
  filename: string,
): boolean {
  return declarationOf(key, source, filename)?.plainString === true;
}

/** A key declared `string`, `string | undefined` or `string | null`, whatever the table it reads: an annotated parameter or variable, a name destructured under an annotation, or a member whose property is declared so. */
function isDeclaredStringKey(
  key: ESTree.Node,
  source: SourceCode,
  filename: string,
): boolean {
  if (key.type === "MemberExpression")
    return (
      !key.computed &&
      key.property.type === "Identifier" &&
      typedKeyIsString(key, source, filename)
    );
  if (key.type !== "Identifier") return false;
  const [definition] = resolveVariable(source, key)?.defs ?? [];
  if (definition?.type !== "Parameter" && definition?.type !== "Variable")
    return false;
  const name = definition.name;
  if (name.type === "Identifier" && isInAnnotatedPattern(name))
    return typedKeyIsString(key, source, filename);
  const annotation =
    name.type === "Identifier" && "typeAnnotation" in name
      ? name.typeAnnotation?.typeAnnotation
      : undefined;
  return annotation != null && isPlainStringAnnotation(annotation);
}

/** Whether a call argument is the key: the same variable, or the same member text. */
type KeyMatch = (argument: ESTree.Node) => boolean;

function keyMatch(key: ESTree.Node, source: SourceCode): KeyMatch {
  if (key.type !== "Identifier") {
    const text = source.getText(key);
    return (argument) => source.getText(argument) === text;
  }
  const variable = resolveVariable(source, key);
  return (argument) =>
    argument.type === "Identifier" &&
    variable !== null &&
    resolveVariable(source, argument) === variable;
}

/** A call that takes the key as an argument, alone or on either side of `&&`. */
function callsWithKey(test: ESTree.Node, key: KeyMatch): boolean {
  if (test.type === "ParenthesizedExpression")
    return callsWithKey(test.expression, key);
  if (test.type === "LogicalExpression" && test.operator === "&&")
    return callsWithKey(test.left, key) || callsWithKey(test.right, key);
  return test.type === "CallExpression" && test.arguments.some(key);
}

/** Whether a call on `key` decides a conditional, `if` or `&&` whose branch holds `node`, as in `isLevelName(level) ? map[level] : fallback`. */
function isNarrowedByCall(node: ESTree.Node, key: KeyMatch): boolean {
  let child = node;
  let parent: ESTree.Node | null = node.parent;
  while (parent !== null) {
    if (
      ((parent.type === "ConditionalExpression" ||
        parent.type === "IfStatement") &&
        child === parent.consequent &&
        callsWithKey(parent.test, key)) ||
      (parent.type === "LogicalExpression" &&
        parent.operator === "&&" &&
        child === parent.right &&
        callsWithKey(parent.left, key))
    )
      return true;
    child = parent;
    parent = parent.parent;
  }
  return false;
}

/** A key declared as a plain string that no enclosing call narrows, read from a table other than `Object.prototype` and not built with a null prototype. */
export function isUnnarrowedStringKey(
  node: ESTree.Node,
  object: ESTree.Expression,
  key: ESTree.Node,
  source: SourceCode,
  filename: string,
): boolean {
  return (
    source.getText(object) !== "Object.prototype" &&
    isDeclaredStringKey(key, source, filename) &&
    !isNarrowedByCall(node, keyMatch(key, source)) &&
    !isNullPrototypeTable(object, source)
  );
}

function hasNullPrototype(object: ESTree.ObjectExpression): boolean {
  return object.properties.some(
    (property) =>
      property.type === "Property" &&
      !property.computed &&
      ((property.key.type === "Identifier" &&
        property.key.name === "__proto__") ||
        (property.key.type === "Literal" &&
          property.key.value === "__proto__")),
  );
}

/** A module-level `const` initialised with an object literal, behind `as const`, `satisfies` or a type assertion. */
export function isModuleLiteralTable(
  node: ESTree.Expression,
  source: SourceCode,
): boolean {
  if (node.type !== "Identifier") return false;
  const [definition] = resolveVariable(source, node)?.defs ?? [];
  if (
    definition?.type !== "Variable" ||
    definition.node.type !== "VariableDeclarator" ||
    definition.parent?.type !== "VariableDeclaration" ||
    definition.parent.kind !== "const" ||
    definition.node.init === null
  )
    return false;
  const owner = definition.parent.parent;
  if (
    owner.type !== "Program" &&
    !(
      owner.type === "ExportNamedDeclaration" && owner.parent.type === "Program"
    )
  )
    return false;
  let init = definition.node.init;
  while (
    init.type === "TSAsExpression" ||
    init.type === "TSSatisfiesExpression"
  )
    init = init.expression;
  const value = unwrapExpression(init);
  return value.type === "ObjectExpression" && !hasNullPrototype(value);
}
