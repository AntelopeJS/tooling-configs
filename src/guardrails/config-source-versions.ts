import ts from "typescript";

/** A manifest range sync moved on a package, as the text before and after. */
export interface MovedRange {
  name: string;
  before: string;
  after: string;
}

function stringProperty(
  node: ts.ObjectLiteralExpression,
  key: string,
): ts.StringLiteralLike | undefined {
  for (const property of node.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === key &&
      ts.isStringLiteralLike(property.initializer)
    )
      return property.initializer;
  }
  return undefined;
}

/**
 * The text of an `antelope.config.ts` with the `version` of each `{ type: "package", package, version }` source set
 * to the range `moves` moved it to, when the source names that package and its version is the range before the move:
 * the config followed the manifest, so it keeps following it. A source on any other version, an exact release or a
 * dist-tag, is a deliberate choice and stays, as does a version a local function receives as an argument.
 */
export function moveSourceVersions(
  text: string,
  moves: readonly MovedRange[],
): string {
  const file = ts.createSourceFile(
    "antelope.config.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const edits: { start: number; end: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const source = stringProperty(node, "type");
      const name = stringProperty(node, "package");
      const version = stringProperty(node, "version");
      const move =
        source?.text === "package" && name && version
          ? moves.find(
              (candidate) =>
                candidate.name === name.text &&
                candidate.before === version.text,
            )
          : undefined;
      if (version && move)
        edits.push({
          start: version.getStart(file) + 1,
          end: version.getEnd() - 1,
          text: move.after,
        });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return edits
    .toSorted((a, b) => b.start - a.start)
    .reduce(
      (moved, { start, end, text: after }) =>
        moved.slice(0, start) + after + moved.slice(end),
      text,
    );
}
