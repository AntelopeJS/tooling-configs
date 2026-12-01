import ts from "../../typescript6.ts";

import type { Route } from "./call-sites.ts";
import { FRESH_ID } from "./insert-arguments.ts";

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  )
    current = current.expression;
  return current;
}

function isFreshCall(node: ts.Expression, file: ts.SourceFile): boolean {
  return (
    ts.isCallExpression(node) && FRESH_ID.test(node.expression.getText(file))
  );
}

function binds(name: ts.BindingName, text: string): boolean {
  if (ts.isIdentifier(name)) return name.text === text;
  return name.elements.some(
    (element) => ts.isBindingElement(element) && binds(element.name, text),
  );
}

function bindsInList(
  list: ts.ForInitializer | undefined,
  text: string,
): boolean {
  return (
    list !== undefined &&
    ts.isVariableDeclarationList(list) &&
    list.declarations.some((declaration) => binds(declaration.name, text))
  );
}

/** How a statement list declares `text`: fresh for a `const` holding a `randomUUID()`, other for any other binding, undefined when it binds nothing by that name. */
function declaredIn(
  statements: ts.NodeArray<ts.Statement>,
  text: string,
  file: ts.SourceFile,
): "fresh" | "other" | undefined {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      const { declarationList } = statement;
      const declaration = declarationList.declarations.find((candidate) =>
        binds(candidate.name, text),
      );
      if (declaration === undefined) continue;
      return ts.isIdentifier(declaration.name) &&
        (declarationList.flags & ts.NodeFlags.Const) !== 0 &&
        declaration.initializer !== undefined &&
        isFreshCall(unwrap(declaration.initializer), file)
        ? "fresh"
        : "other";
    }
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name?.text === text
    )
      return "other";
    if (
      ts.isImportDeclaration(statement) &&
      statement.importClause !== undefined
    ) {
      const { name, namedBindings } = statement.importClause;
      if (
        name?.text === text ||
        (namedBindings !== undefined &&
          (ts.isNamespaceImport(namedBindings)
            ? namedBindings.name.text === text
            : namedBindings.elements.some(
                (element) => element.name.text === text,
              )))
      )
        return "other";
    }
  }
  return undefined;
}

/** Whether the binding nearest to `name` in the scopes around it is a `const` holding a `randomUUID()`; a parameter, a loop or catch variable, a destructured name or any other declaration shadows an outer one. */
function isFreshName(name: ts.Identifier, file: ts.SourceFile): boolean {
  const { text } = name;
  for (let node = name.parent; node !== undefined; node = node.parent) {
    if (
      (ts.isFunctionLike(node) &&
        node.parameters.some((parameter) => binds(parameter.name, text))) ||
      (ts.isCatchClause(node) &&
        node.variableDeclaration !== undefined &&
        binds(node.variableDeclaration.name, text)) ||
      ((ts.isForStatement(node) ||
        ts.isForOfStatement(node) ||
        ts.isForInStatement(node)) &&
        bindsInList(node.initializer, text))
    )
      return false;
    if (
      ts.isBlock(node) ||
      ts.isSourceFile(node) ||
      ts.isModuleBlock(node) ||
      ts.isCaseClause(node) ||
      ts.isDefaultClause(node)
    ) {
      const declared = declaredIn(node.statements, text, file);
      if (declared !== undefined) return declared === "fresh";
    }
  }
  return false;
}

function valueAt(
  call: ts.CallExpression,
  route: Route,
): ts.Expression | ts.Identifier | undefined {
  let value: ts.Expression | undefined = call.arguments[route.index];
  for (const step of route.path) {
    if (value === undefined) return undefined;
    const literal = unwrap(value);
    if (!ts.isObjectLiteralExpression(literal)) return undefined;
    const property = literal.properties.find(
      (candidate) =>
        candidate.name !== undefined &&
        ts.isIdentifier(candidate.name) &&
        candidate.name.text === step,
    );
    if (property !== undefined && ts.isShorthandPropertyAssignment(property))
      return property.name;
    value =
      property !== undefined && ts.isPropertyAssignment(property)
        ? property.initializer
        : undefined;
  }
  return value;
}

/** Whether `value` is a `randomUUID()` call, or a name whose nearest binding is a `const` holding one. */
export function isFresh(
  value: ts.Expression | undefined,
  file: ts.SourceFile,
): boolean {
  if (value === undefined) return false;
  const inner = unwrap(value);
  return ts.isIdentifier(inner)
    ? isFreshName(inner, file)
    : isFreshCall(inner, file);
}

/** Whether `call` passes a fresh `randomUUID()` at `route`: a call, or a name whose nearest binding is a `const` holding one. */
export function passesFresh(
  call: ts.CallExpression,
  route: Route,
  file: ts.SourceFile,
): boolean {
  return isFresh(valueAt(call, route), file);
}
