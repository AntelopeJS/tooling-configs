import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";
import { minimatch } from "minimatch";
import { relative } from "node:path";
import { enclosingPackage } from "../self-package.ts";
import { TEST_FILE_GLOBS } from "../shared.ts";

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

/** A test runs only where the development install has the optional package, so the import cannot throw there. */
function isTestPath(directory: string, file: string): boolean {
  const path = relative(directory, file).replaceAll("\\", "/");
  return TEST_FILE_GLOBS.some((glob) => minimatch(path, glob));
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
      if (isTestPath(owner.directory, context.filename)) return;
      context.report({ node, messageId: "valueImport", data: { name } });
    }
    function checkLazy(node: ESTree.Node, specifier: string): void {
      if (!isGuarded(node)) check(node, specifier);
    }
    return {
      ImportDeclaration(node) {
        if (
          node.importKind === "type" ||
          (node.specifiers.length > 0 &&
            node.specifiers.every(
              (specifier) =>
                specifier.type === "ImportSpecifier" &&
                specifier.importKind === "type",
            ))
        )
          return;
        check(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source && node.exportKind !== "type")
          check(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== "type") check(node, node.source.value);
      },
      TSImportEqualsDeclaration(node) {
        const reference = node.moduleReference;
        if (
          node.importKind !== "type" &&
          reference.type === "TSExternalModuleReference"
        )
          check(node, reference.expression.value);
      },
      ImportExpression(node) {
        if (node.source.type === "Literal" && !("regex" in node.source))
          checkLazy(node, String(node.source.value));
      },
      CallExpression(node) {
        const [argument] = node.arguments;
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          argument?.type === "Literal" &&
          !("regex" in argument)
        )
          checkLazy(node, String(argument.value));
      },
    };
  },
});
