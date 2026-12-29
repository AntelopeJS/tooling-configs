import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";
import { enclosingPackage } from "../self-package.ts";
import { valueImportVisitors } from "../shared.ts";
import { isTestFile } from "../workspace-calls.ts";

function packageNameOf(specifier: string): string | undefined {
  if (
    specifier.startsWith(".") ||
    specifier.startsWith("/") ||
    specifier.startsWith("node:") ||
    specifier.startsWith("#")
  )
    return undefined;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function isGuarded(node: ESTree.Node): boolean {
  let child: ESTree.Node = node;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      parent.type === "FunctionDeclaration" ||
      parent.type === "FunctionExpression" ||
      parent.type === "ArrowFunctionExpression"
    )
      return true;
    if (parent.type === "TryStatement" && parent.block === child) return true;
    child = parent;
  }
  return false;
}

/** A value import of a package the importing package lists under `optionalDependencies` loads at module load, which throws when the install skipped it. Test files and helpers are skipped. */
export const noOptionalDependencyValueImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "A package listed under optionalDependencies is loaded lazily inside a guarded function, never by a value import.",
    },
    messages: {
      valueImport:
        "`{{ name }}` is listed under optionalDependencies, so an install may skip it and this import then throws while the module loads. Use `import type` for types, and load the package with `await import()` inside a function that handles its absence.",
    },
  },
  createOnce(context) {
    function check(node: ESTree.Node, specifier: string): void {
      const name = packageNameOf(specifier);
      if (name === undefined) return;
      const owner = enclosingPackage(context.filename);
      if (!owner?.manifest.optionalDependencyNames.includes(name)) return;
      if (isTestFile(owner.directory, context.filename)) return;
      context.report({ node, messageId: "valueImport", data: { name } });
    }
    function checkLazy(node: ESTree.Node, specifier: string): void {
      if (!isGuarded(node)) check(node, specifier);
    }
    return valueImportVisitors(check, checkLazy);
  },
});
