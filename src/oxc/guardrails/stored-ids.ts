import type { ESTree, SourceCode } from "@oxlint/plugins";
import ts from "../../typescript6.ts";

import { isFresh } from "./fresh-arguments.ts";
import { keyMember } from "./insert-arguments.ts";
import { isWrapper, typeQuestion, type TypedFile } from "./type-checker.ts";
import { lintedSource } from "./vue-script.ts";
import { isTestFile, workspaceRoot } from "./workspace-calls.ts";

/** A property as its declarations name it, whichever symbol an access resolves to: a union, an instantiated generic or a mapped type gives each access a symbol of its own over the same declarations. */
interface Property {
  name: string;
  declarations: ReadonlySet<ts.Declaration>;
}

/** Each program's verdicts, keyed by the whole set of declarations a key resolves to. */
const verdicts = new WeakMap<ts.Program, Map<string, boolean>>();

function declarationsKey(declarations: readonly ts.Declaration[]): string {
  return declarations
    .map(
      (declaration) =>
        `${declaration.getSourceFile().fileName}:${declaration.pos}`,
    )
    .toSorted()
    .join("\0");
}

function sharesDeclaration(
  property: Property,
  symbol: ts.Symbol | undefined,
): boolean {
  return (
    symbol?.declarations?.some((declaration) =>
      property.declarations.has(declaration),
    ) ?? false
  );
}

function isOwnSource(program: ts.Program, file: ts.SourceFile): boolean {
  return (
    !file.isDeclarationFile && !program.isSourceFileFromExternalLibrary(file)
  );
}

/** A field of an interface, a type literal or a class of this workspace, which only an assignment, an object literal or its own initializer can write. */
function isOwnField(program: ts.Program, declaration: ts.Declaration): boolean {
  return (
    (ts.isPropertySignature(declaration) ||
      ts.isPropertyDeclaration(declaration)) &&
    isOwnSource(program, declaration.getSourceFile())
  );
}

/** A property name that spells `text`: an identifier, a string literal, or a computed string literal such as `["tenantId"]`. */
function isNamed(name: ts.PropertyName, text: string): boolean {
  const spelled = ts.isComputedPropertyName(name) ? name.expression : name;
  return (
    (ts.isIdentifier(spelled) || ts.isStringLiteralLike(spelled)) &&
    spelled.text === text
  );
}

/** Whether a value of `type` holds the property: one of its fields shares a declaration with it. */
function typeHolds(
  checker: ts.TypeChecker,
  type: ts.Type,
  property: Property,
): boolean {
  return sharesDeclaration(
    property,
    checker.getPropertyOfType(checker.getNonNullableType(type), property.name),
  );
}

/** The target an assignment writes the property of: `x` in `x.name = …` or `x["name"] = …`. */
function assignedTarget(
  left: ts.Expression,
  property: Property,
): ts.Expression | undefined {
  if (ts.isPropertyAccessExpression(left))
    return left.name.text === property.name ? left.expression : undefined;
  return ts.isElementAccessExpression(left) &&
    ts.isStringLiteralLike(left.argumentExpression) &&
    left.argumentExpression.text === property.name
    ? left.expression
    : undefined;
}

/** The assignments that leave the property holding its old value or the right side, as `=` and `??=` do, and not one derived from both, as `+=` does. */
const STORING_ASSIGNMENTS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
]);

function isAssignmentToken(kind: ts.SyntaxKind): boolean {
  return (
    kind >= ts.SyntaxKind.FirstAssignment &&
    kind <= ts.SyntaxKind.LastAssignment
  );
}

/** Whether the object literal writes into a type that declares the property: typed by it as an argument, a return value or the value of an annotated name, or copied by `Object.assign` onto a target of it. */
function isTypedByProperty(
  checker: ts.TypeChecker,
  literal: ts.ObjectLiteralExpression,
  property: Property,
): boolean {
  const contextual = checker.getContextualType(literal);
  if (contextual !== undefined && typeHolds(checker, contextual, property))
    return true;
  const call = literal.parent;
  const [target] = ts.isCallExpression(call) ? call.arguments : [];
  return (
    ts.isCallExpression(call) &&
    target !== undefined &&
    target !== literal &&
    call.expression.getText() === "Object.assign" &&
    typeHolds(checker, checker.getTypeAtLocation(target), property)
  );
}

/** The value `node` stores into the property, the assignment itself when its operator derives the value from the old one, or undefined when `node` writes something else. */
function writtenBy(
  checker: ts.TypeChecker,
  node: ts.Node,
  property: Property,
): ts.Expression | undefined {
  const target =
    ts.isBinaryExpression(node) && isAssignmentToken(node.operatorToken.kind)
      ? assignedTarget(node.left, property)
      : undefined;
  if (
    ts.isBinaryExpression(node) &&
    target !== undefined &&
    typeHolds(checker, checker.getTypeAtLocation(target), property)
  )
    return STORING_ASSIGNMENTS.has(node.operatorToken.kind) ? node.right : node;
  if (
    (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
    isNamed(node.name, property.name) &&
    ts.isObjectLiteralExpression(node.parent) &&
    isTypedByProperty(checker, node.parent, property)
  )
    return ts.isPropertyAssignment(node) ? node.initializer : node.name;
  if (
    ts.isPropertyDeclaration(node) &&
    node.initializer !== undefined &&
    isNamed(node.name, property.name) &&
    sharesDeclaration(property, checker.getSymbolAtLocation(node.name))
  )
    return node.initializer;
  return undefined;
}

function writtenValues(
  checker: ts.TypeChecker,
  file: ts.SourceFile,
  property: Property,
): ts.Expression[] {
  const values: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    const value = writtenBy(checker, node, property);
    if (value !== undefined) values.push(value);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return values;
}

/** Whether the workspace writes the property outside its tests and every write stores a fresh `randomUUID()`. */
function onlyStoresFresh(typed: TypedFile, property: Property): boolean {
  const { checker, program, sourceFile } = typed;
  const root = workspaceRoot(sourceFile.fileName);
  let written = false;
  for (const file of program.getSourceFiles()) {
    if (!isOwnSource(program, file) || isTestFile(root, file.fileName))
      continue;
    const values = writtenValues(checker, file, property);
    if (!values.every((value) => isFresh(value, file))) return false;
    written ||= values.length > 0;
  }
  return written;
}

/** Whether a source file inserts a row whose `_id` is `access`, itself or through the name it initialises. */
function mayKeyRow(access: ts.PropertyAccessExpression): boolean {
  let value: ts.Expression = access;
  while (isWrapper(value.parent)) value = value.parent;
  const { parent } = value;
  const { fileName, text } = access.getSourceFile();
  const keys = ts.isVariableDeclaration(parent)
    ? text.includes(`_id: ${parent.name.getText()}`)
    : ts.isPropertyAssignment(parent) && isNamed(parent.name, "_id");
  return (
    keys &&
    text.includes(".insert(") &&
    !isTestFile(workspaceRoot(fileName), fileName)
  );
}

/** Whether a member names a field of this workspace that only ever stores a fresh `randomUUID()`. */
const storesFresh = typeQuestion({
  matches: ts.isPropertyAccessExpression,
  mayAsk: mayKeyRow,
  answer(typed, access) {
    const { checker, program } = typed;
    const { declarations = [] } =
      checker.getSymbolAtLocation(access.name) ?? {};
    if (
      declarations.length === 0 ||
      !declarations.every((declaration) => isOwnField(program, declaration))
    )
      return false;
    const known = verdicts.get(program) ?? new Map<string, boolean>();
    verdicts.set(program, known);
    const cacheKey = declarationsKey(declarations);
    const verdict =
      known.get(cacheKey) ??
      onlyStoresFresh(typed, {
        name: access.name.text,
        declarations: new Set(declarations),
      });
    known.set(cacheKey, verdict);
    return verdict;
  },
});

/**
 * Whether a key is a member, such as `handles.tenantId`, or a name bound once
 * to one, whose field the program of the file's tsconfig writes only with a
 * fresh `randomUUID()`: the type checker resolves it to a field of this
 * workspace, and every write of that field in that program outside the tests
 * stores one. The writes read are assignments, by name or string element,
 * field initializers, and properties of object literals typed by the field's
 * type or copied onto it by `Object.assign`. A value that reaches the field
 * through another type, `any`, or a file the tsconfig does not list is not
 * seen. False when no tsconfig lists the file.
 */
export function isStoredFresh(
  source: SourceCode,
  filename: string,
  key: ESTree.Expression,
): boolean {
  const member = keyMember(source, key);
  const linted =
    member === null ? undefined : lintedSource(filename, source.text);
  const [start, end] = member?.range ?? [0, 0];
  return (
    linted !== undefined &&
    storesFresh(filename, linted.text, [
      start + linted.offset,
      end + linted.offset,
    ]) === true
  );
}
