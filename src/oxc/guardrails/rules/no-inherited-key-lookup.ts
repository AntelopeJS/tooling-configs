import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";
import {
  classField,
  collectLocalTypes,
  enclosingFunction,
  parameterPredicate,
  predicateName,
  referenceName,
  resolveVariable,
  unwrapExpression,
  type LocalTypes,
} from "../local-types.ts";
import {
  isKnownKey,
  isNeverInherited,
  isStaticKey,
} from "../key-provenance.ts";
import { isNullPrototype, isNullPrototypeTable } from "../null-prototype.ts";
import {
  isModuleLiteralTable,
  isOpenStringParameter,
  isUnnarrowedStringKey,
} from "../parameter-keys.ts";
import { isOwnKeyGuarded } from "../own-key-guard.ts";

/** `dictionary`: typed to take any string key; `literal`: an untyped object literal. */
type TableKind = "dictionary" | "literal";

interface Environment {
  source: SourceCode;
  types: LocalTypes;
}

interface Candidate {
  node: ESTree.Node;
  messageId: "lookup" | "inOperator";
  table: string;
  key: string;
}

const WRAPPER_TYPES = new Set(["Readonly", "Partial", "Required"]);
const MAX_ALIAS_DEPTH = 8;

function isStringKey(type: ESTree.TSType): boolean {
  if (type.type === "TSStringKeyword") return true;
  if (type.type === "TSUnionType") return type.types.some(isStringKey);
  return (
    type.type === "TSTypeReference" && referenceName(type) === "PropertyKey"
  );
}

function hasStringIndex(members: ESTree.TSSignature[]): boolean {
  return members.some(
    (member) =>
      member.type === "TSIndexSignature" &&
      member.parameters.some((parameter) =>
        isStringKey(parameter.typeAnnotation.typeAnnotation),
      ),
  );
}

function isStringKeyedReference(
  type: ESTree.TSTypeReference,
  environment: Environment,
  depth: number,
): boolean {
  const name = referenceName(type);
  if (name === null) return false;
  const alias = environment.types.aliases.get(name);
  if (alias !== undefined)
    return isStringKeyedType(alias, environment, depth + 1);
  const declarations = environment.types.interfaces.get(name);
  if (declarations !== undefined)
    return declarations.some((declaration) =>
      hasStringIndex(declaration.body.body),
    );
  const [first] = type.typeArguments?.params ?? [];
  if (first === undefined) return false;
  if (name === "Record") return isStringKey(first);
  return (
    WRAPPER_TYPES.has(name) && isStringKeyedType(first, environment, depth + 1)
  );
}

function isStringKeyedType(
  type: ESTree.TSType,
  environment: Environment,
  depth = 0,
): boolean {
  if (depth > MAX_ALIAS_DEPTH) return false;
  switch (type.type) {
    case "TSParenthesizedType":
      return isStringKeyedType(type.typeAnnotation, environment, depth);
    case "TSTypeLiteral":
      return hasStringIndex(type.members);
    case "TSMappedType":
      return isStringKey(type.constraint);
    case "TSIntersectionType":
    case "TSUnionType":
      return type.types.some((part) =>
        isStringKeyedType(part, environment, depth),
      );
    case "TSTypeReference":
      return isStringKeyedReference(type, environment, depth);
    case "TSTypeQuery":
      return (
        type.exprName.type === "Identifier" &&
        tableKind(type.exprName, environment, depth + 1) === "dictionary"
      );
    default:
      return false;
  }
}

function initializerKind(
  init: ESTree.Expression,
  environment: Environment,
  depth: number,
): TableKind | null {
  if (init.type === "TSSatisfiesExpression")
    return isStringKeyedType(init.typeAnnotation, environment, depth)
      ? "dictionary"
      : initializerKind(init.expression, environment, depth);
  if (init.type === "TSAsExpression") {
    if (
      init.typeAnnotation.type === "TSTypeReference" &&
      referenceName(init.typeAnnotation) === "const"
    )
      return initializerKind(init.expression, environment, depth);
    return isStringKeyedType(init.typeAnnotation, environment, depth)
      ? "dictionary"
      : null;
  }
  return unwrapExpression(init).type === "ObjectExpression" ? "literal" : null;
}

function annotationOf(
  definition: Variable["defs"][number],
): ESTree.TSType | undefined {
  const name = definition.name;
  return name.type === "Identifier" && "typeAnnotation" in name
    ? (name.typeAnnotation?.typeAnnotation ?? undefined)
    : undefined;
}

function variableKind(
  variable: Variable,
  environment: Environment,
  depth: number,
): TableKind | null {
  const [definition] = variable.defs;
  if (definition === undefined) return null;
  const annotation = annotationOf(definition);
  if (definition.type === "Parameter")
    return annotation !== undefined &&
      isStringKeyedType(annotation, environment, depth)
      ? "dictionary"
      : null;
  if (
    definition.type !== "Variable" ||
    definition.node.type !== "VariableDeclarator" ||
    !holdsInitializer(definition.node.id, definition.name)
  )
    return null;
  const declared = declaredKind(
    annotation,
    definition.node.init,
    environment,
    depth,
  );
  if (
    declared !== null ||
    depth >= MAX_ALIAS_DEPTH ||
    definition.parent?.type !== "VariableDeclaration" ||
    definition.parent.kind !== "const" ||
    definition.node.init === null ||
    !isOpaqueAnnotation(annotation)
  )
    return declared;
  return tableKind(widened(definition.node.init), environment, depth + 1);
}

/** Whether a declaration gives `name` its whole initializer, or the rest of it, as `rest` in `const { a, ...rest } = table` is, and not one member. */
function holdsInitializer(
  target: ESTree.BindingPattern,
  name: ESTree.Node,
): boolean {
  return (
    target === name ||
    (target.type === "ObjectPattern" &&
      target.properties.some(
        (property) =>
          property.type === "RestElement" && property.argument === name,
      ))
  );
}

/** The value under `as unknown` and `as any` casts, which widen the type without changing the value. */
function widened(init: ESTree.Expression): ESTree.Expression {
  let value = init;
  while (
    value.type === "TSAsExpression" &&
    isOpaqueAnnotation(value.typeAnnotation)
  )
    value = value.expression;
  return value;
}

/** No annotation, `unknown` or `any`: the alias holds whatever its initializer holds. */
function isOpaqueAnnotation(annotation: ESTree.TSType | undefined): boolean {
  return (
    annotation === undefined ||
    annotation.type === "TSUnknownKeyword" ||
    annotation.type === "TSAnyKeyword"
  );
}

/** The table a field declares, given its type annotation and initializer. */
function declaredKind(
  annotation: ESTree.TSType | undefined,
  init: ESTree.Expression | null,
  environment: Environment,
  depth: number,
): TableKind | null {
  if (init !== null && isNullPrototype(init)) return null;
  if (annotation !== undefined)
    return isStringKeyedType(annotation, environment, depth)
      ? "dictionary"
      : null;
  return init === null ? null : initializerKind(init, environment, depth);
}

function fieldKind(
  node: ESTree.MemberExpression,
  environment: Environment,
  depth: number,
): TableKind | null {
  if (
    node.computed ||
    node.object.type !== "ThisExpression" ||
    node.property.type !== "Identifier"
  )
    return null;
  const field = classField(node, node.property.name);
  if (field === null) return null;
  return declaredKind(
    field.typeAnnotation?.typeAnnotation ?? undefined,
    field.value,
    environment,
    depth,
  );
}

function tableKind(
  node: ESTree.Expression | ESTree.IdentifierReference,
  environment: Environment,
  depth = 0,
): TableKind | null {
  const value = node.type === "Identifier" ? node : unwrapExpression(node);
  if (value.type === "ConditionalExpression") {
    const kinds = [value.consequent, value.alternate].map((branch) =>
      tableKind(branch, environment, depth),
    );
    if (kinds.includes("dictionary")) return "dictionary";
    return kinds.includes("literal") ? "literal" : null;
  }
  if (value.type === "MemberExpression")
    return (
      fieldKind(value, environment, depth) ??
      configRecordKind(value, environment, depth)
    );
  if (value.type !== "Identifier") return null;
  const variable = resolveVariable(environment.source, value);
  return variable === null ? null : variableKind(variable, environment, depth);
}

function signatureMembers(
  type: ESTree.TSType,
  environment: Environment,
  depth: number,
): ESTree.TSSignature[] {
  if (depth > MAX_ALIAS_DEPTH) return [];
  switch (type.type) {
    case "TSParenthesizedType":
      return signatureMembers(type.typeAnnotation, environment, depth + 1);
    case "TSTypeLiteral":
      return type.members;
    case "TSIntersectionType":
    case "TSUnionType":
      return type.types.flatMap((part) =>
        signatureMembers(part, environment, depth + 1),
      );
    case "TSTypeReference": {
      const name = referenceName(type);
      if (name === null) return [];
      const alias = environment.types.aliases.get(name);
      if (alias !== undefined)
        return signatureMembers(alias, environment, depth + 1);
      return (environment.types.interfaces.get(name) ?? []).flatMap(
        (declaration) => declaration.body.body,
      );
    }
    default:
      return [];
  }
}

/** `config.storages` where `config` is a parameter whose local type declares `storages` as a string-keyed record. */
function configRecordKind(
  node: ESTree.MemberExpression,
  environment: Environment,
  depth: number,
): TableKind | null {
  if (
    node.computed ||
    node.object.type !== "Identifier" ||
    node.property.type !== "Identifier"
  )
    return null;
  const variable = resolveVariable(environment.source, node.object);
  const [definition] = variable?.defs ?? [];
  const annotation =
    definition?.type === "Parameter" ? annotationOf(definition) : undefined;
  if (annotation === undefined) return null;
  const name = node.property.name;
  const declared = signatureMembers(annotation, environment, depth).find(
    (member) =>
      member.type === "TSPropertySignature" &&
      !member.computed &&
      member.key.type === "Identifier" &&
      member.key.name === name,
  );
  return declared?.type === "TSPropertySignature" &&
    declared.typeAnnotation != null &&
    isStringKeyedType(
      declared.typeAnnotation.typeAnnotation,
      environment,
      depth,
    )
    ? "dictionary"
    : null;
}

/** An assignment target, one inside a destructuring pattern included, or the operand of `delete`. */
function isWrite(node: ESTree.MemberExpression): boolean {
  const parent = node.parent;
  if (parent.type === "ArrayPattern" || parent.type === "RestElement")
    return true;
  if (parent.type === "AssignmentPattern") return parent.left === node;
  if (parent.type === "Property")
    return parent.value === node && parent.parent.type === "ObjectPattern";
  if (parent.type === "AssignmentExpression")
    return parent.left === node && parent.operator === "=";
  if (parent.type === "UnaryExpression") return parent.operator === "delete";
  return (
    (parent.type === "ForInStatement" || parent.type === "ForOfStatement") &&
    parent.left === node
  );
}

function isPredicateKey(node: ESTree.BinaryExpression): boolean {
  const fn = enclosingFunction(node);
  const predicate = fn === null ? null : parameterPredicate(fn);
  return (
    predicate !== null &&
    node.left.type === "Identifier" &&
    predicateName(predicate) === node.left.name
  );
}

/** The value a `const { [key]: x } = value` declaration or `({ [key]: x } = value)` assignment reads. */
function destructuredValue(
  pattern: ESTree.ObjectPattern,
): ESTree.Expression | null {
  const parent = pattern.parent;
  if (parent.type === "VariableDeclarator")
    return parent.id === pattern ? parent.init : null;
  return parent.type === "AssignmentExpression" && parent.left === pattern
    ? parent.right
    : null;
}

/** A destructured binding nothing reads or exports, such as `_removed` in `const { [key]: _removed, ...rest } = table`. */
function isDiscarded(value: ESTree.Node, source: SourceCode): boolean {
  if (value.type !== "Identifier") return false;
  const variable = resolveVariable(source, value);
  return (
    variable !== null &&
    variable.defs.every(
      (definition) =>
        definition.parent?.parent?.type !== "ExportNamedDeclaration",
    ) &&
    !variable.references.some((reference) => reference.isRead())
  );
}

/** The key under `as` casts and parentheses, so `table[key as keyof typeof table]` names `key`. */
function uncast(key: ESTree.Node): ESTree.Node {
  let value = key;
  while (
    value.type === "TSAsExpression" ||
    value.type === "ParenthesizedExpression"
  )
    value = value.expression;
  return value;
}

/** Lookups into string-keyed object tables must not answer inherited `Object.prototype` keys. */
export const noInheritedKeyLookupRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow reading a string-keyed object table with a computed key, or any object with a key declared as `string`, or testing any object with `in` and a non-literal key, without an own-key check.",
    },
    messages: {
      lookup:
        "`{{ table }}` is a string-keyed object table, so `{{ table }}[{{ key }}]` also answers keys inherited from `Object.prototype` such as `constructor` and `toString`. Store the table in a `Map` and call `.get({{ key }})`, check `Object.hasOwn({{ table }}, {{ key }})` before the read, or build the table with a null prototype (`Object.create(null)` or `{ __proto__: null, ... }`).",
      inOperator:
        "`{{ key }} in {{ table }}` is also true for keys inherited from `Object.prototype` such as `constructor` and `toString`. Use `Object.hasOwn({{ table }}, {{ key }})`, or store the table in a `Map` and call `.has({{ key }})`.",
    },
  },
  createOnce(context) {
    let environment: Environment | null = null;
    const report = (candidate: Candidate): void => {
      if (
        !isOwnKeyGuarded(
          candidate.node,
          candidate.table,
          candidate.key,
          context.sourceCode,
        )
      )
        context.report({
          node: candidate.node,
          messageId: candidate.messageId,
          data: { table: candidate.table, key: candidate.key },
        });
    };
    const lookup = (
      node: ESTree.Node,
      object: ESTree.Expression,
      key: ESTree.Node,
    ): void => {
      if (environment === null) return;
      const kind = tableKind(object, environment);
      const bare = uncast(key);
      const openTable =
        kind === "dictionary" || (kind === "literal" && bare !== key);
      const table = context.sourceCode.getText(object);
      if (
        isKnownKey(bare, table, context.sourceCode) ||
        !(
          openTable ||
          isUnnarrowedStringKey(
            node,
            object,
            key,
            environment.source,
            context.filename,
          ) ||
          (isModuleLiteralTable(object, environment.source) &&
            isOpenStringParameter(key, environment.source, context.filename))
        )
      )
        return;
      report({
        node,
        messageId: "lookup",
        table,
        key: context.sourceCode.getText(bare),
      });
    };
    return {
      Program(node) {
        environment = {
          source: context.sourceCode,
          types: collectLocalTypes(node),
        };
      },
      MemberExpression(node) {
        if (node.computed && !isWrite(node))
          lookup(node, node.object, node.property);
      },
      ObjectPattern(node) {
        const object = destructuredValue(node);
        if (object === null) return;
        for (const property of node.properties)
          if (
            property.type === "Property" &&
            property.computed &&
            !isDiscarded(property.value, context.sourceCode)
          )
            lookup(property, object, property.key);
      },
      BinaryExpression(node) {
        if (
          environment === null ||
          node.operator !== "in" ||
          isStaticKey(node.left) ||
          isPredicateKey(node) ||
          isKnownKey(
            node.left,
            context.sourceCode.getText(node.right),
            context.sourceCode,
          ) ||
          isNeverInherited(node.left, context.sourceCode) ||
          isNullPrototypeTable(node.right, context.sourceCode)
        )
          return;
        report({
          node,
          messageId: "inOperator",
          table: context.sourceCode.getText(node.right),
          key: context.sourceCode.getText(node.left),
        });
      },
    };
  },
});
