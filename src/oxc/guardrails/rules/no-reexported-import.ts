import { basename } from "node:path";
import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const BARREL = /^index\.[cm]?[jt]sx?$/u;

const INTERFACE_MODULE = /^@antelopejs\/interface-/u;

function isModuleLevel({ parent }: ESTree.Node): boolean {
  return (
    parent?.type === "Program" ||
    (parent?.type === "ExportNamedDeclaration" &&
      parent.parent.type === "Program")
  );
}

/** Whether `name` is the whole value of a module-level `const` or type alias, which adds no annotation, type parameter or type argument to it. */
function isAliased(name: ESTree.Node): boolean {
  const { parent } = name;
  if (parent?.type === "VariableDeclarator")
    return (
      parent.init === name &&
      parent.id.type === "Identifier" &&
      parent.id.typeAnnotation == null &&
      parent.parent.type === "VariableDeclaration" &&
      parent.parent.kind === "const" &&
      isModuleLevel(parent.parent)
    );
  return (
    parent?.type === "TSTypeReference" &&
    parent.typeArguments == null &&
    parent.parent.type === "TSTypeAliasDeclaration" &&
    parent.parent.typeParameters == null &&
    isModuleLevel(parent.parent)
  );
}

/** A name keeps one home: the module that declares it, or a barrel named `index`. */
export const noReexportedImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow an import used only to export or alias it in the same file, and a re-export of an @antelopejs/interface-* package, outside an index barrel.",
    },
    messages: {
      imported:
        "`{{ name }}` is imported from `{{ source }}` only to be exported again or given a second name. Import it from `{{ source }}` in the files that use it, renamed there with `as` if needed, and delete this line. Only an `index` barrel re-exports.",
      interfacePackage:
        "This file re-exports `{{ source }}`, so its names can be imported from two places. Import them from `{{ source }}` in the files that use them, and delete this line. Only an `index` barrel re-exports.",
    },
  },
  createOnce(context) {
    function checkSource(
      node: ESTree.ExportAllDeclaration | ESTree.ExportNamedDeclaration,
    ): void {
      const source = node.source?.value;
      if (source !== undefined && INTERFACE_MODULE.test(source))
        context.report({
          node,
          messageId: "interfacePackage",
          data: { source },
        });
    }
    return {
      before() {
        return !BARREL.test(basename(context.filename));
      },
      ImportDeclaration(node) {
        const source = node.source.value;
        for (const {
          name,
          references,
        } of context.sourceCode.getDeclaredVariables(node)) {
          const uses = references.map(({ identifier }) => identifier);
          const [exported] = uses.filter(
            ({ parent }) =>
              parent?.type === "ExportSpecifier" ||
              parent?.type === "ExportDefaultDeclaration",
          );
          if (exported !== undefined && INTERFACE_MODULE.test(source))
            context.report({
              node: exported,
              messageId: "interfacePackage",
              data: { source },
            });
          else if (
            uses.length > 0 &&
            uses.every(
              (use) =>
                use.parent?.type === "ExportSpecifier" ||
                use.parent?.type === "ExportDefaultDeclaration" ||
                isAliased(use),
            )
          )
            context.report({
              node: uses[0],
              messageId: "imported",
              data: { name, source },
            });
        }
      },
      ExportAllDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
    };
  },
});
