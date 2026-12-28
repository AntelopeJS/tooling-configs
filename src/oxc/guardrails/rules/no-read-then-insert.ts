import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";
import {
  chainsFrom,
  type Conditional,
  decides,
  excludes,
  isAwaitedRead,
} from "../read-decision.ts";
import {
  argumentAt,
  calledName,
  handedMethod,
  routeOf,
  type Scope,
} from "../call-sites.ts";
import {
  collectCall,
  contains,
  declares,
  DUPLICATE_CHECK,
  enclosingScope,
  type Facts,
  type ImportSite,
  type Insert,
  isScope,
  newFacts,
  type Read,
  readsBack,
  receiverAt,
  runningScope,
  sameTable,
  settlesIn,
  type Site,
} from "../insert-facts.ts";
import {
  conflictParameter,
  isFreshValue,
  naturalKeys,
} from "../insert-arguments.ts";
import { memberName } from "../shared.ts";
import { isStoredFresh } from "../stored-ids.ts";
import { callersPassFresh, importedInserts } from "../workspace-calls.ts";
import { argumentParameters } from "../../anti-slop/shared/function-parameters.ts";

/** A catch that returns, continues or breaks in its own function without a rejection, or keeps every `throw` inside a branch, can finish without rethrowing. */
function canFinish(facts: Facts, handler: ESTree.Node): boolean {
  const own =
    handler.type === "BlockStatement" ? enclosingScope(handler) : handler;
  const block =
    handler.type === "BlockStatement"
      ? handler
      : (handler.type === "ArrowFunctionExpression" ||
            handler.type === "FunctionExpression") &&
          handler.body?.type === "BlockStatement"
        ? handler.body
        : null;
  return (
    facts.exits.some(
      (exit) =>
        contains(handler.range, exit.range) &&
        enclosingScope(exit) === own &&
        !facts.throwRanges.some((thrown) => contains(exit.range, thrown)),
    ) || !facts.throwBlocks.some((thrownIn) => thrownIn === block)
  );
}

/** A catch tolerates the lost race when it rethrows nothing, or when it can finish without rethrowing and either reads the table back or checks for a duplicate outside a `throw`. */
function recovers(
  facts: Facts,
  handler: ESTree.Node,
  insert: Pick<Insert, "receiver">,
): boolean {
  if (
    handler.type !== "BlockStatement" &&
    handler.type !== "ArrowFunctionExpression" &&
    handler.type !== "FunctionExpression"
  )
    return DUPLICATE_CHECK.test(facts.text(handler));
  const range = handler.range;
  if (!facts.throwRanges.some((thrown) => contains(range, thrown))) return true;
  if (!canFinish(facts, handler)) return false;
  return (
    readsBack(facts, range, insert) ||
    facts.duplicateChecks.some(
      (check) =>
        contains(range, check) &&
        !facts.throwRanges.some((thrown) => contains(thrown, check)),
    )
  );
}

function isHandedToHelper(
  facts: Facts,
  insert: Insert,
  child: ESTree.Node,
  parent: ESTree.Node,
): boolean {
  return (
    (child.type === "ArrowFunctionExpression" ||
      child.type === "FunctionExpression") &&
    parent.type === "CallExpression" &&
    parent.arguments.some(
      (argument) =>
        argument !== child && facts.text(argument) === insert.receiver,
    )
  );
}

function recoveryOf(
  source: SourceCode,
  site: ESTree.CallExpression,
  child: ESTree.Node,
  parent: ESTree.Node,
): ESTree.Node | null {
  if (parent.type === "TryStatement" && parent.block === child)
    return settlesIn(source, site, child)
      ? (parent.handler?.body ?? null)
      : null;
  if (
    parent.type === "MemberExpression" &&
    parent.object === child &&
    chainsFrom(child, site) &&
    memberName(parent) === "catch" &&
    parent.parent?.type === "CallExpression" &&
    parent.parent.callee === parent
  )
    return parent.parent.arguments[0] ?? null;
  return null;
}

/** Whether a catch on the way from `site` up to `stop` recovers from losing the insert into `target`'s table. */
function isCaught(
  facts: Facts,
  target: Pick<Insert, "receiver">,
  site: ESTree.CallExpression,
  stop: Scope,
): boolean {
  let child: ESTree.Node = site;
  let parent: ESTree.Node | null = child.parent;
  while (parent !== null && child !== stop) {
    const recovery = recoveryOf(facts.source, site, child, parent);
    if (recovery !== null && recovers(facts, recovery, target)) return true;
    child = parent;
    parent = child.parent;
  }
  return false;
}

/** Whether the insert's own function, after the read, shadows the read's receiver or hands the insert to a helper. */
function isShielded(
  facts: Facts,
  insert: Insert,
  stop: Scope,
  read: Read | null,
): boolean {
  let child: ESTree.Node = insert.call;
  let parent: ESTree.Node | null = child.parent;
  while (parent !== null && child !== stop) {
    if (read === null || !contains(child.range, read.range)) {
      if (
        read !== null &&
        insert.root !== null &&
        isScope(child) &&
        declares(child, insert.root)
      )
        return true;
      if (isHandedToHelper(facts, insert, child, parent)) return true;
    }
    child = parent;
    parent = child.parent;
  }
  return false;
}

/** Whether the insert is guarded on the way from `site` up to `stop`: `site` is the insert itself, or a call that reaches it. Only the insert's own function can shadow the read's receiver or hand the insert to a helper; any call on the way can recover from it. */
function isGuarded(
  facts: Facts,
  insert: Insert,
  site: ESTree.CallExpression,
  stop: Scope,
  read: Read | null,
): boolean {
  return (
    (site === insert.call && isShielded(facts, insert, stop, read)) ||
    isCaught(facts, insert, site, stop)
  );
}

/** Whether the site passes a `conflict` that makes its target's insert an upsert, as `this.write(token, "replace")` does for `insert(row, conflict ? { conflict } : undefined)`. */
function passesUpsert(insert: Insert, site: Site): boolean {
  const name = conflictParameter(insert.call);
  if (
    site.target !== insert.scope ||
    site.target.type === "Program" ||
    name === null
  )
    return false;
  const index = argumentParameters(site.target).findIndex(
    (parameter) => parameter.type === "Identifier" && parameter.name === name,
  );
  const argument = index === -1 ? undefined : site.call.arguments[index];
  return (
    argument?.type === "Literal" &&
    (argument.value === "update" || argument.value === "replace")
  );
}

function isRaced(facts: Facts, insert: Insert): boolean {
  const start = insert.call.range[0];
  return facts.reads.some(
    (read) =>
      sameTable(read, insert) &&
      read.range[1] <= start &&
      read.scope === insert.scope &&
      !excludes(read.call, insert.call) &&
      !isGuarded(facts, insert, insert.call, insert.scope, read),
  );
}

/** The unguarded inserts each function makes, in its own body or through the functions of this file it calls, grown until no call adds one so the order of a cycle does not matter. */
function reachedInserts(facts: Facts): Map<Scope, Set<Insert>> {
  const reached = new Map<Scope, Set<Insert>>();
  const of = (scope: Scope): Set<Insert> => {
    const known = reached.get(scope);
    if (known !== undefined) return known;
    const created = new Set<Insert>();
    reached.set(scope, created);
    return created;
  };
  for (const insert of facts.inserts)
    if (!isGuarded(facts, insert, insert.call, insert.scope, null))
      of(insert.scope).add(insert);
  let changed = true;
  while (changed) {
    changed = false;
    for (const site of facts.sites) {
      const into = of(site.scope);
      for (const insert of of(site.target)) {
        if (
          into.has(insert) ||
          passesUpsert(insert, site) ||
          isGuarded(facts, insert, site.call, site.scope, null)
        )
          continue;
        into.add(insert);
        changed = true;
      }
    }
  }
  return reached;
}

/** An insert a call makes when a read before it found nothing, as in `if (record) return; await createAsset(target)`. */
interface CalledInsert {
  insert: Insert;
  read: Read;
  site: Site;
}

/** The calls after an awaited read in its function that a condition on the read decides. */
function decidedCalls<T extends { call: ESTree.CallExpression; scope: Scope }>(
  facts: Facts,
  read: Read,
  calls: readonly T[],
): T[] {
  const conditionals = facts.conditionals.filter(
    (conditional) =>
      conditional.range[1] > read.range[0] &&
      runningScope(conditional) === read.scope,
  );
  return calls.filter(
    (site) =>
      site.scope === read.scope &&
      read.range[1] <= site.call.range[0] &&
      conditionals.some((conditional) =>
        decides(facts.source, read, conditional, site.call),
      ),
  );
}

function awaitedReads(facts: Facts): Read[] {
  return facts.reads.filter(({ call }) => isAwaitedRead(call));
}

function racedThroughCalls(facts: Facts): CalledInsert[] {
  const reached = reachedInserts(facts);
  return awaitedReads(facts).flatMap((read) =>
    decidedCalls(facts, read, facts.sites).flatMap((site) =>
      [...(reached.get(site.target) ?? [])]
        .filter(
          (insert) =>
            !passesUpsert(insert, site) &&
            !isGuarded(facts, insert, site.call, read.scope, null),
        )
        .map((insert) => ({ insert, read, site })),
    ),
  );
}

/** A call to another file's function that a read decides, inserting into the read's table: the table the read's receiver names, or the one the call hands it. */
interface ImportedInsert {
  read: Read;
  site: ImportSite;
  receiver: string;
}

function racedThroughImports(facts: Facts): ImportedInsert[] {
  return awaitedReads(facts).flatMap((read) =>
    decidedCalls(facts, read, facts.imports).flatMap((site) =>
      importedInserts(facts.filename, site.imported).flatMap(
        ({ parameter, receiver, suffix }) => {
          const argument =
            parameter === null ? null : site.call.arguments[parameter];
          const target = {
            receiver:
              argument == null ? receiver : `${facts.text(argument)}${suffix}`,
          };
          return sameTable(read, target) &&
            !isCaught(facts, target, site.call, read.scope)
            ? [{ read, site, receiver: target.receiver }]
            : [];
        },
      ),
    ),
  );
}

/** A keyed insert as a function on the way to it sees it: `key` is its `_id`, null once no argument carries it, and `target` the table it writes. */
interface Carried {
  key: ESTree.Expression | null;
  target: Pick<Insert, "receiver" | "root">;
  /** The functions the walk entered on the way here, outermost first. */
  path?: readonly Scope[];
}

/** How many times a self-calling function is entered on one walk: twice, so a caller that guards only the root table still meets the derived table the recursion hands down. */
const RECURSION_DEPTH = 2;

/** Whether no other writer can hold the key: a `randomUUID()` or a name bound to one, or a member that only ever stores one. */
function isFreshKey(facts: Facts, key: ESTree.Expression): boolean {
  return (
    isFreshValue(facts.source, key) ||
    isStoredFresh(facts.source, facts.filename, key)
  );
}

/** Whether a keyed insert can run with a key another writer may hold and no catch around it: from a function no guarded call of this file alone reaches, unless every caller in the workspace passes a fresh `randomUUID()`. */
function isExposed(
  facts: Facts,
  insert: Insert,
  scope: Scope,
  { key, target, path = [] }: Carried,
  seen: Map<Scope, Set<string>>,
): boolean {
  if (path.filter((entry) => entry === scope).length >= RECURSION_DEPTH)
    return false;
  const marker = `${target.receiver}\0${key === null ? "" : facts.text(key)}`;
  const visited = seen.get(scope) ?? new Set<string>();
  if ((key !== null && isFreshKey(facts, key)) || visited.has(marker))
    return false;
  visited.add(marker);
  seen.set(scope, visited);
  const route = key === null ? null : routeOf(scope, key);
  const named = calledName(facts.source, scope);
  const callers = facts.sites.filter((site) => site.target === scope);
  if (
    named === null ||
    !named.local ||
    facts.handedMethods.has(named.name) ||
    callers.length === 0
  )
    return (
      named === null ||
      route === null ||
      !callersPassFresh(facts.filename, facts.source.text, named.name, route)
    );
  const through = [...path, scope];
  return callers.some((site) => {
    const caller = receiverAt(facts, target, site);
    return (
      !passesUpsert(insert, site) &&
      !isCaught(facts, caller, site.call, site.scope) &&
      isExposed(
        facts,
        insert,
        site.scope,
        {
          key: route === null ? null : argumentAt(site.call, route),
          target: caller,
          path: through,
        },
        seen,
      )
    );
  });
}

const RACE =
  'Two replicas that start on an empty table both read nothing and both insert, so one writes a duplicate row or fails on the key. Key the row by a stable id, wrap the insert in try/catch, read the row back in the catch, and rethrow only when it is still missing, or upsert with `insert(row, { conflict: "update" })`.';

/** Writing a row that a startup read found missing races every other replica that read the same, whether the insert sits in the reading function or in a function of the file it calls only when the read found nothing. An insert of a row keyed on a natural `_id`, such as `tenantId`, races any concurrent writer of that key wherever its read sits. A catch that rethrows nothing, recognises a duplicate in a condition, or reads the row back and branches, tolerates the lost race, and so does an upsert or a helper handed the table. */
export const noReadThenInsertRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Reject an insert that follows a read of the same table, that a called function makes when a read found nothing, or that keys its row on a natural `_id`, unless a catch tolerates losing it.",
    },
    messages: {
      readThenInsert: `\`{{receiver}}\` is read and then inserted into. ${RACE}`,
      readThenCalledInsert: `\`{{read}}\` found nothing, so \`{{call}}\` runs and inserts into \`{{receiver}}\`. ${RACE}`,
      keyedInsert:
        'Insert keyed on _id: {{key}} races any concurrent writer of the same key: catch the duplicate and read the row back, or upsert with { conflict: "update" }.',
    },
  },
  createOnce(context) {
    const facts = newFacts(context);
    const exit = (node: ESTree.Node) => facts.exits.push(node);
    const conditional = (node: Conditional) => facts.conditionals.push(node);

    return {
      before() {
        for (const list of [
          facts.reads,
          facts.inserts,
          facts.duplicateChecks,
          facts.throwRanges,
          facts.throwBlocks,
          facts.exits,
          facts.conditionals,
          facts.sites,
          facts.imports,
        ])
          list.length = 0;
        facts.handedMethods.clear();
      },
      MemberExpression(node) {
        const name = handedMethod(facts.source, node);
        if (name !== null) facts.handedMethods.add(name);
      },
      ThrowStatement(node) {
        facts.throwRanges.push(node.range);
        if (node.parent !== null) facts.throwBlocks.push(node.parent);
      },
      ReturnStatement: exit,
      ContinueStatement: exit,
      BreakStatement: exit,
      IfStatement: conditional,
      ConditionalExpression: conditional,
      LogicalExpression: conditional,
      Identifier(node) {
        if (DUPLICATE_CHECK.test(node.name))
          facts.duplicateChecks.push(node.range);
      },
      TemplateLiteral(node) {
        if (node.quasis.some((quasi) => DUPLICATE_CHECK.test(quasi.value.raw)))
          facts.duplicateChecks.push(node.range);
      },
      Literal(node) {
        if (DUPLICATE_CHECK.test(String(node.value)))
          facts.duplicateChecks.push(node.range);
      },
      CallExpression(node) {
        collectCall(facts, node);
      },
      "Program:exit"() {
        const reported = new Set<Insert>();
        for (const insert of facts.inserts) {
          if (!isRaced(facts, insert)) continue;
          reported.add(insert);
          context.report({
            node: insert.callee,
            messageId: "readThenInsert",
            data: { receiver: insert.receiver },
          });
        }
        for (const { insert, read, site } of racedThroughCalls(facts)) {
          if (reported.has(insert)) continue;
          reported.add(insert);
          context.report({
            node: insert.callee,
            messageId: "readThenCalledInsert",
            data: {
              read: facts.text(read.call.callee),
              call: site.name,
              receiver: insert.receiver,
            },
          });
        }
        const reportedCalls = new Set<ESTree.CallExpression>();
        for (const { read, site, receiver } of racedThroughImports(facts)) {
          if (reportedCalls.has(site.call)) continue;
          reportedCalls.add(site.call);
          context.report({
            node: site.call.callee,
            messageId: "readThenCalledInsert",
            data: {
              read: facts.text(read.call.callee),
              call: site.name,
              receiver,
            },
          });
        }
        for (const insert of facts.inserts) {
          if (reported.has(insert)) continue;
          if (isGuarded(facts, insert, insert.call, insert.scope, null))
            continue;
          const key = naturalKeys(facts.source, insert.call).find((candidate) =>
            isExposed(
              facts,
              insert,
              insert.scope,
              { key: candidate, target: insert },
              new Map(),
            ),
          );
          if (key === undefined) continue;
          context.report({
            node: insert.callee,
            messageId: "keyedInsert",
            data: { key: facts.text(key) },
          });
        }
      },
    };
  },
});
