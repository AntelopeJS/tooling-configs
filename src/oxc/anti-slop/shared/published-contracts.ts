import type { ESTree } from "@oxlint/plugins";

import { enclosingPackage } from "../../guardrails/self-package.ts";

const INTERFACE_PACKAGE = /^(@[^/]+\/)?interface-/;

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
	const container = declaration?.parent?.type;
	return (
		(container === "ExportNamedDeclaration" || container === "ExportDefaultDeclaration") &&
		INTERFACE_PACKAGE.test(enclosingPackage(filename)?.manifest.name ?? "")
	);
}
