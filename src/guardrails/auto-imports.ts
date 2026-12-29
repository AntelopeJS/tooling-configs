import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, sep } from "node:path";
import ts from "../typescript6.ts";

import {
  autoImports,
  exportedNames,
  injectingHost,
  presetModules,
  sourceSpecifier,
} from "./auto-import-globals.ts";
import { BUILD_FILE, autoImportedFiles } from "./auto-import-files.ts";
import { normalizeBundle } from "./declaration-order.ts";
import { resolveRevision } from "./files.ts";
import { compareRevisions } from "./revisions.ts";
import {
  asInstalledCompilerReads,
  installedTypeScriptMajor,
} from "./installed-typescript.ts";

/** A comparison result in the shape `apiDiff` joins: whether it differs and what to print. */
interface ProofHalf {
  different: boolean;
  output: string;
}

const HINT =
  "Auto-imports: every export of a file under a directory that dms.frontend.build.ts passes to registerAutoImports is auto-imported into every frontend module, so a removed, added or changed name above changes what those modules compile against. @internal does not hide an auto-import and --allow-added does not apply to one. Keep removed and changed names (or release the change as breaking), and move a helper that must stay private under app/build/, which is never auto-imported.\n";

function moduleRoots(root: string, revision: string): string[] {
  return execFileSync("git", ["ls-tree", "-r", "-z", "--name-only", revision], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(
      (file) =>
        (file === BUILD_FILE || file.endsWith(`/${BUILD_FILE}`)) &&
        !file.split("/").includes("node_modules"),
    )
    .map((file) => dirname(file))
    .sort();
}

/** The `#<layer>/*` specifiers the frontend workspace maps to each `layers/<layer>` directory. */
function layerPaths(moduleRoot: string): Record<string, string[]> {
  const layers = join(moduleRoot, "layers");
  if (!existsSync(layers)) return {};
  return Object.fromEntries(
    readdirSync(layers, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => [`#${entry.name}/*`, [join(layers, entry.name, "*")]]),
  );
}

function compilerOptions(moduleRoot: string): ts.CompilerOptions {
  const paths = layerPaths(moduleRoot);
  const config = join(moduleRoot, "tsconfig.json");
  const scan = { noEmit: true, allowJs: true, skipLibCheck: true };
  if (existsSync(config)) {
    const read = ts.readConfigFile(config, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(
      read.config ?? {},
      ts.sys,
      moduleRoot,
      undefined,
      config,
    );
    const options = asInstalledCompilerReads(
      parsed.options,
      installedTypeScriptMajor(moduleRoot),
    );
    return { ...options, ...scan, paths: options.paths ?? paths };
  }
  return {
    ...scan,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    types: [],
    paths,
  };
}

const FORMAT_FLAGS =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseStructuralFallback |
  ts.TypeFormatFlags.WriteTypeArgumentsOfSignature;

/** Prints a type the way the declaration half compares bundles: members and union constituents in canonical order, on one line. */
function canonical(text: string): string {
  return normalizeBundle(`type Surface = ${text};`)
    .replace(/^type Surface = /u, "")
    .replace(/;\s*$/u, "")
    .replace(/\s+/gu, " ")
    .replaceAll("[ ", "[")
    .replaceAll(" ]", "]");
}

function memberList(
  checker: ts.TypeChecker,
  type: ts.Type,
  location: ts.Node,
): string {
  const print = (value: ts.Type) =>
    checker.typeToString(value, undefined, FORMAT_FLAGS);
  const members = [
    ...checker
      .getSignaturesOfType(type, ts.SignatureKind.Call)
      .map((signature) =>
        checker.signatureToString(
          signature,
          undefined,
          FORMAT_FLAGS,
          ts.SignatureKind.Call,
        ),
      ),
    ...checker
      .getSignaturesOfType(type, ts.SignatureKind.Construct)
      .map((signature) =>
        checker.signatureToString(
          signature,
          undefined,
          FORMAT_FLAGS,
          ts.SignatureKind.Construct,
        ),
      ),
    ...checker
      .getIndexInfosOfType(type)
      .map(
        (info) =>
          `${info.isReadonly ? "readonly " : ""}[key: ${print(info.keyType)}]: ${print(info.type)}`,
      ),
    ...checker.getPropertiesOfType(type).map((property) => {
      const declaration = property.valueDeclaration;
      const readonly =
        declaration !== undefined &&
        (ts.getCombinedModifierFlags(declaration) &
          ts.ModifierFlags.Readonly) !==
          0;
      const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
      const constant =
        declaration !== undefined && ts.isEnumMember(declaration)
          ? checker.getConstantValue(declaration)
          : undefined;
      const type =
        constant === undefined
          ? print(checker.getTypeOfSymbolAtLocation(property, location))
          : JSON.stringify(constant);
      return `${readonly ? "readonly " : ""}${JSON.stringify(property.name)}${optional ? "?" : ""}: ${type}`;
    }),
  ];
  return `{ ${members.join("; ")} }`;
}

function typeParameters(
  checker: ts.TypeChecker,
  declaration: ts.Declaration | undefined,
): string {
  if (
    declaration === undefined ||
    !(
      ts.isTypeAliasDeclaration(declaration) ||
      ts.isInterfaceDeclaration(declaration) ||
      ts.isClassDeclaration(declaration)
    ) ||
    declaration.typeParameters === undefined
  )
    return "";
  const print = (node: ts.TypeNode) =>
    checker.typeToString(
      checker.getTypeFromTypeNode(node),
      undefined,
      FORMAT_FLAGS,
    );
  return `<${declaration.typeParameters
    .map(
      (parameter) =>
        `${parameter.name.text}${parameter.constraint === undefined ? "" : ` extends ${print(parameter.constraint)}`}${parameter.default === undefined ? "" : ` = ${print(parameter.default)}`}`,
    )
    .join(", ")}>`;
}

/** One line per meaning of an auto-imported name: its value's type and, for a type, its declared structure. */
function describe(
  checker: ts.TypeChecker,
  name: string,
  symbol: ts.Symbol,
  source: ts.SourceFile,
): string[] {
  const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
  const location = declaration ?? source;
  const lines: string[] = [];
  const structured =
    ts.SymbolFlags.Class | ts.SymbolFlags.Enum | ts.SymbolFlags.ValueModule;
  if ((symbol.flags & ts.SymbolFlags.Value) !== 0) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, location);
    const text =
      (symbol.flags & structured) !== 0
        ? memberList(checker, type, location)
        : checker.typeToString(type, undefined, FORMAT_FLAGS);
    lines.push(`${name} (value): ${canonical(text)}`);
  }
  if (
    (symbol.flags & ts.SymbolFlags.Type) !== 0 &&
    (symbol.flags & ts.SymbolFlags.Enum) === 0
  ) {
    const type = checker.getDeclaredTypeOfSymbol(symbol);
    const text =
      (symbol.flags & ts.SymbolFlags.TypeAlias) !== 0
        ? checker.typeToString(
            type,
            undefined,
            FORMAT_FLAGS | ts.TypeFormatFlags.InTypeAlias,
          )
        : memberList(checker, type, location);
    lines.push(
      `${name} (type)${typeParameters(checker, declaration)}: ${canonical(text)}`,
    );
  }
  return lines;
}

const NAMED =
  ts.SymbolFlags.Interface | ts.SymbolFlags.Class | ts.SymbolFlags.Enum;

/** The types one step inside `type`: union and intersection members, type arguments, signature parameters and returns, index and property types. */
function innerTypes(
  checker: ts.TypeChecker,
  type: ts.Type,
  location: ts.Node,
): ts.Type[] {
  const signatures = [
    ...checker.getSignaturesOfType(type, ts.SignatureKind.Call),
    ...checker.getSignaturesOfType(type, ts.SignatureKind.Construct),
  ];
  return [
    ...(type.isUnionOrIntersection() ? type.types : []),
    ...signatures.flatMap((signature) => [
      checker.getReturnTypeOfSignature(signature),
      ...signature.parameters.map((parameter) =>
        checker.getTypeOfSymbolAtLocation(parameter, location),
      ),
    ]),
    ...checker.getIndexInfosOfType(type).map((info) => info.type),
    ...checker
      .getPropertiesOfType(type)
      .map((property) => checker.getTypeOfSymbolAtLocation(property, location)),
  ];
}

/** Whether `type` carries the object flag the compiler sets on every type reference. */
function isReference(type: ts.Type): type is ts.TypeReference {
  return (
    "objectFlags" in type &&
    typeof type.objectFlags === "number" &&
    (type.objectFlags & ts.ObjectFlags.Reference) !== 0
  );
}

/** The type arguments of `type`: all that is left to follow in a type declared outside the module, or in another instance of a type already followed. */
function typeArguments(checker: ts.TypeChecker, type: ts.Type): ts.Type[] {
  return [
    ...(type.aliasTypeArguments ?? []),
    ...(isReference(type) ? checker.getTypeArguments(type) : []),
  ];
}

/** The named types declared under `moduleRoot` that the `roots` reach through their members, signatures, unions and type arguments, followed transitively. */
function reachedTypes(
  checker: ts.TypeChecker,
  roots: ts.Type[],
  location: ts.Node,
  moduleRoot: string,
): Set<ts.Symbol> {
  const folder = `${moduleRoot.split(sep).join("/")}/`;
  const declaredHere = (symbol: ts.Symbol) =>
    symbol.declarations?.some((declaration) => {
      const file = declaration.getSourceFile().fileName;
      return (
        file.startsWith(folder) && !file.split("/").includes("node_modules")
      );
    }) === true;
  const seen = new Set<ts.Type>();
  const found = new Set<ts.Symbol>();
  const pending = [...roots];
  for (let type = pending.pop(); type !== undefined; type = pending.pop()) {
    if (seen.has(type)) continue;
    seen.add(type);
    const symbol = type.getSymbol();
    const named =
      type.aliasSymbol ??
      (symbol !== undefined && (symbol.flags & NAMED) !== 0
        ? symbol
        : undefined);
    if (named !== undefined && (found.has(named) || !declaredHere(named))) {
      pending.push(...typeArguments(checker, type));
      continue;
    }
    if (named !== undefined) found.add(named);
    pending.push(...innerTypes(checker, type, location));
  }
  return found;
}

/** The types `describe` prints for a symbol: its value's type and its declared type. */
function printedTypes(
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  location: ts.Node,
): ts.Type[] {
  return [
    ...((symbol.flags & ts.SymbolFlags.Value) === 0
      ? []
      : [checker.getTypeOfSymbolAtLocation(symbol, location)]),
    ...((symbol.flags & ts.SymbolFlags.Type) === 0
      ? []
      : [checker.getDeclaredTypeOfSymbol(symbol)]),
  ];
}

/** The auto-import surface of one frontend module: one sorted line per name and meaning that unimport would expose from its scanned files, and one per named type declared in the module that those reach but no scanned file exports. Exports are read with the module's compiler, so `export *` and inferred types resolve as the frontend workspace types them. */
function moduleSurface(worktree: string, directory: string): string[] {
  const moduleRoot = join(worktree, directory);
  const files = autoImportedFiles(
    moduleRoot,
    posix.join(directory, BUILD_FILE),
  );
  const options = compilerOptions(moduleRoot);
  const presets = presetModules(moduleRoot, options);
  const plain = ts.createProgram(
    [...files, ...presets.map(({ file }) => file)],
    options,
  );
  const scanned = new Map(
    files.flatMap((file) => {
      const source = plain.getSourceFile(file);
      return source === undefined ? [] : [[source.fileName, source] as const];
    }),
  );
  const sources = [
    ...presets.flatMap(({ file, specifier }) => {
      const source = plain.getSourceFile(file);
      return source === undefined ? [] : [{ source, specifier }];
    }),
    ...[...scanned.values()].map((source) => ({
      source,
      specifier: sourceSpecifier(source.fileName),
    })),
  ];
  const imports = autoImports(plain.getTypeChecker(), sources);
  const program = ts.createProgram(
    files,
    options,
    injectingHost(options, scanned, imports),
  );
  const checker = program.getTypeChecker();
  const lines = new Set<string>();
  const exported = new Set<ts.Symbol>();
  const roots: ts.Type[] = [];
  let location: ts.SourceFile | undefined;
  for (const file of files) {
    const source = program.getSourceFile(file);
    if (source === undefined) continue;
    location ??= source;
    for (const { name, symbol } of exportedNames(checker, source)) {
      const resolved =
        (symbol.flags & ts.SymbolFlags.Alias) === 0
          ? symbol
          : checker.getAliasedSymbol(symbol);
      exported.add(resolved);
      roots.push(...printedTypes(checker, resolved, source));
      for (const line of describe(checker, name, resolved, source))
        lines.add(line.split(worktree).join("<root>"));
    }
  }
  if (location !== undefined)
    for (const symbol of reachedTypes(checker, roots, location, moduleRoot))
      if (!exported.has(symbol))
        for (const line of describe(
          checker,
          `unexported ${symbol.name}`,
          symbol,
          location,
        ))
          lines.add(line.split(worktree).join("<root>"));
  return [...lines].sort();
}

/** Compares the names and signatures each DMS frontend module auto-imports (the exports of the directories its `dms.frontend.build.ts` declares, without `app/build/`) at the base and at committed HEAD. Undefined when neither revision has a frontend module. */
export function autoImportDiff(
  root: string,
  baseRef: string,
): ProofHalf | undefined {
  if (
    [baseRef, "HEAD"].every(
      (ref) => moduleRoots(root, resolveRevision(root, ref)).length === 0,
    )
  )
    return undefined;
  const result = compareRevisions(
    root,
    baseRef,
    "Auto-imports",
    (worktree, output) => {
      const directories = moduleRoots(worktree, "HEAD");
      let entries = 0;
      for (const directory of directories) {
        const lines = moduleSurface(worktree, directory);
        const path = join(
          output,
          directory === "." ? "_root" : directory,
          "auto-imports.txt",
        );
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, lines.map((line) => `${line}\n`).join(""));
        entries += lines.length;
      }
      return { packages: directories, entries };
    },
  );
  return {
    different: result.different,
    output: `${result.output}${result.different ? HINT : ""}`,
  };
}
