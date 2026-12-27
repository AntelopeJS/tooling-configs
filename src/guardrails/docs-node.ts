const DOCS_NODE_START = "<!-- antelopejs-docs-node:start -->";
const DOCS_NODE_END = "<!-- antelopejs-docs-node:end -->";
const REQUIREMENTS_HEADING = /^##\s+Requirements\s*$/i;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** `text` ending in a newline. */
export function finalNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** `text` with each line of a fenced code block, fences included, blanked to spaces, so a search finds offsets of `text` outside code examples. */
export function unfenced(text: string): string {
  let open: string | undefined;
  return text
    .split("\n")
    .map((line) => {
      const fence = FENCE.exec(line)?.[1];
      const inside = open !== undefined || fence !== undefined;
      if (open === undefined) open = fence;
      else if (
        fence?.[0] === open[0] &&
        fence.length >= open.length &&
        line.trim() === fence
      )
        open = undefined;
      return inside ? " ".repeat(line.length) : line;
    })
    .join("\n");
}

/** The generated Node prerequisite block for an `engines.node` range, formatted as oxfmt leaves it. */
export function nodeBlock(range: string): string {
  return `${DOCS_NODE_START}\n\nThis package requires Node.js \`${range}\`.\n${DOCS_NODE_END}\n`;
}

/** The README with the Node block in place: between its markers, under `## Requirements`, each outside fenced code, or in a new `## Requirements` section at the end. */
export function placeNodeBlock(current: string, block: string): string {
  const searched = unfenced(current);
  const start = searched.indexOf(DOCS_NODE_START);
  const end = searched.indexOf(DOCS_NODE_END);
  if ((start === -1) !== (end === -1) || end < start)
    throw new Error(
      "incomplete antelopejs-docs-node markers. Repair or delete them, then rerun antelopejs-sync.",
    );
  if (start !== -1)
    return `${current.slice(0, start)}${block}${current.slice(end + DOCS_NODE_END.length).replace(/^\r?\n/, "")}`;
  const lines = current.split("\n");
  const heading = searched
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
  return `${current.trimEnd()}\n\n## Requirements\n\n${block}`;
}
