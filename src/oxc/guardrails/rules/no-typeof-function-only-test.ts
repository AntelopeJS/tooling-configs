import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";
import { callName, matcherChain, testAssertionVisitors } from "../shared.ts";

const functionMatchers = new Set(["toBeTypeOf", "to.be.a", "to.be.an"]);
const typeofMatchers = new Set(["toBe", "to.equal"]);
const assertTypeofMatchers = new Set(["assert.equal", "assert.strictEqual"]);

function isTypeof(node: ESTree.Argument | undefined): boolean {
  return node?.type === "UnaryExpression" && node.operator === "typeof";
}

function isFunctionString(node: ESTree.Argument | undefined): boolean {
  return node?.type === "Literal" && node.value === "function";
}

function isFunctionCheck(node: ESTree.CallExpression): boolean {
  const name = callName(node.callee);
  if (name === "assert.isFunction") return true;
  if (name !== null && assertTypeofMatchers.has(name)) {
    return isTypeof(node.arguments[0]) && isFunctionString(node.arguments[1]);
  }
  let outer = node;
  while (
    outer.parent.type === "MemberExpression" &&
    outer.parent.object === outer
  ) {
    let member = outer.parent;
    while (
      member.parent.type === "MemberExpression" &&
      member.parent.object === member
    )
      member = member.parent;
    if (
      member.parent.type !== "CallExpression" ||
      member.parent.callee !== member
    )
      break;
    outer = member.parent;
  }
  const chain = matcherChain(outer);
  if (chain === null || !isFunctionString(outer.arguments[0])) return false;
  return (
    functionMatchers.has(chain.matcher) ||
    (typeofMatchers.has(chain.matcher) && isTypeof(chain.expect.arguments[0]))
  );
}

/** Function existence alone is already a type-checker guarantee, not a behavioral test. */
export const noTypeofFunctionOnlyTestRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require tests to do more than assert that functions exist.",
    },
    messages: {
      functionOnly:
        "The type checker already proves this. Call the function and assert what it returns or does.",
    },
  },
  createOnce(context) {
    return testAssertionVisitors(
      (): boolean[] => [],
      (assertions, node) => {
        assertions.push(
          node.type === "CallExpression" && isFunctionCheck(node),
        );
      },
      (node, assertions) => {
        if (assertions.length > 0 && assertions.every(Boolean)) {
          context.report({ node, messageId: "functionOnly" });
        }
      },
    );
  },
});
