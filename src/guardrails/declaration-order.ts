import ts from "../typescript6.ts";

type Member = ts.TypeElement | ts.ClassElement;

const CALL = 0;
const CONSTRUCT = 1;
const INDEX = 2;
const CONSTRUCTOR = 3;
const INSTANCE = 4;
const STATIC = 5;

interface MemberKey {
  rank: number;
  name: string;
}

function nameText(name: ts.PropertyName, source: ts.SourceFile): string {
  return ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name) ||
    ts.isPrivateIdentifier(name)
    ? name.text
    : name.getText(source);
}

function memberKey(member: Member, source: ts.SourceFile): MemberKey {
  if (ts.isCallSignatureDeclaration(member)) return { rank: CALL, name: "" };
  if (ts.isConstructSignatureDeclaration(member))
    return { rank: CONSTRUCT, name: "" };
  if (ts.isConstructorDeclaration(member))
    return { rank: CONSTRUCTOR, name: "" };
  if (ts.isIndexSignatureDeclaration(member))
    return {
      rank: INDEX,
      name: member.parameters[0]?.type?.getText(source) ?? "",
    };
  const isStatic =
    ts.canHaveModifiers(member) &&
    (ts.getModifiers(member) ?? []).some(
      ({ kind }) => kind === ts.SyntaxKind.StaticKeyword,
    );
  return {
    rank: isStatic ? STATIC : INSTANCE,
    name: member.name === undefined ? "" : nameText(member.name, source),
  };
}

function compareKeys(a: MemberKey, b: MemberKey): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

/** Orders `visited` by keys read from `original`, the same members before their children were rewritten. The sort is stable, so overloads of one name, call signatures and construct signatures keep their written order. */
function sortMembers<T extends Member>(
  visited: ts.NodeArray<T>,
  original: ts.NodeArray<Member>,
  source: ts.SourceFile,
): ts.NodeArray<T> {
  const keyed = visited.map((member, index) => ({
    member,
    key: memberKey(original[index], source),
  }));
  keyed.sort((a, b) => compareKeys(a.key, b.key));
  return ts.factory.createNodeArray(keyed.map(({ member }) => member));
}

/** Orders the constituents of a union by their printed text. Union order does not change a type, but the checker prints constituents in the order it created them, which varies with the files around the declaration. Intersections keep their order, because the order of intersected function types is the order of their overloads. */
function sortUnionTypes(
  visited: ts.NodeArray<ts.TypeNode>,
  file: ts.SourceFile,
): ts.NodeArray<ts.TypeNode> {
  const printer = ts.createPrinter({ removeComments: true });
  const keyed = visited.map((type) => ({
    type,
    text: printer.printNode(ts.EmitHint.Unspecified, type, file),
  }));
  keyed.sort((a, b) => (a.text === b.text ? 0 : a.text < b.text ? -1 : 1));
  return ts.factory.createNodeArray(keyed.map(({ type }) => type));
}

/** Rewrites every object type literal, interface and class in `source` so its members appear in a canonical order. Member order does not change a type, so two declaration texts that differ only in it print identically. Union constituents are ordered by their printed text. Tuple elements, parameters, overloads of one name, enum members, intersection constituents and statement bodies of namespaces keep the order they were written in. */
function sortDeclarationMembers(source: ts.SourceFile): ts.SourceFile {
  const { factory } = ts;
  const result = ts.transform(source, [
    (context) => {
      const visit = (node: ts.Node): ts.Node => {
        const visited = ts.visitEachChild(node, visit, context);
        if (ts.isTypeLiteralNode(node) && ts.isTypeLiteralNode(visited))
          return factory.updateTypeLiteralNode(
            visited,
            sortMembers(visited.members, node.members, source),
          );
        if (ts.isUnionTypeNode(node) && ts.isUnionTypeNode(visited))
          return factory.updateUnionTypeNode(
            visited,
            sortUnionTypes(visited.types, source),
          );
        if (
          ts.isInterfaceDeclaration(node) &&
          ts.isInterfaceDeclaration(visited)
        )
          return factory.updateInterfaceDeclaration(
            visited,
            visited.modifiers,
            visited.name,
            visited.typeParameters,
            visited.heritageClauses,
            sortMembers(visited.members, node.members, source),
          );
        if (ts.isClassDeclaration(node) && ts.isClassDeclaration(visited))
          return factory.updateClassDeclaration(
            visited,
            visited.modifiers,
            visited.name,
            visited.typeParameters,
            visited.heritageClauses,
            sortMembers(visited.members, node.members, source),
          );
        return visited;
      };
      return (root) =>
        /* SAFETY: visiting a source file returns a source file. */
        visit(root) as ts.SourceFile;
    },
  ]);
  const [transformed] = result.transformed;
  result.dispose();
  return transformed;
}

function statementName(statement: ts.Statement, source: ts.SourceFile): string {
  if (ts.isVariableStatement(statement))
    return (
      statement.declarationList.declarations[0]?.name.getText(source) ?? ""
    );
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isEnumDeclaration(statement) ||
    ts.isModuleDeclaration(statement) ||
    ts.isImportEqualsDeclaration(statement)
  )
    return statement.name?.getText(source) ?? "default";
  return statement.getText(source);
}

/** The top-level statements of `text` in written order, each with the name `normalizeBundle` orders it by. */
export function namedStatements(
  text: string,
): { name: string; text: string }[] {
  const source = ts.createSourceFile(
    "bundle.d.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements.map((statement) => ({
    name: statementName(statement, source),
    text: statement.getText(source),
  }));
}

/** Prints a bundle in canonical form: top-level statements by name and object members in a fixed order. Statements of one name, such as merged interface blocks, which the bundler emits in an order that varies between runs, are ordered by their normalized text. Merged blocks that declare the same method therefore compare equal in either block order, though TypeScript resolves the later block's overloads first. Function declarations of one name are overloads, come first among their name, and keep their order. */
export function normalizeBundle(text: string): string {
  const source = ts.createSourceFile(
    "bundle.d.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const normalized = sortDeclarationMembers(source);
  const printer = ts.createPrinter({
    removeComments: true,
    newLine: ts.NewLineKind.LineFeed,
  });
  const keyed = source.statements.map((statement, index) => {
    const node = normalized.statements[index];
    return {
      node,
      name: statementName(statement, source),
      overload: ts.isFunctionDeclaration(statement),
      text: printer.printNode(ts.EmitHint.Unspecified, node, normalized),
    };
  });
  keyed.sort((a, b) => {
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) return byName;
    if (a.overload !== b.overload) return a.overload ? -1 : 1;
    if (a.overload || a.text === b.text) return 0;
    return a.text < b.text ? -1 : 1;
  });
  return printer.printFile(
    ts.factory.updateSourceFile(
      normalized,
      keyed.map(({ node }) => node),
    ),
  );
}
