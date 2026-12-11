import type { ESTree, SourceCode } from "@oxlint/plugins";

type VisitorKeys = Readonly<Record<string, readonly string[]>>;

function isNode(value: unknown): value is ESTree.Node {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}

function containing(
  node: ESTree.Node,
  index: number,
  visitorKeys: VisitorKeys,
): ESTree.Node {
  const record = node as unknown as Readonly<Record<string, unknown>>;
  for (const key of visitorKeys[node.type] ?? []) {
    const value = record[key];
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child) && child.range[0] <= index && index < child.range[1])
        return containing(child, index, visitorKeys);
    }
  }
  return node;
}

/**
 * Return the deepest node whose range holds `index`, or `null` when none does.
 * It replaces `SourceCode.getNodeByRangeIndex`, which oxlint 1.97 throws from on a
 * `TSModuleDeclaration`: its visitor keys name `attributes`, a field the node lacks.
 */
export function nodeAtIndex(
  sourceCode: SourceCode,
  index: number,
): ESTree.Node | null {
  const { ast } = sourceCode;
  if (index < ast.range[0] || index >= ast.range[1]) return null;
  return containing(ast, index, sourceCode.visitorKeys);
}
