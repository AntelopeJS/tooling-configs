import type { ESTree } from "@oxlint/plugins";

import { enclosingPackage } from "../../guardrails/self-package.ts";

const INTERFACE_PACKAGE = /^(@[^/]+\/)?interface-/;

/** Return whether `program` exports the local declaration `name` by a specifier, `export { name }` or `export type { name }`, or as `export default name`. */
function isExportedByName(program: ESTree.Program, name: string): boolean {
	return program.body.some((statement) => {
		if (statement.type === "ExportDefaultDeclaration")
			return statement.declaration.type === "Identifier" && statement.declaration.name === name;
		return (
			statement.type === "ExportNamedDeclaration" &&
			statement.source === null &&
			statement.specifiers.some((specifier) => specifier.local.type === "Identifier" && specifier.local.name === name)
		);
	});
}

/** Return whether a type is written in an exported interface or type alias of an `interface-*` package, whose `unknown` tells its consumers that they own the value. */
export function isInPublishedContract(node: ESTree.Node, filename: string): boolean {
	let declaration: ESTree.Node | null = node;
	while (
		declaration !== null &&
		declaration.type !== "TSInterfaceDeclaration" &&
		declaration.type !== "TSTypeAliasDeclaration"
	) {
		declaration = declaration.parent;
	}
	if (declaration === null) return false;
	const container = declaration.parent;
	const exported =
		container?.type === "ExportNamedDeclaration" ||
		container?.type === "ExportDefaultDeclaration" ||
		(container?.type === "Program" && isExportedByName(container, declaration.id.name));
	return exported && INTERFACE_PACKAGE.test(enclosingPackage(filename)?.manifest.name ?? "");
}
