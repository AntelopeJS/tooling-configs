import { posix } from "node:path";

import { marked } from "marked";

const WORD_LIMIT = 3000;

/** YAML frontmatter, which is metadata rather than rendered Markdown. */
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

/**
 * Finds the 1-based line where each code block or block of HTML opens, scanning forward so
 * fences quoted inside an outer fence or an HTML comment, or repeated verbatim, stay in order.
 * Quote markers, and list markers before a fence, are not part of the line.
 */
function fenceLocator(text, firstLine) {
  const lines = text.split(/\r?\n/);
  const strip = (line) =>
    line.replace(
      /^(?:[\s>]|(?:[-*+]|\d{1,9}[.)])\s+(?=[`~]{3}|[-*+\d>]))*/,
      "",
    );
  let cursor = 0;
  return (token) => {
    const raw = token.raw.replace(/\s+$/, "").split(/\r?\n/);
    for (let index = cursor; index < lines.length; index += 1) {
      if (strip(lines[index]) === strip(raw[0])) {
        cursor = index + raw.length;
        return firstLine + index;
      }
    }
    return firstLine;
  };
}

/** The frontmatter, text and tokens of a Markdown source, the first and last line of each code block, and the line each one opens on, by token. */
export function parsePage(markdown) {
  const source = markdown.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const frontmatter = source.match(FRONTMATTER)?.[0] ?? "";
  const text = source.slice(frontmatter.length);
  const firstLine = frontmatter.split("\n").length;
  const tokens = marked.lexer(text);
  const locate = fenceLocator(text, firstLine);
  const code = [];
  const codeLines = new Map();
  marked.walkTokens(tokens, (token) => {
    if (token.type === "html" && token.block) locate(token);
    if (token.type !== "code") return;
    const line = locate(token);
    codeLines.set(token, line);
    code.push([line, line + token.raw.trimEnd().split(/\r?\n/).length - 1]);
  });
  return { frontmatter, text, firstLine, tokens, code, codeLines };
}

/** Replaces a span with spaces, keeping newlines so lines stay put. */
export const blank = (span) => span.replace(/[^\n]/g, " ");

/** The page text with every code block, at any depth, blanked. */
export function withoutCode(page) {
  const lines = page.text.split("\n");
  for (const [from, to] of page.code)
    for (let line = from; line <= to; line += 1)
      lines[line - page.firstLine] = blank(lines[line - page.firstLine] ?? "");
  return lines.join("\n");
}

/** The failure of a page above the word limit, which counts neither code blocks nor frontmatter; undefined for a shorter one. */
export function lengthFailure(page, name) {
  const count = withoutCode(page)
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  return count > WORD_LIMIT
    ? `${name}: ${count} words, shorten the page to ${WORD_LIMIT} words or fewer; split it only if it covers two subjects`
    : undefined;
}

/** Whether antelope-web leaves `path`, relative to its docs folder, out of every docs source: a top-level `design` folder and any Markdown file whose name holds `grill`. */
export function isUnpublished(path) {
  return (
    /^design(?:\/|$)/.test(path) || /grill.*\.md$/.test(posix.basename(path))
  );
}
