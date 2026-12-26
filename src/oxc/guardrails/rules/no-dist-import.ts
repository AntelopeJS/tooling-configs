import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const MODULE_DIST = /(?:^|\/node_modules\/)(@antelopejs\/[^/]+)\/dist(?:\/|$)/u;

/** Whether `literal` names the module that an import, an export or a `require` call loads. */
function isLoaded(literal: ESTree.Node): boolean {
  const { parent } = literal;
  switch (parent?.type) {
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
    case "ImportExpression":
    case "TSExternalModuleReference":
    case "TSImportType":
      return true;
    case "CallExpression":
      return (
        parent.callee.type === "Identifier" && parent.callee.name === "require"
      );
    default:
      return false;
  }
}

/** The files of a module's `dist` are its build output, which any release can move, whatever its `exports` map publishes. */
export const noDistImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow an import from the dist directory of an @antelopejs module.",
    },
    messages: {
      dist: "This loads a build file of `{{ name }}`, which any release can move or remove. Import what `{{ name }}` publishes in its `exports`, or its interface package. When it publishes no such thing, add the export to that module first.",
    },
  },
  createOnce(context) {
    return {
      Literal(node) {
        const name = MODULE_DIST.exec(String(node.value))?.[1];
        if (name !== undefined && isLoaded(node))
          context.report({ node, messageId: "dist", data: { name } });
      },
    };
  },
});
