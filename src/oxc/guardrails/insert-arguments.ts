import type { ESTree, SourceCode } from "@oxlint/plugins";

import { resolveVariable } from "./local-types.ts";
import { callName } from "./shared.ts";

/** The methods that write a new row: `insert`, `insertOne` and `insertMany`. */
export const INSERT_METHOD = /^(?:insert|insertOne|insertMany)$/u;

/** The callee of a call that returns a fresh UUID: `randomUUID` or a member named so. */
export const FRESH_ID = /(?:^|\.)randomUUID$/u;

/** A plain or quoted property key, never a computed one, such as `conflict` or `"conflict"`. */
function isProperty(
  property: ESTree.ObjectExpression["properties"][number],
  name: string,
): property is ESTree.ObjectProperty {
  return (
    property.type === "Property" &&
    !property.computed &&
    ((property.key.type === "Identifier" && property.key.name === name) ||
      (property.key.type === "Literal" && property.key.value === name))
  );
}

/** Whether an options argument sets `conflict` to anything but `"error"`, which makes the insert an upsert. */
export function isUpsert(node: ESTree.CallExpression): boolean {
  return node.arguments
    .slice(1)
    .some(
      (argument) =>
        argument.type === "ObjectExpression" &&
        argument.properties.some(
          (property) =>
            isProperty(property, "conflict") &&
            !(
              property.value.type === "Literal" &&
              property.value.value === "error"
            ),
        ),
    );
}

/** A name bound once to `randomUUID()`, which no other writer can hold. */
function isFreshId(
  source: SourceCode,
  node: ESTree.IdentifierReference,
): boolean {
  const variable = resolveVariable(source, node);
  return (
    variable !== null &&
    !variable.references.some(
      (reference) => reference.isWrite() && !reference.init,
    ) &&
    variable.defs.some(
      ({ node: def }) =>
        def.type === "VariableDeclarator" &&
        def.init?.type === "CallExpression" &&
        FRESH_ID.test(callName(def.init.callee) ?? ""),
    )
  );
}

/** The name an options argument takes `conflict` from, in either branch of a condition, as `conflict` in `insert(row, conflict ? { conflict } : undefined)`. */
export function conflictParameter(node: ESTree.CallExpression): string | null {
  const branches: ESTree.Node[] = node.arguments.slice(1);
  for (const branch of branches) {
    if (branch.type === "ConditionalExpression")
      branches.push(branch.consequent, branch.alternate);
    if (branch.type !== "ObjectExpression") continue;
    const property = branch.properties.find((candidate) =>
      isProperty(candidate, "conflict"),
    );
    if (property?.type === "Property" && property.value.type === "Identifier")
      return property.value.name;
  }
  return null;
}

/** A `randomUUID()` call, or a name bound once to one, which no other writer can hold. */
export function isFreshValue(
  source: SourceCode,
  node: ESTree.Expression,
): boolean {
  const value = keyValue(node);
  return value.type === "Identifier"
    ? isFreshId(source, value)
    : value.type === "CallExpression" &&
        FRESH_ID.test(callName(value.callee) ?? "");
}

/** The value under `?.`, `!`, `as`, `satisfies`, `<T>` and parentheses, which change neither the key nor who else holds it. */
function keyValue(node: ESTree.Expression): ESTree.Expression {
  let current = node;
  while (
    current.type === "ChainExpression" ||
    current.type === "ParenthesizedExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSTypeAssertion"
  )
    current = current.expression;
  return current;
}

/** The member a key reads, itself or through a name bound once and never reassigned: `handles.tenantId` for `tenantId` in `const tenantId = handles.tenantId`. */
export function keyMember(
  source: SourceCode,
  key: ESTree.Expression,
): ESTree.MemberExpression | null {
  const value = keyValue(key);
  if (value.type === "MemberExpression") return value;
  if (value.type !== "Identifier") return null;
  const variable = resolveVariable(source, value);
  const [definition] = variable?.defs ?? [];
  const init =
    variable?.defs.length === 1 &&
    definition?.node.type === "VariableDeclarator" &&
    !variable.references.some(
      (reference) => reference.isWrite() && !reference.init,
    )
      ? definition.node.init
      : null;
  const bound = init === null ? null : keyValue(init);
  return bound?.type === "MemberExpression" ? bound : null;
}

/** The `_id` each inserted object literal takes from a name or a member, such as `tenantId` or `creditNote.id`, which another request can hold too. */
export function naturalKeys(
  source: SourceCode,
  insert: ESTree.CallExpression,
): ESTree.Expression[] {
  const keys: ESTree.Expression[] = [];
  const [row] = insert.arguments;
  const rows =
    row?.type === "ArrayExpression"
      ? row.elements
      : row === undefined
        ? []
        : [row];
  for (const element of rows) {
    if (element?.type !== "ObjectExpression") continue;
    for (const property of element.properties) {
      if (!isProperty(property, "_id")) continue;
      const value = keyValue(property.value);
      if (
        value.type === "MemberExpression" ||
        (value.type === "Identifier" && !isFreshId(source, value))
      )
        keys.push(value);
    }
  }
  return keys;
}
