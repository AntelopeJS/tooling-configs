import type { ESTree, SourceCode } from "@oxlint/plugins";

import { argumentParameters } from "../anti-slop/shared/function-parameters.ts";
import { resolveVariable } from "./local-types.ts";

/** A function a call can run: the whole module, a function, or an arrow. */
export type Scope =
  | ESTree.Program
  | ESTree.Function
  | ESTree.ArrowFunctionExpression;

/** Where a value sits in a function's arguments: the parameter at `index`, then the properties of `path`, as `input.jobId` is property `jobId` of parameter 0. */
export interface Route {
  index: number;
  path: readonly string[];
}

/** A function imported by name, as `createRow` in `import { createRow } from "./rows"`. */
export interface Imported {
  specifier: string;
  name: string;
}

/** The name a function is called by: its declaration's, its variable's or its method's. */
interface Named {
  name: string;
  /** Whether only the calls of this file reach it: a private method, or an unexported function the file only calls. */
  local: boolean;
}

function propertyName(key: ESTree.Node): string | null {
  if (key.type === "Identifier" || key.type === "PrivateIdentifier")
    return key.name;
  return key.type === "Literal" ? String(key.value) : null;
}

/** The method of the enclosing class that `this.name(...)` runs from a method or a field initializer of the same staticness, seen through arrows, which keep `this`. */
export function calledMethod(call: ESTree.CallExpression): Scope | null {
  const { callee } = call;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.object.type !== "ThisExpression"
  )
    return null;
  const owner = classMember(call);
  const name = propertyName(callee.property);
  if (owner === null) return null;
  for (const member of owner.body.body)
    if (
      member.type === "MethodDefinition" &&
      member.kind === "method" &&
      !member.computed &&
      member.static === owner.static &&
      propertyName(member.key) === name &&
      member.value.body !== null
    )
      return member.value;
  return null;
}

/** The class body whose method or field initializer `node` runs in, seen through arrows, and whether that member is static. */
function classMember(
  node: ESTree.Node,
): { body: ESTree.ClassBody; static: boolean } | null {
  let current: ESTree.Node | null = node.parent;
  while (
    current !== null &&
    current.type !== "FunctionExpression" &&
    current.type !== "PropertyDefinition"
  ) {
    if (current.type === "FunctionDeclaration") return null;
    current = current.parent;
  }
  const owner =
    current?.type === "FunctionExpression" ? current.parent : current;
  if (
    (owner?.type !== "MethodDefinition" &&
      owner?.type !== "PropertyDefinition") ||
    owner.parent.type !== "ClassBody"
  )
    return null;
  return { body: owner.parent, static: owner.static };
}

function enclosingClass(node: ESTree.Node): ESTree.ClassBody | null {
  let current = node.parent;
  while (current !== null && current.type !== "ClassBody")
    current = current.parent;
  return current;
}

/** Whether `object` holds the class `owner` belongs to or one of its instances: the class's own name, or a name declared with the class as its type, as `other: M`. */
function holdsClass(
  source: SourceCode,
  object: ESTree.Expression,
  owner: ESTree.ClassBody,
): boolean {
  const declaration = owner.parent;
  const className =
    declaration.type === "ClassDeclaration" ||
    declaration.type === "ClassExpression"
      ? declaration.id?.name
      : undefined;
  if (object.type !== "Identifier" || className === undefined) return false;
  if (object.name === className) return true;
  const [definition] = resolveVariable(source, object)?.defs ?? [];
  const annotation =
    definition?.name.type === "Identifier"
      ? definition.name.typeAnnotation?.typeAnnotation
      : undefined;
  return (
    annotation?.type === "TSTypeReference" &&
    annotation.typeName.type === "Identifier" &&
    annotation.typeName.name === className
  );
}

/** The name of a method that `this.name` hands on uncalled, as `rows.map(this.write.bind(this))` does, or that the class or another instance reaches inside it, as `M.write(id)`, `other.write(id)` with `other: M`, or `other.#write(id)` do. */
export function handedMethod(
  source: SourceCode,
  node: ESTree.MemberExpression,
): string | null {
  const name =
    node.computed && node.property.type !== "Literal"
      ? null
      : propertyName(node.property);
  if (name === null) return null;
  const parent = node.parent;
  if (node.object.type === "ThisExpression")
    return !node.computed &&
      parent?.type === "CallExpression" &&
      parent.callee === node
      ? null
      : name;
  const owner = enclosingClass(node);
  return owner !== null &&
    (node.property.type === "PrivateIdentifier" ||
      holdsClass(source, node.object, owner)) &&
    owner.body.some(
      (member) =>
        member.type === "MethodDefinition" &&
        !member.computed &&
        propertyName(member.key) === name,
    )
    ? name
    : null;
}

/** The import a plain call's name binds, unless it imports a type or a default export. */
export function importedFunction(
  source: SourceCode,
  callee: ESTree.IdentifierReference,
): Imported | null {
  const [definition] = resolveVariable(source, callee)?.defs ?? [];
  if (
    definition?.type !== "ImportBinding" ||
    definition.node.type !== "ImportSpecifier" ||
    definition.node.importKind === "type" ||
    definition.parent?.type !== "ImportDeclaration" ||
    definition.parent.importKind === "type"
  )
    return null;
  const { imported } = definition.node;
  return {
    specifier: definition.parent.source.value,
    name: imported.type === "Identifier" ? imported.name : imported.value,
  };
}

function isCallee(identifier: ESTree.Node): boolean {
  const parent = identifier.parent;
  return parent?.type === "CallExpression" && parent.callee === identifier;
}

function isExport(node: ESTree.Node | null): boolean {
  return (
    node?.type === "ExportNamedDeclaration" ||
    node?.type === "ExportDefaultDeclaration"
  );
}

/** Whether the file calls `id` and does nothing else with it: no export, no reference that hands it on. */
function onlyCalled(
  source: SourceCode,
  id: ESTree.BindingIdentifier,
  declaration: ESTree.Node,
): boolean {
  const references =
    resolveVariable(source, id)?.references.filter(
      (reference) => !reference.init,
    ) ?? [];
  return (
    !isExport(declaration.parent) &&
    references.length > 0 &&
    references.every((reference) => isCallee(reference.identifier))
  );
}

/** The name `scope` is called by, or null for the module and for a function no name holds, such as a callback. */
export function calledName(source: SourceCode, scope: Scope): Named | null {
  const parent = scope.parent;
  if (scope.type === "FunctionDeclaration")
    return scope.id
      ? { name: scope.id.name, local: onlyCalled(source, scope.id, scope) }
      : null;
  if (parent?.type === "MethodDefinition" && !parent.computed) {
    const name = propertyName(parent.key);
    return name === null
      ? null
      : {
          name,
          local:
            parent.accessibility === "private" ||
            parent.key.type === "PrivateIdentifier",
        };
  }
  if (
    parent?.type === "VariableDeclarator" &&
    parent.init === scope &&
    parent.id.type === "Identifier"
  )
    return {
      name: parent.id.name,
      local: onlyCalled(source, parent.id, parent.parent ?? parent),
    };
  return null;
}

/** Where `key` comes from among `scope`'s parameters: a parameter itself, or a chain of plain properties under one. */
export function routeOf(scope: Scope, key: ESTree.Node): Route | null {
  if (scope.type === "Program") return null;
  const path: string[] = [];
  let current = key;
  while (current.type === "MemberExpression" && !current.computed) {
    const name = propertyName(current.property);
    if (name === null) return null;
    path.unshift(name);
    current = current.object;
  }
  if (current.type !== "Identifier") return null;
  const { name } = current;
  const index = argumentParameters(scope).findIndex(
    (parameter) => parameter.type === "Identifier" && parameter.name === name,
  );
  return index === -1 ? null : { index, path };
}

/** The value a call passes at `route`, through object literals; null when an argument is missing, spread or not a literal. */
export function argumentAt(
  call: ESTree.CallExpression,
  route: Route,
): ESTree.Expression | null {
  const argument = call.arguments[route.index];
  if (
    argument === undefined ||
    argument.type === "SpreadElement" ||
    call.arguments
      .slice(0, route.index)
      .some((before) => before.type === "SpreadElement")
  )
    return null;
  let value: ESTree.Expression | undefined = argument;
  for (const step of route.path) {
    if (value?.type !== "ObjectExpression") return null;
    const property: ESTree.ObjectProperty | undefined = value.properties.find(
      (candidate): candidate is ESTree.ObjectProperty =>
        candidate.type === "Property" &&
        !candidate.computed &&
        propertyName(candidate.key) === step,
    );
    value = property?.value;
  }
  return value ?? null;
}
