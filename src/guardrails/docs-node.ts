import {
  markers,
  placeMarkedBlock,
  placeUnderHeading,
} from "./marker-block.ts";

const DOCS_NODE = markers("antelopejs-docs-node");
const REQUIREMENTS = {
  pattern: /^##\s+Requirements\s*$/i,
  title: "Requirements",
};

/** The generated Node prerequisite block for an `engines.node` range, formatted as oxfmt leaves it. */
export function nodeBlock(range: string): string {
  return `${DOCS_NODE.start}\n\nThis package requires Node.js \`${range}\`.\n${DOCS_NODE.end}\n`;
}

/** The README with the Node block in place: between its markers, under `## Requirements`, each outside fenced code, or in a new `## Requirements` section at the end. */
export function placeNodeBlock(current: string, block: string): string {
  return (
    placeMarkedBlock(current, DOCS_NODE, block) ??
    placeUnderHeading(current, REQUIREMENTS, block)
  );
}
