import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { minimatch } from "minimatch";
import ts from "../../typescript6.ts";

import type { Imported, Route } from "./call-sites.ts";
import { FRESH_ID, INSERT_METHOD } from "./insert-arguments.ts";
import { TEST_FILE_GLOBS } from "./shared.ts";
import { programConfig, project } from "./tsconfig-program.ts";

/** An insert a function of another file makes with no catch around it: into its parameter at `parameter`, or into the module value `receiver` names. */
export interface RemoteInsert {
  parameter: number | null;
  receiver: string;
}

const SOURCE_FILE = /\.(?:[cm]?ts|tsx)$/u;
const WORKSPACE_MARKERS = ["pnpm-workspace.yaml", ".git"];

const parsed = new Map<string, ts.SourceFile>();
const workspaces = new Map<string, readonly string[]>();

function normalize(file: string): string {
  return resolve(file).replaceAll("\\", "/");
}

function parse(path: string, text: string): ts.SourceFile {
  const known = parsed.get(path);
  if (known?.text === text) return known;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  parsed.set(path, file);
  return file;
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function isExported(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    )
  );
}

/** The function the module exports as `name`, declared or held by a `const`. */
function exportedFunction(
  file: ts.SourceFile,
  name: string,
): ts.FunctionLikeDeclaration | undefined {
  for (const statement of file.statements) {
    if (!isExported(statement)) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name)
      return statement.body ? statement : undefined;
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const { initializer } = declaration;
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === name &&
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) ||
          ts.isFunctionExpression(initializer))
      )
        return initializer;
    }
  }
  return undefined;
}

/** Whether a `try` block or a `.catch` chained on the call's value holds the insert. */
function isCaught(call: ts.CallExpression): boolean {
  let node: ts.Node = call;
  for (let parent = node.parent; parent !== undefined; parent = node.parent) {
    if (ts.isTryStatement(parent) && parent.tryBlock === node) return true;
    if (
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === node &&
      parent.name.text === "catch"
    )
      return true;
    if (ts.isFunctionLike(parent)) return false;
    node = parent;
  }
  return false;
}

/** Whether an options argument sets `conflict` to anything but `"error"`. */
function isUpsert(call: ts.CallExpression): boolean {
  return call.arguments
    .slice(1)
    .some(
      (argument) =>
        ts.isObjectLiteralExpression(argument) &&
        argument.properties.some(
          (property) =>
            property.name !== undefined &&
            (ts.isIdentifier(property.name) ||
              ts.isStringLiteral(property.name)) &&
            property.name.text === "conflict" &&
            !(
              ts.isPropertyAssignment(property) &&
              ts.isStringLiteral(property.initializer) &&
              property.initializer.text === "error"
            ),
        ),
    );
}

function rootIdentifier(node: ts.Expression): ts.Identifier | undefined {
  let current = node;
  while (ts.isPropertyAccessExpression(current) || ts.isCallExpression(current))
    current = current.expression;
  return ts.isIdentifier(current) ? current : undefined;
}

function insertsOf(
  fn: ts.FunctionLikeDeclaration,
  file: ts.SourceFile,
): RemoteInsert[] {
  const parameters = fn.parameters.map((parameter) =>
    ts.isIdentifier(parameter.name) ? parameter.name.text : null,
  );
  const inserts: RemoteInsert[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      INSERT_METHOD.test(node.expression.name.text) &&
      !isUpsert(node) &&
      !isCaught(node)
    ) {
      const receiver = node.expression.expression;
      const root = rootIdentifier(receiver);
      const index = root === undefined ? -1 : parameters.indexOf(root.text);
      inserts.push({
        parameter: index === -1 || root !== receiver ? null : index,
        receiver: receiver.getText(file),
      });
    }
    ts.forEachChild(node, visit);
  };
  if (fn.body !== undefined) visit(fn.body);
  return inserts;
}

/** The inserts with no catch around them that the function `imported` names makes, when the importer's module resolution finds its source; empty for a declaration file or a module it cannot read. */
export function importedInserts(
  importer: string,
  imported: Imported,
): RemoteInsert[] {
  const config = programConfig(importer);
  const options =
    (config === undefined ? undefined : project(config)?.options) ?? {};
  const resolved = ts.resolveModuleName(
    imported.specifier,
    normalize(importer),
    options,
    ts.sys,
  ).resolvedModule;
  if (resolved === undefined || resolved.resolvedFileName.endsWith(".d.ts"))
    return [];
  const path = normalize(resolved.resolvedFileName);
  const text = readText(path);
  if (text === undefined) return [];
  const file = parse(path, text);
  const fn = exportedFunction(file, imported.name);
  return fn === undefined ? [] : insertsOf(fn, file);
}

/** The pnpm workspace or git checkout around `file`, else its own directory. */
function workspaceRoot(file: string): string {
  for (let directory = dirname(file); ; directory = dirname(directory)) {
    if (WORKSPACE_MARKERS.some((marker) => existsSync(join(directory, marker))))
      return directory;
    if (dirname(directory) === directory) return dirname(file);
  }
}

function sourceFiles(root: string): readonly string[] {
  const known = workspaces.get(root);
  if (known !== undefined) return known;
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (
        SOURCE_FILE.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !TEST_FILE_GLOBS.some((glob) =>
          minimatch(relative(root, path).replaceAll("\\", "/"), glob),
        )
      )
        files.push(path);
    }
  };
  walk(root);
  workspaces.set(root, files);
  return files;
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  )
    current = current.expression;
  return current;
}

function isFreshCall(node: ts.Expression, file: ts.SourceFile): boolean {
  return (
    ts.isCallExpression(node) && FRESH_ID.test(node.expression.getText(file))
  );
}

/** Whether the `const` nearest to `name` in the blocks around it holds a `randomUUID()`. */
function isFreshName(name: ts.Identifier, file: ts.SourceFile): boolean {
  for (let node: ts.Node | undefined = name; node; node = node.parent) {
    if (!ts.isBlock(node) && !ts.isSourceFile(node)) continue;
    for (const statement of node.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const declaration = statement.declarationList.declarations.find(
        (candidate) =>
          ts.isIdentifier(candidate.name) && candidate.name.text === name.text,
      );
      if (declaration === undefined) continue;
      return (
        (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
        declaration.initializer !== undefined &&
        isFreshCall(unwrap(declaration.initializer), file)
      );
    }
  }
  return false;
}

function valueAt(
  call: ts.CallExpression,
  route: Route,
): ts.Expression | ts.Identifier | undefined {
  let value: ts.Expression | undefined = call.arguments[route.index];
  for (const step of route.path) {
    if (value === undefined) return undefined;
    const literal = unwrap(value);
    if (!ts.isObjectLiteralExpression(literal)) return undefined;
    const property = literal.properties.find(
      (candidate) =>
        candidate.name !== undefined &&
        ts.isIdentifier(candidate.name) &&
        candidate.name.text === step,
    );
    if (property !== undefined && ts.isShorthandPropertyAssignment(property))
      return property.name;
    value =
      property !== undefined && ts.isPropertyAssignment(property)
        ? property.initializer
        : undefined;
  }
  return value;
}

function isFresh(
  value: ts.Expression | undefined,
  file: ts.SourceFile,
): boolean {
  if (value === undefined) return false;
  const inner = unwrap(value);
  return ts.isIdentifier(inner)
    ? isFreshName(inner, file)
    : isFreshCall(inner, file);
}

function callsOf(file: ts.SourceFile, name: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        (ts.isIdentifier(callee) && callee.text === name) ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === name)
      )
        calls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return calls;
}

/**
 * Whether the workspace around `file` calls `name` and every call outside the
 * tests passes a fresh `randomUUID()` at `route`. A call is matched by its name
 * alone, so a same-name function elsewhere counts as a caller too; `text` stands
 * for `file`'s contents, which the linter may hold unsaved.
 */
export function callersPassFresh(
  file: string,
  text: string,
  name: string,
  route: Route,
): boolean {
  const linted = normalize(file);
  const calls = sourceFiles(workspaceRoot(linted)).flatMap((path) => {
    const contents = path === linted ? text : readText(path);
    if (contents === undefined || !contents.includes(name)) return [];
    const source = parse(path, contents);
    return callsOf(source, name).map((call) => ({ call, source }));
  });
  return (
    calls.length > 0 &&
    calls.every(({ call, source }) => isFresh(valueAt(call, route), source))
  );
}
