import { defineRule } from "@oxlint/plugins";

import { testAssertionVisitors } from "../shared.ts";

/** Test callbacks must contain an assertion regardless of their framework or filename. */
export const requireAssertionRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require an assertion in every executable test callback.",
    },
    messages: {
      missingAssertion:
        "Call an assertion in this test to verify its behavior.",
    },
  },
  createOnce(context) {
    return testAssertionVisitors(
      () => ({ hasAssertion: false }),
      (state) => {
        state.hasAssertion = true;
      },
      (node, state) => {
        if (!state.hasAssertion)
          context.report({ node, messageId: "missingAssertion" });
      },
    );
  },
});
