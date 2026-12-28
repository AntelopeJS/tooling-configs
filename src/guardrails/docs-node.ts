import { markers, placeMarkedBlock, unfenced } from "./marker-block.ts";

const DOCS_NODE = markers("antelopejs-docs-node");
const REQUIREMENTS_HEADING = /^##\s+Requirements\s*$/i;

/** `text` ending in a newline. */
export function finalNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** The generated Node prerequisite block for an `engines.node` range, formatted as oxfmt leaves it. */
export function nodeBlock(range: string): string {
  return `${DOCS_NODE.start}\n\nThis package requires Node.js \`${range}\`.\n${DOCS_NODE.end}\n`;
}

/** The README with the Node block in place: between its markers, under `## Requirements`, each outside fenced code, or in a new `## Requirements` section at the end. */
export function placeNodeBlock(current: string, block: string): string {
  const placed = placeMarkedBlock(current, DOCS_NODE, block);
  if (placed !== undefined) return placed;
  const lines = current.split("\n");
  const heading = unfenced(current)
    .split("\n")
    .findIndex((line) => REQUIREMENTS_HEADING.test(line));
  if (heading !== -1) {
    let rest = heading + 1;
    while (rest < lines.length && !lines[rest].trim()) rest++;
    return finalNewline(
      [
        ...lines.slice(0, heading + 1),
        "",
        ...block.trimEnd().split("\n"),
        ...(rest < lines.length ? ["", ...lines.slice(rest)] : []),
      ].join("\n"),
    );
  }
  const before = current.trimEnd();
  return `${before}${before ? "\n\n" : ""}## Requirements\n\n${block}`;
}
