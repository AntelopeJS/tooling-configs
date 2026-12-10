import { globSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import type ts from "typescript";

type Compiler = typeof ts;

/** The file in which a DMS frontend module declares the directories the generated Vite config auto-imports. */
export const BUILD_FILE = "dms.frontend.build.ts";

/** A module's private code, which the frontend build never auto-imports, whatever its declaration says. */
const PRIVATE_DIRECTORY = /(?:^|\/)app\/build(?:\/|$)/u;

/** The extensions unimport's directory scan reads exports from. */
const SCANNED_FILE = /\.(?:mts|cts|ts|tsx|mjs|cjs|js|jsx)$/u;

/** The directories a build declaration passes to `registerAutoImports`, read without running it; only string literals can be read. */
function declaredDirectories(
  compiler: Compiler,
  file: string,
  label: string,
): string[] {
  const source = compiler.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    compiler.ScriptTarget.Latest,
    true,
  );
  const directories: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      compiler.isCallExpression(node) &&
      compiler.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "registerAutoImports"
    ) {
      const [entries] = node.arguments;
      const elements =
        entries !== undefined && compiler.isArrayLiteralExpression(entries)
          ? entries.elements
          : undefined;
      if (
        elements === undefined ||
        !elements.every((element) => compiler.isStringLiteralLike(element))
      )
        throw new Error(
          `${label}: registerAutoImports is not given an array of string literals, so neither api-diff nor the Knip preset can read which directories are auto-imported. Write the directories inline, as in registerAutoImports(["app/composables", ...]).`,
        );
      for (const element of elements)
        if (compiler.isStringLiteralLike(element))
          directories.push(element.text);
    }
    compiler.forEachChild(node, visit);
  };
  visit(source);
  return directories;
}

/** Whether the frontend build scans a declared directory: inside the module and outside `app/build/`, as `@antelopejs/dms-frontend` decides. */
function isScanned(directory: string): boolean {
  const path = posix.normalize(directory.split("\\").join("/"));
  return (
    !isAbsolute(directory) &&
    path !== ".." &&
    !path.startsWith("../") &&
    !PRIVATE_DIRECTORY.test(path)
  );
}

/**
 * The files whose exports a DMS frontend module auto-imports: those under the
 * directories its {@link BUILD_FILE} passes to `registerAutoImports`, without
 * `app/build/`, sorted, each joined to `moduleRoot`. `label` names the build
 * file in the error thrown when its directories are not string literals.
 */
export function autoImportedFiles(
  compiler: Compiler,
  moduleRoot: string,
  label: string,
): string[] {
  const files = new Set<string>();
  const directories = declaredDirectories(
    compiler,
    join(moduleRoot, BUILD_FILE),
    label,
  );
  for (const directory of directories.filter(isScanned))
    for (const file of globSync(`${directory}/**/*`, { cwd: moduleRoot })) {
      const path = file.split("\\").join("/");
      if (
        SCANNED_FILE.test(path) &&
        !PRIVATE_DIRECTORY.test(path) &&
        !path.split("/").includes("node_modules") &&
        statSync(join(moduleRoot, path)).isFile()
      )
        files.add(join(moduleRoot, path));
    }
  return [...files].sort();
}
