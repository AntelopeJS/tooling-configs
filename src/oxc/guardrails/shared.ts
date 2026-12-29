import type { ESTree } from "@oxlint/plugins";

/** Test locations shared by the preset's assertion and test-quality rules. */
export const TEST_FILE_GLOBS = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/test/**",
  "**/tests/**",
  "**/__tests__/**",
];

/** Assertion entry points recognized by the assertion and function-only rules. */
export const ASSERTION_FUNCTION_NAMES = [
  "expect",
  "assert",
  "assert.*",
  "assert*",
  "expect*",
];

/** Static property names include quoted computed access, but never dynamic keys. */
export function memberName(node: ESTree.MemberExpression): string | null {
  if (!node.computed) {
    return node.property.type === "Identifier" ? node.property.name : null;
  }
  return node.property.type === "Literal" && !("regex" in node.property)
    ? String(node.property.value)
    : null;
}

/** A statically named callee, such as expect, assert.equal, or test.concurrent.only. */
export function callName(node: ESTree.Expression): string | null {
  if (node.type === "Identifier") return node.name;
  if (node.type !== "MemberExpression") return null;
  const owner = callName(node.object);
  const name = memberName(node);
  return owner !== null && name !== null ? `${owner}.${name}` : null;
}

/** The expect call and matcher path in expect(value).to.deep.equal(expected). */
export function matcherChain(node: ESTree.CallExpression) {
  const chain: string[] = [];
  let current = node.callee;
  while (current.type === "MemberExpression") {
    const name = memberName(current);
    if (name === null) return null;
    chain.unshift(name);
    current = current.object;
  }
  if (
    current.type !== "CallExpression" ||
    callName(current.callee) !== "expect"
  ) {
    return null;
  }
  return { expect: current, matcher: chain.join(".") };
}

function isAssertionName(name: string): boolean {
  return ASSERTION_FUNCTION_NAMES.some((pattern) =>
    pattern.endsWith("*")
      ? name.startsWith(pattern.slice(0, -1))
      : name === pattern,
  );
}

/** Assertion syntax shared by both test-quality rules, including fluent assertion libraries. */
export function isAssertion(
  node: ESTree.CallExpression | ESTree.MemberExpression,
): boolean {
  if (node.type === "MemberExpression") return memberName(node) === "should";
  const name = callName(node.callee);
  return (
    (name !== null &&
      (isAssertionName(name) ||
        /(?:^|\.)assert(?:\.|$)/u.test(name) ||
        name === "should")) ||
    (node.callee.type === "MemberExpression" &&
      memberName(node.callee) === "expect")
  );
}

/** Executable inline callbacks for it/test, excluding skipped and todo registrations. */
export function testCallback(node: ESTree.CallExpression) {
  const name = callName(node.callee);
  if (
    name === null ||
    !/^(?:it|test)(?:\.(?:only|concurrent|serial|fails|skip|todo))*$/u.test(
      name,
    ) ||
    /\.(?:skip|todo)(?:\.|$)/u.test(name)
  )
    return undefined;
  for (const argument of node.arguments) {
    if (
      argument.type === "ArrowFunctionExpression" ||
      argument.type === "FunctionExpression"
    )
      return argument;
  }
  return undefined;
}

function isInCallback(
  node: ESTree.Node,
  call: ESTree.CallExpression,
  callback: ESTree.ArrowFunctionExpression | ESTree.Function,
): boolean {
  for (
    let current = node.parent;
    current !== null && current !== call;
    current = current.parent
  )
    if (current === callback) return true;
  return false;
}

/** Visitors that track executable test callbacks, record assertions inside the active callback, and report on exit. */
export function testAssertionVisitors<State>(
  initial: () => State,
  onAssertion: (
    state: State,
    node: ESTree.CallExpression | ESTree.MemberExpression,
  ) => void,
  onExit: (node: ESTree.CallExpression, state: State) => void,
) {
  const frames: Array<{
    node: ESTree.CallExpression;
    callback: ESTree.ArrowFunctionExpression | ESTree.Function;
    state: State;
  }> = [];
  function recordAssertion(
    node: ESTree.CallExpression | ESTree.MemberExpression,
  ) {
    const frame = frames.at(-1);
    if (
      frame !== undefined &&
      isAssertion(node) &&
      isInCallback(node, frame.node, frame.callback)
    )
      onAssertion(frame.state, node);
  }
  return {
    before() {
      frames.length = 0;
    },
    CallExpression(node: ESTree.CallExpression) {
      const callback = testCallback(node);
      if (callback !== undefined) {
        frames.push({ node, callback, state: initial() });
      } else {
        recordAssertion(node);
      }
    },
    MemberExpression: recordAssertion,
    "CallExpression:exit"(node: ESTree.CallExpression) {
      const frame = frames.at(-1);
      if (frame?.node !== node) return;
      frames.pop();
      onExit(node, frame.state);
    },
  };
}

/** Visitors that invoke `onStatic` for each value import or re-export and `onDynamic` for each literal `import()` or `require()`. */
export function valueImportVisitors(
  onStatic: (node: ESTree.Node, specifier: string) => void,
  onDynamic: (node: ESTree.Node, specifier: string) => void = onStatic,
) {
  return {
    ImportDeclaration(node: ESTree.ImportDeclaration) {
      if (
        node.importKind === "type" ||
        (node.specifiers.length > 0 &&
          node.specifiers.every(
            (specifier) =>
              specifier.type === "ImportSpecifier" &&
              specifier.importKind === "type",
          ))
      )
        return;
      onStatic(node, node.source.value);
    },
    ExportNamedDeclaration(node: ESTree.ExportNamedDeclaration) {
      if (node.source && node.exportKind !== "type")
        onStatic(node, node.source.value);
    },
    ExportAllDeclaration(node: ESTree.ExportAllDeclaration) {
      if (node.exportKind !== "type") onStatic(node, node.source.value);
    },
    TSImportEqualsDeclaration(node: ESTree.TSImportEqualsDeclaration) {
      const reference = node.moduleReference;
      if (
        node.importKind !== "type" &&
        reference.type === "TSExternalModuleReference"
      )
        onStatic(node, reference.expression.value);
    },
    ImportExpression(node: ESTree.ImportExpression) {
      if (node.source.type === "Literal" && !("regex" in node.source))
        onDynamic(node, String(node.source.value));
    },
    CallExpression(node: ESTree.CallExpression) {
      const [argument] = node.arguments;
      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        argument?.type === "Literal" &&
        !("regex" in argument)
      )
        onDynamic(node, String(argument.value));
    },
  };
}
