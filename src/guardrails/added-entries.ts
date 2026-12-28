import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import type ts from "typescript";

/** A published entry's output file, relative to its revision's output root, and the package subpath it publishes. */
export interface PublishedEntry {
  path: string;
  directory: string;
  subpath: string;
}

/** The `--allow-added` state shared by both proof halves: globs, `@internal` verdicts and what was let through. */
export interface AddedPolicy {
  globs: readonly string[];
  verdicts: Map<string, string | undefined>;
  allowed: Map<string, { directory: string; subpath: string }>;
  problems: Set<string>;
}

export function createAddedPolicy(globs: readonly string[]): AddedPolicy {
  return {
    globs,
    verdicts: new Map(),
    allowed: new Map(),
    problems: new Set(),
  };
}

function entryKey(directory: string, subpath: string): string {
  return `${directory}\0${subpath}`;
}

export function allowedByGlob(policy: AddedPolicy, subpath: string): boolean {
  return policy.globs.some((glob) => matchesGlob(subpath, glob));
}

/** Substitutes each export star in order with its capture, as the published target pattern did. */
export function fillStars(
  pattern: string,
  captures: readonly string[],
  format: (capture: string) => string = (capture) => capture,
): string {
  let index = 0;
  return pattern.replaceAll("*", () =>
    format(captures[index++] ?? captures[0] ?? ""),
  );
}

const INTERNAL_TAG = /@internal\b/u;
const MODULE_TAG = /@(?:packageDocumentation|module|fileoverview)\b/u;

function exportedLocalNames(
  compiler: typeof ts,
  source: ts.SourceFile,
): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (
      compiler.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      compiler.isNamedExports(statement.exportClause)
    )
      for (const element of statement.exportClause.elements)
        names.add((element.propertyName ?? element.name).text);
    if (
      compiler.isExportAssignment(statement) &&
      compiler.isIdentifier(statement.expression)
    )
      names.add(statement.expression.text);
  }
  return names;
}

/** The names a declaration binds: its own, or each one its destructuring pattern holds. */
function boundNames(compiler: typeof ts, name: ts.BindingName): string[] {
  return compiler.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        compiler.isBindingElement(element)
          ? boundNames(compiler, element.name)
          : [],
      );
}

function declaredNames(compiler: typeof ts, statement: ts.Statement): string[] {
  if (compiler.isVariableStatement(statement))
    return statement.declarationList.declarations.flatMap((declaration) =>
      boundNames(compiler, declaration.name),
    );
  if (
    (compiler.isFunctionDeclaration(statement) ||
      compiler.isClassDeclaration(statement) ||
      compiler.isInterfaceDeclaration(statement) ||
      compiler.isTypeAliasDeclaration(statement) ||
      compiler.isEnumDeclaration(statement) ||
      compiler.isModuleDeclaration(statement)) &&
    statement.name !== undefined &&
    compiler.isIdentifier(statement.name)
  )
    return [statement.name.text];
  return [];
}

/** The names a module's import declarations bind. */
function importedNames(
  compiler: typeof ts,
  source: ts.SourceFile,
): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (compiler.isImportEqualsDeclaration(statement))
      names.add(statement.name.text);
    const clause = compiler.isImportDeclaration(statement)
      ? statement.importClause
      : undefined;
    if (clause?.name !== undefined) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings !== undefined && compiler.isNamespaceImport(bindings))
      names.add(bindings.name.text);
    else if (bindings !== undefined)
      for (const element of bindings.elements) names.add(element.name.text);
  }
  return names;
}

/** Whether an `export` declaration publishes what the module does not declare: it re-exports from another module or names an imported binding. */
function exportsForeign(
  compiler: typeof ts,
  statement: ts.ExportDeclaration,
  imported: ReadonlySet<string>,
): boolean {
  const clause = statement.exportClause;
  return (
    statement.moduleSpecifier !== undefined ||
    (clause !== undefined &&
      compiler.isNamedExports(clause) &&
      clause.elements.some((element) =>
        imported.has((element.propertyName ?? element.name).text),
      ))
  );
}

function isExportedDeclaration(
  compiler: typeof ts,
  statement: ts.Statement,
  names: { locals: ReadonlySet<string>; imported: ReadonlySet<string> },
): boolean {
  if (compiler.isExportAssignment(statement))
    return !compiler.isIdentifier(statement.expression);
  if (compiler.isExportDeclaration(statement))
    return exportsForeign(compiler, statement, names.imported);
  const modifiers = compiler.canHaveModifiers(statement)
    ? compiler.getModifiers(statement)
    : undefined;
  if (
    modifiers?.some(
      (modifier) => modifier.kind === compiler.SyntaxKind.ExportKeyword,
    )
  )
    return true;
  return declaredNames(compiler, statement).some((name) =>
    names.locals.has(name),
  );
}

function hasInternalTag(compiler: typeof ts, statement: ts.Statement): boolean {
  return compiler
    .getJSDocTags(statement)
    .some((tag) => tag.tagName.text === "internal");
}

/** Whether a module's text carries `@internal` on the module (with `@packageDocumentation`, `@module` or `@fileoverview`) or on every exported declaration, counting each `export ... from` and each `export { name }` of an imported name as one. */
function isInternalModule(compiler: typeof ts, text: string): boolean {
  const source = compiler.createSourceFile(
    "module.ts",
    text,
    compiler.ScriptTarget.Latest,
    true,
  );
  const header = (compiler.getLeadingCommentRanges(text, 0) ?? []).map(
    (range) => text.slice(range.pos, range.end),
  );
  if (
    header.some(
      (comment) =>
        comment.startsWith("/**") &&
        INTERNAL_TAG.test(comment) &&
        MODULE_TAG.test(comment),
    )
  )
    return true;
  const names = {
    locals: exportedLocalNames(compiler, source),
    imported: importedNames(compiler, source),
  };
  const exported = source.statements.filter((statement) =>
    isExportedDeclaration(compiler, statement, names),
  );
  return (
    exported.length > 0 &&
    exported.every((statement) => hasInternalTag(compiler, statement))
  );
}

/** Records why an allowed added entry is not internal, or `undefined` when its module is. */
export function recordVerdict(
  policy: AddedPolicy,
  compiler: typeof ts,
  entry: { directory: string; subpath: string; module: string; label: string },
): void {
  const internal = isInternalModule(
    compiler,
    readFileSync(entry.module, "utf8"),
  );
  policy.verdicts.set(
    entryKey(entry.directory, entry.subpath),
    internal
      ? undefined
      : `${entry.label}: added entry ./${entry.subpath} is allowed by --allow-added but is not marked @internal. Add a leading "/** @internal @packageDocumentation */" comment to the file, or tag every exported declaration with "/** @internal */".`,
  );
}

/** Lets matching, `@internal` additions through by removing them from the head output; returns how many files were removed. */
export function applyAllowance(
  policy: AddedPolicy,
  base: readonly PublishedEntry[],
  head: readonly PublishedEntry[],
  remove: (path: string) => void,
): number {
  const existing = new Set(base.map(({ path }) => path));
  let removed = 0;
  for (const entry of head) {
    if (existing.has(entry.path) || !allowedByGlob(policy, entry.subpath))
      continue;
    const key = entryKey(entry.directory, entry.subpath);
    const problem = policy.verdicts.has(key)
      ? policy.verdicts.get(key)
      : `${entry.directory}: added entry ./${entry.subpath} has no emitted declaration, so @internal cannot be verified.`;
    if (problem !== undefined) {
      policy.problems.add(problem);
      continue;
    }
    remove(entry.path);
    removed += 1;
    policy.allowed.set(key, {
      directory: entry.directory,
      subpath: entry.subpath,
    });
  }
  return removed;
}

/** The "Added (allowed)" list with its count when anything was allowed, and the problems that kept additions from passing; empty when there is nothing to report. */
export function describeAllowance(policy: AddedPolicy): string {
  const lines = [...policy.allowed.values()]
    .map(({ directory, subpath }) => `  ${directory}: ./${subpath}\n`)
    .sort();
  const allowed = lines.length
    ? `Added (allowed): ${lines.length}\n${lines.join("")}`
    : "";
  return `${allowed}${[...policy.problems]
    .map((problem) => `Not internal: ${problem}\n`)
    .join("")}`;
}
