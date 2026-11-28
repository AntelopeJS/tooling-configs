import type { ESTree, SourceCode } from "@oxlint/plugins";

import { argumentParameters } from "../anti-slop/shared/function-parameters.ts";
import {
  argumentAt,
  calledMethod,
  importedFunction,
  type Imported,
  type Scope,
} from "./call-sites.ts";
import { INSERT_METHOD, isUpsert } from "./insert-arguments.ts";
import { resolveVariable } from "./local-types.ts";
import {
  calledFunction,
  type Conditional,
  readBinding,
  type ReadSubject,
} from "./read-decision.ts";
import { memberName } from "./shared.ts";

/** The methods that read rows: `get`, `getAll`, `count`, `find`, `findOne`, `getBy…` and `findBy…`. */
export const READ_METHOD =
  /^(?:get|getAll|count|find|findOne|(?:get|find)By(?:[A-Z]\w*)?)$/u;
const INLINE_CALLBACK_METHODS = new Set([
  "map",
  "flatMap",
  "forEach",
  "filter",
  "reduce",
  "some",
  "every",
  "then",
  "catch",
  "finally",
]);
export const DUPLICATE_CHECK =
  /duplicate|unique|conflict|E11000|^11000$|23505|ER_DUP_ENTRY/iu;

export type Range = readonly [number, number];

export interface Read extends ReadSubject {
  range: Range;
  scope: Scope;
  receiver: string;
  receivers: ReadonlySet<string>;
}

/** A call to a function of this file by its name, such as `createAsset(target, file)`, or to a method of its class, such as `this.write(token)`. */
export interface Site {
  call: ESTree.CallExpression;
  scope: Scope;
  name: string;
  target: Scope;
}

/** A call to a function another file exports, such as `createRow(t, row)` after `import { createRow } from "./rows"`. */
export interface ImportSite {
  call: ESTree.CallExpression;
  scope: Scope;
  name: string;
  imported: Imported;
}

export interface Insert {
  call: ESTree.CallExpression;
  scope: Scope;
  callee: ESTree.MemberExpression;
  receiver: string;
  root: string | null;
}

export function contains(outer: Range, inner: Range): boolean {
  return outer[0] <= inner[0] && inner[1] <= outer[1];
}

export function isScope(node: ESTree.Node): node is Scope {
  return (
    node.type === "Program" ||
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}

export function enclosingScope(node: ESTree.Node): Scope | null {
  let current = node.parent;
  while (current !== null) {
    if (isScope(current)) return current;
    current = current.parent;
  }
  return null;
}

/** A callback that runs while its caller waits: handed to `map`, `then` or the like, or to a call whose value the caller awaits or returns. A handler registered by `app.post(...)` or wrapped by `export const POST = withAuth(...)` runs later, on its own. */
function isInlineCallback(scope: Scope): boolean {
  const call = scope.parent;
  if (
    scope.type === "Program" ||
    scope.type === "FunctionDeclaration" ||
    call?.type !== "CallExpression" ||
    !call.arguments.some((argument) => argument === scope)
  )
    return false;
  const method =
    call.callee.type === "MemberExpression" ? memberName(call.callee) : null;
  return (
    (method !== null && INLINE_CALLBACK_METHODS.has(method)) || isAwaited(call)
  );
}

/** Whether the call's value reaches an `await` or a `return`, through array elements, call arguments, `?.` or a `.then` chain, or is the body of an inline arrow. */
function isAwaited(call: ESTree.CallExpression): boolean {
  let node: ESTree.Node = call;
  let parent: ESTree.Node | null = node.parent;
  while (parent !== null) {
    if (parent.type === "AwaitExpression" || parent.type === "ReturnStatement")
      return true;
    if (parent.type === "ArrowFunctionExpression" && parent.body === node)
      return isInlineCallback(parent);
    const carries =
      parent.type === "ArrayExpression" ||
      parent.type === "ChainExpression" ||
      parent.type === "SpreadElement" ||
      parent.type === "CallExpression" ||
      (parent.type === "MemberExpression" && parent.object === node);
    if (!carries) return false;
    node = parent;
    parent = node.parent;
  }
  return false;
}

/** The function a read or an insert runs in, seen through inline callbacks such as `withRetry(() => model.getAll())` or `rows.map((row) => model.insert(row))`. */
export function runningScope(node: ESTree.Node): Scope | null {
  let scope = enclosingScope(node);
  while (scope !== null && isInlineCallback(scope))
    scope = enclosingScope(scope);
  return scope;
}

function rootName(node: ESTree.Node): string | null {
  let current: ESTree.Node = node;
  while (
    current.type === "MemberExpression" ||
    current.type === "CallExpression"
  )
    current =
      current.type === "MemberExpression" ? current.object : current.callee;
  return current.type === "Identifier" ? current.name : null;
}

export function declares(scope: Scope, name: string): boolean {
  return (
    scope.type !== "Program" &&
    argumentParameters(scope).some(
      (param) => param.type === "Identifier" && param.name === name,
    )
  );
}

function calledMember(
  node: ESTree.CallExpression,
  methods: RegExp,
): ESTree.MemberExpression | null {
  if (node.callee.type !== "MemberExpression") return null;
  const name = memberName(node.callee);
  return name !== null && methods.test(name) ? node.callee : null;
}

/** What one file's traversal collected, read once it ends. */
export interface Facts {
  reads: Read[];
  inserts: Insert[];
  duplicateChecks: Range[];
  throwRanges: Range[];
  throwBlocks: ESTree.Node[];
  exits: ESTree.Node[];
  conditionals: Conditional[];
  sites: Site[];
  imports: ImportSite[];
  /** The methods a `this.name` hands on without calling, which calls of the file alone no longer reach. */
  handedMethods: Set<string>;
  readonly filename: string;
  readonly source: SourceCode;
  text: (node: ESTree.Node) => string;
}

function receiverChain(facts: Facts, start: ESTree.Node): Set<string> {
  const texts = new Set<string>();
  let current: ESTree.Node | null = start;
  while (current !== null) {
    texts.add(facts.text(current));
    if (current.type === "CallExpression") current = current.callee;
    else if (current.type === "MemberExpression") current = current.object;
    else current = null;
  }
  return texts;
}

export function collectCall(facts: Facts, node: ESTree.CallExpression): void {
  if (facts.text(node.callee) === "Promise.reject") {
    facts.throwRanges.push(node.range);
    const statement = node.parent;
    if (statement?.type === "ReturnStatement" && statement.parent !== null)
      facts.throwBlocks.push(statement.parent);
  }
  const scope = runningScope(node);
  if (scope === null) return;
  const target =
    node.callee.type === "Identifier"
      ? calledFunction(facts.source, node.callee)
      : calledMethod(node);
  const name = facts.text(node.callee);
  if (target !== null) facts.sites.push({ call: node, scope, name, target });
  const imported =
    target === null && node.callee.type === "Identifier"
      ? importedFunction(facts.source, node.callee)
      : null;
  if (imported !== null)
    facts.imports.push({ call: node, scope, name, imported });
  const read = calledMember(node, READ_METHOD);
  if (read !== null) {
    facts.reads.push({
      call: node,
      binding: readBinding(facts.source, node),
      range: node.range,
      scope,
      receiver: facts.text(read.object),
      receivers: receiverChain(facts, read.object),
    });
  }
  const insert = calledMember(node, INSERT_METHOD);
  if (insert !== null && !isUpsert(node)) {
    facts.inserts.push({
      call: node,
      scope,
      callee: insert,
      receiver: facts.text(insert.object),
      root: rootName(insert.object),
    });
  }
}

/** `model.get` and `model.insert` touch one table, and so do `model.get` and the model's raw `model.table.insert`, but not `db.table("a")` and `db.table("b")`, nor `this.get` and `this.audit.insert`. */
export function sameTable(
  read: Read,
  insert: Pick<Insert, "receiver">,
): boolean {
  return (
    read.receivers.has(insert.receiver) ||
    insert.receiver === `${read.receiver}.table`
  );
}

/** The table an insert in `site`'s target writes, as `site`'s function names it: a receiver rooted at a parameter takes the argument the call passes there, so `model` in `add(model, id)` called as `add(auditModel, id)` is `auditModel`. A receiver rooted elsewhere, or at a parameter the call passes no plain argument for, stays as it is. */
export function receiverAt(
  facts: Facts,
  target: Pick<Insert, "receiver" | "root">,
  site: Site,
): Pick<Insert, "receiver" | "root"> {
  const { root } = target;
  if (root === null || site.target.type === "Program") return target;
  const index = argumentParameters(site.target).findIndex((parameter) => {
    const binding =
      parameter.type === "AssignmentPattern" ? parameter.left : parameter;
    return binding.type === "Identifier" && binding.name === root;
  });
  const argument =
    index === -1 ? null : argumentAt(site.call, { index, path: [] });
  return argument === null
    ? target
    : {
        receiver: `${facts.text(argument)}${target.receiver.slice(root.length)}`,
        root: rootName(argument),
      };
}

function carries(parent: ESTree.Node, node: ESTree.Node): boolean {
  switch (parent.type) {
    case "ArrayExpression":
    case "ChainExpression":
    case "SpreadElement":
    case "CallExpression":
    case "ParenthesizedExpression":
    case "LogicalExpression":
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression":
    case "TSTypeAssertion":
      return true;
    case "ConditionalExpression":
      return parent.test !== node;
    case "MemberExpression":
      return parent.object === node;
    case "ArrowFunctionExpression":
      return parent.body === node;
    default:
      return false;
  }
}

/** Whether `block` waits for the value of `start` to settle, so a rejection reaches the `catch` of its `try`: an `await` in it takes the value through arrays, call arguments, members, `?.`, conditions, parentheses, type assertions, a `const` it is bound to, or the body or `return` of a callback. */
export function settlesIn(
  source: SourceCode,
  start: ESTree.Node,
  block: ESTree.Node,
  seen: Set<ESTree.Node> = new Set(),
): boolean {
  let node: ESTree.Node = start;
  for (
    let parent: ESTree.Node | null = node.parent;
    parent !== null && node !== block && !seen.has(node);
    parent = node.parent
  ) {
    seen.add(node);
    if (parent.type === "AwaitExpression") return true;
    if (
      parent.type === "VariableDeclarator" &&
      parent.init === node &&
      parent.id.type === "Identifier"
    )
      return (resolveVariable(source, parent.id)?.references ?? []).some(
        (reference) =>
          !reference.init &&
          contains(block.range, reference.identifier.range) &&
          settlesIn(source, reference.identifier, block, seen),
      );
    if (parent.type === "ReturnStatement") {
      const callback = enclosingScope(parent);
      if (
        callback === null ||
        callback.type === "Program" ||
        callback.type === "FunctionDeclaration" ||
        !contains(block.range, callback.range)
      )
        return false;
      node = callback;
      continue;
    }
    if (!carries(parent, node)) return false;
    node = parent;
  }
  return false;
}

/** Whether `scope` reads the insert's table, itself or through the functions of this file it calls. */
function readsTable(
  facts: Facts,
  scope: Scope,
  insert: Pick<Insert, "receiver">,
  seen: Set<Scope>,
): boolean {
  if (seen.has(scope)) return false;
  seen.add(scope);
  return (
    facts.reads.some(
      (read) => read.scope === scope && sameTable(read, insert),
    ) ||
    facts.sites.some(
      (site) =>
        site.scope === scope && readsTable(facts, site.target, insert, seen),
    )
  );
}

/** Whether the code in `range` reads the insert's table, itself or through a function of this file it calls, as `const winner = await this.current()` does. */
export function readsBack(
  facts: Facts,
  range: Range,
  insert: Pick<Insert, "receiver">,
): boolean {
  return (
    facts.reads.some(
      (read) => contains(range, read.range) && sameTable(read, insert),
    ) ||
    facts.sites.some(
      (site) =>
        contains(range, site.call.range) &&
        readsTable(facts, site.target, insert, new Set()),
    )
  );
}

/** Empty facts that read the linted file from `context` once a file is linted. */
export function newFacts(context: {
  readonly filename: string;
  readonly sourceCode: SourceCode;
}): Facts {
  return {
    reads: [],
    inserts: [],
    duplicateChecks: [],
    throwRanges: [],
    throwBlocks: [],
    exits: [],
    conditionals: [],
    sites: [],
    imports: [],
    handedMethods: new Set(),
    get filename() {
      return context.filename;
    },
    get source() {
      return context.sourceCode;
    },
    text: (node) => context.sourceCode.getText(node),
  };
}
