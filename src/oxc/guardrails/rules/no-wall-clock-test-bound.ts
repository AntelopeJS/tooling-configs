import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";
import { unwrapExpression } from "../local-types.ts";
import { callName, isAssertion, matcherChain, memberName } from "../shared.ts";

const CLOCK_READS = new Set(["Date.now", "performance.now"]);
const ORDERINGS = new Set(["<", "<=", ">", ">="]);
/** The matchers of chai's `expect` and `assert` and of jest that place a number against a limit. Equality is left out, since only a faked clock can pass it. */
const LIMIT_MATCHERS = new Set([
  "above",
  "approximately",
  "below",
  "closeTo",
  "greaterThan",
  "greaterThanOrEqual",
  "gt",
  "gte",
  "isAbove",
  "isAtLeast",
  "isAtMost",
  "isBelow",
  "least",
  "lessThan",
  "lessThanOrEqual",
  "lt",
  "lte",
  "most",
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "within",
]);

type Operand = ESTree.Argument | ESTree.PrivateIdentifier | undefined;

function expressionOf(node: Operand): ESTree.Expression | null {
  return node === undefined ||
    node.type === "SpreadElement" ||
    node.type === "PrivateIdentifier"
    ? null
    : unwrapExpression(node);
}

function isClockRead(node: Operand): boolean {
  const read = expressionOf(node);
  if (read?.type !== "CallExpression") return false;
  const name = callName(read.callee);
  return name !== null && CLOCK_READS.has(name);
}

/** Whether `node` is `Date.now() - started`, or arithmetic that starts from it such as `(performance.now() - started) / 1000`. */
function isElapsed(node: Operand): boolean {
  const value = expressionOf(node);
  return (
    value?.type === "BinaryExpression" &&
    ((value.operator === "-" && isClockRead(value.left)) ||
      isElapsed(value.left))
  );
}

function limitsElapsed(node: Operand): boolean {
  const condition = expressionOf(node);
  if (condition?.type === "LogicalExpression")
    return limitsElapsed(condition.left) || limitsElapsed(condition.right);
  return (
    condition?.type === "BinaryExpression" &&
    ORDERINGS.has(condition.operator) &&
    isElapsed(condition.left)
  );
}

function isWallClockBound(node: ESTree.CallExpression): boolean {
  const chain = matcherChain(node);
  if (chain === null && !isAssertion(node)) return false;
  const matcher =
    node.callee.type === "MemberExpression" ? memberName(node.callee) : null;
  return matcher !== null && LIMIT_MATCHERS.has(matcher)
    ? isElapsed((chain?.expect ?? node).arguments[0])
    : node.arguments.some(limitsElapsed);
}

/** Wall time measures the load of the host along with the code, so a test asserts what the code answered instead. */
export const noWallClockTestBoundRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow assertions that hold the time elapsed on the wall clock to a limit.",
    },
    messages: {
      wallClock:
        "Wall time grows with the load of the runner, and a timer can fire a millisecond early, so this limit fails on code that works. Assert the answer only the right path gives, fake the clock and assert the exact time, or limit the CPU time `process.cpuUsage()` reads.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (isWallClockBound(node))
          context.report({ node, messageId: "wallClock" });
      },
    };
  },
});
