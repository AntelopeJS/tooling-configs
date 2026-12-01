import type { ESTree, SourceCode } from "@oxlint/plugins";
import ts from "../../typescript6.ts";

import { isFresh } from "./fresh-arguments.ts";
import { keyMember } from "./insert-arguments.ts";
import { nodeAt, typedFile, type TypedFile } from "./type-checker.ts";
import { isTestFile, workspaceRoot } from "./workspace-calls.ts";

/** A property as its declarations name it, whichever symbol an access resolves to: a union, an instantiated generic or a mapped type gives each access a symbol of its own over the same declarations. */
interface Property {
  name: string;
  declarations: ReadonlySet<ts.Declaration>;
}

const verdicts = new WeakMap<ts.Program, Map<ts.Declaration, boolean>>();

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

function isNamed(name: ts.PropertyName, text: string): boolean {
  return (
    (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === text
  );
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

/** Whether the object literal is typed by a type that declares the property: as an argument, a return value or the value of an annotated name. */
function isTypedByProperty(
  checker: ts.TypeChecker,
  literal: ts.ObjectLiteralExpression,
  property: Property,
): boolean {
  const contextual = checker.getContextualType(literal);
  return (
    contextual !== undefined &&
    sharesDeclaration(
      property,
      checker.getPropertyOfType(
        checker.getNonNullableType(contextual),
        property.name,
      ),
    )
  );
}

/** The value `node` stores into the property, the assignment itself when its operator derives the value from the old one, or undefined when `node` writes something else. */
function writtenBy(
  checker: ts.TypeChecker,
  node: ts.Node,
  property: Property,
): ts.Expression | undefined {
  if (
    ts.isBinaryExpression(node) &&
    isAssignmentToken(node.operatorToken.kind) &&
    ts.isPropertyAccessExpression(node.left) &&
    node.left.name.text === property.name &&
    sharesDeclaration(property, checker.getSymbolAtLocation(node.left.name))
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
  const values = program
    .getSourceFiles()
    .filter(
      (file) => isOwnSource(program, file) && !isTestFile(root, file.fileName),
    )
    .flatMap((file) => writtenValues(checker, file, property));
  return (
    values.length > 0 &&
    values.every((value) => isFresh(value, value.getSourceFile()))
  );
}

/**
 * Whether a key is a member, such as `handles.tenantId`, or a name bound once
 * to one, that only ever holds a fresh `randomUUID()`: the type checker
 * resolves it to a field of this workspace, and every write of that field
 * outside the tests is an assignment, a field initializer or a property of an
 * object literal typed by it that stores one. No other writer can hold such a
 * key, however far from its insert the id was minted. False when no tsconfig
 * lists the file.
 */
export function isStoredFresh(
  source: SourceCode,
  filename: string,
  key: ESTree.Expression,
): boolean {
  const member = keyMember(source, key);
  const typed = member === null ? undefined : typedFile(filename, source.text);
  const access =
    member === null || typed === undefined
      ? undefined
      : nodeAt(typed.sourceFile, member, ts.isPropertyAccessExpression);
  const declarations = access
    ? typed?.checker.getSymbolAtLocation(access.name)?.declarations
    : undefined;
  const [first] = declarations ?? [];
  if (
    typed === undefined ||
    access === undefined ||
    first === undefined ||
    !declarations?.every((declaration) =>
      isOwnField(typed.program, declaration),
    )
  )
    return false;
  const known =
    verdicts.get(typed.program) ?? new Map<ts.Declaration, boolean>();
  verdicts.set(typed.program, known);
  const verdict =
    known.get(first) ??
    onlyStoresFresh(typed, {
      name: access.name.text,
      declarations: new Set(declarations),
    });
  known.set(first, verdict);
  return verdict;
}
