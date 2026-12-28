import ts from "../../typescript6.ts";

import { DUPLICATE_CHECK, READ_METHOD } from "./insert-facts.ts";

/** A `throw`, or a `Promise.reject(...)` call. */
function isThrow(node: ts.Node): boolean {
  return (
    ts.isThrowStatement(node) ||
    (ts.isCallExpression(node) &&
      node.expression.getText() === "Promise.reject")
  );
}

function hasThrow(node: ts.Node): boolean {
  if (isThrow(node)) return true;
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, hasThrow) ?? false;
}

/** Whether `node` reads the table `insert` writes, by the texts the rule's own `sameTable` compares. */
function readsTable(node: ts.Node, insert: string): boolean {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    READ_METHOD.test(node.expression.name.text)
  ) {
    let receiver = node.expression.expression;
    const tables = [`${receiver.getText()}.table`, receiver.getText()];
    while (
      ts.isPropertyAccessExpression(receiver) ||
      ts.isCallExpression(receiver)
    ) {
      receiver = receiver.expression;
      tables.push(receiver.getText());
    }
    if (tables.includes(insert)) return true;
  }
  return ts.forEachChild(node, (child) => readsTable(child, insert)) ?? false;
}

function hasExit(node: ts.Node): boolean {
  if (
    (ts.isReturnStatement(node) && !hasThrow(node)) ||
    ts.isContinueStatement(node) ||
    ts.isBreakStatement(node)
  )
    return true;
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, hasExit) ?? false;
}

/** Whether a name or a literal outside every `throw` and `Promise.reject(...)` names a duplicate-key error, as `isDuplicateKey(error)` or `error.code === 11000` do. */
function namesDuplicate(node: ts.Node): boolean {
  if (isThrow(node)) return false;
  if (
    (ts.isIdentifier(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isNumericLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)) &&
    DUPLICATE_CHECK.test(node.text)
  )
    return true;
  return ts.forEachChild(node, namesDuplicate) ?? false;
}

/** A handler that rethrows nothing, or that can finish without rethrowing, through an exit or with every `throw` and `Promise.reject(...)` inside a branch, and reads the table `insert` or names a duplicate-key error outside them, as the rule's own check of a catch in one file does. A handler passed by name tolerates only when the name says so. */
function tolerates(handler: ts.Node, insert: string): boolean {
  if (
    !ts.isBlock(handler) &&
    !ts.isArrowFunction(handler) &&
    !ts.isFunctionExpression(handler)
  )
    return DUPLICATE_CHECK.test(handler.getText());
  const body = ts.isBlock(handler) ? handler : handler.body;
  if (!hasThrow(body)) return true;
  const finishes =
    !ts.isBlock(body) ||
    hasExit(body) ||
    !body.statements.some(
      (statement) =>
        ts.isThrowStatement(statement) ||
        (ts.isReturnStatement(statement) && hasThrow(statement)),
    );
  return finishes && (readsTable(body, insert) || namesDuplicate(body));
}

/** Whether `block` awaits an expression that names `name`, as `await done` or `await Promise.all([done])` do. */
function awaitsName(block: ts.Node, name: string): boolean {
  const names = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && node.text === name) ||
    (!ts.isFunctionLike(node) && (ts.forEachChild(node, names) ?? false));
  const visit = (node: ts.Node): boolean =>
    (ts.isAwaitExpression(node) && names(node.expression)) ||
    (ts.forEachChild(node, visit) ?? false);
  return visit(block);
}

/** The handler `parent` puts around `node`: the `catch` of a `try` that `settles` its value, or the argument of a `.catch`. */
function handlerOf(
  node: ts.Node,
  parent: ts.Node,
  settles: () => boolean,
): ts.Node | undefined {
  if (ts.isTryStatement(parent))
    return parent.tryBlock === node && settles()
      ? parent.catchClause?.block
      : undefined;
  return ts.isPropertyAccessExpression(parent) &&
    parent.expression === node &&
    parent.name.text === "catch" &&
    ts.isCallExpression(parent.parent)
    ? parent.parent.arguments[0]
    : undefined;
}

/** Whether a tolerant catch holds the insert into `table`: a `.catch` on its value, or a `try` around it that awaits it, directly or through the `const` it is bound to, seen through callbacks handed to a call. */
export function isCaught(call: ts.CallExpression, table: string): boolean {
  let node: ts.Node = call;
  let awaited = false;
  let bound: string | undefined;
  for (let parent = node.parent; parent !== undefined; parent = node.parent) {
    awaited ||= ts.isAwaitExpression(parent);
    if (
      ts.isVariableDeclaration(parent) &&
      parent.initializer === node &&
      ts.isIdentifier(parent.name)
    )
      bound ??= parent.name.text;
    const [block, name, settled] = [node, bound, awaited];
    const handler = handlerOf(
      node,
      parent,
      () => settled || (name !== undefined && awaitsName(block, name)),
    );
    if (handler !== undefined && tolerates(handler, table)) return true;
    if (ts.isFunctionLike(parent)) {
      if (!ts.isCallExpression(parent.parent)) return false;
      awaited = false;
      bound = undefined;
    }
    node = parent;
  }
  return false;
}
