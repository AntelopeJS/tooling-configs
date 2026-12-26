import { relative, resolve } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode, Scope } from "@oxlint/plugins";
import { resolveVariable } from "../local-types.ts";
import { memberName } from "../shared.ts";
import { calleeName, type PathContext, staticPaths } from "../static-path.ts";

const fsModules = new Set(["fs", "node:fs"]);
const readMethods = new Set(["readFileSync", "readdirSync"]);

function importedName(specifier: ESTree.ImportSpecifier): string {
  return specifier.imported.type === "Identifier"
    ? specifier.imported.name
    : specifier.imported.value;
}

function propertyName(property: ESTree.BindingProperty): string | null {
  if (property.key.type === "Identifier" && !property.computed)
    return property.key.name;
  return property.key.type === "Literal" ? String(property.key.value) : null;
}

function isFsRequire(node: ESTree.Expression): boolean {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "require" &&
    node.arguments[0]?.type === "Literal" &&
    fsModules.has(String(node.arguments[0].value))
  );
}

function isFsNamespace(source: SourceCode, node: ESTree.Expression): boolean {
  if (isFsRequire(node)) return true;
  if (node.type !== "Identifier") return false;
  let scope: Scope | null = source.getScope(node);
  while (scope !== null) {
    const binding = scope.set.get(node.name);
    if (binding !== undefined) {
      return binding.defs.some((definition) => {
        if (definition.node.type === "TSImportEqualsDeclaration") {
          const reference = definition.node.moduleReference;
          return (
            reference.type === "TSExternalModuleReference" &&
            fsModules.has(reference.expression.value)
          );
        }
        if (definition.type === "ImportBinding") {
          return (
            (definition.node.type !== "ImportSpecifier" ||
              (definition.node.imported.type === "Identifier" &&
                definition.node.imported.name === "default")) &&
            definition.parent?.type === "ImportDeclaration" &&
            fsModules.has(definition.parent.source.value)
          );
        }
        return (
          definition.node.type === "VariableDeclarator" &&
          definition.node.init !== null &&
          isFsRequire(definition.node.init)
        );
      });
    }
    scope = scope.upper;
  }
  return false;
}

const HELPER = /(?:^|\/)(?:fixtures|helpers|locales)\//u;
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|vue|css|scss|sass|less)$/u;
const TEST_INPUT_OR_GENERATED =
  /(?:^|\/)(?:tests?|__tests__|fixtures|helpers|locales|node_modules|dist)\//u;
const PARSER = /^(?:parse|compile|transform|transpile|createSourceFile)/u;

const slashed = (path: string) => path.replaceAll("\\", "/");

function isFsReadFileSync(
  source: SourceCode,
  callee: ESTree.Expression,
): boolean {
  if (callee.type === "MemberExpression")
    return (
      memberName(callee) === "readFileSync" &&
      isFsNamespace(source, callee.object)
    );
  if (callee.type !== "Identifier") return false;
  const definition = resolveVariable(source, callee)?.defs[0];
  if (definition?.node.type === "ImportSpecifier")
    return (
      definition.parent?.type === "ImportDeclaration" &&
      fsModules.has(definition.parent.source.value) &&
      importedName(definition.node) === "readFileSync"
    );
  if (
    definition?.node.type !== "VariableDeclarator" ||
    definition.node.id.type !== "ObjectPattern" ||
    definition.node.init === null ||
    !isFsNamespace(source, definition.node.init)
  )
    return false;
  return definition.node.id.properties.some(
    (property) =>
      property.type === "Property" &&
      property.value === definition.name &&
      propertyName(property) === "readFileSync",
  );
}

function sourceReadAsText(
  context: PathContext,
  node: ESTree.CallExpression,
): string | undefined {
  const [path] = node.arguments;
  const { parent } = node;
  if (
    path === undefined ||
    path.type === "SpreadElement" ||
    !isFsReadFileSync(context.source, node.callee) ||
    (parent.type === "CallExpression" &&
      parent.callee !== node &&
      PARSER.test(calleeName(parent.callee) ?? ""))
  )
    return undefined;
  return staticPaths(context, path)
    .map((read) => slashed(relative(context.cwd, resolve(context.cwd, read))))
    .find(
      (read) => SOURCE_FILE.test(read) && !TEST_INPUT_OR_GENERATED.test(read),
    );
}

/** Tests exercise behavior through public interfaces rather than reading implementation text. */
export const noFsReadInTestsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Move synchronous filesystem reads out of tests into fixture helpers, and keep those helpers off the source files.",
    },
    messages: {
      fsRead:
        "Tests exercise behaviour through the public interface. A test that reads source files asserts text, not behaviour. Move fixture reads into a helper under fixtures/, helpers/ or locales/.",
      sourceRead:
        "This helper reads `{{ path }}` as text, so the tests that use it assert the wording of the code, not its behaviour. Import or render what the file defines and assert the result, or pass the read straight to a parser.",
    },
  },
  createOnce(context) {
    let helper = false;
    return {
      before() {
        helper = HELPER.test(slashed(relative(context.cwd, context.filename)));
      },
      CallExpression(node) {
        if (!helper) return;
        const path = sourceReadAsText(
          {
            source: context.sourceCode,
            filename: context.filename,
            cwd: context.cwd,
          },
          node,
        );
        if (path !== undefined)
          context.report({ node, messageId: "sourceRead", data: { path } });
      },
      ImportDeclaration(node) {
        if (
          helper ||
          !fsModules.has(node.source.value) ||
          node.importKind === "type"
        )
          return;
        for (const specifier of node.specifiers) {
          if (
            specifier.type !== "ImportSpecifier" ||
            specifier.importKind === "type"
          )
            continue;
          if (readMethods.has(importedName(specifier)))
            context.report({ node: specifier, messageId: "fsRead" });
        }
      },
      MemberExpression(node) {
        const name = memberName(node);
        if (
          !helper &&
          name !== null &&
          readMethods.has(name) &&
          isFsNamespace(context.sourceCode, node.object)
        ) {
          context.report({ node, messageId: "fsRead" });
        }
      },
      VariableDeclarator(node) {
        if (
          helper ||
          node.id.type !== "ObjectPattern" ||
          node.init === null ||
          !isFsNamespace(context.sourceCode, node.init)
        )
          return;
        for (const property of node.id.properties) {
          if (property.type !== "Property") continue;
          const name = propertyName(property);
          if (name !== null && readMethods.has(name))
            context.report({ node: property, messageId: "fsRead" });
        }
      },
    };
  },
});
