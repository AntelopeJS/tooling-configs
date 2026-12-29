const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;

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

/** A generated README block: its marker name and the comments that open and close it. */
export interface MarkedBlock {
  name: string;
  start: string;
  end: string;
}

/** The comment pair sync writes a generated block between. */
export function markers(name: string): MarkedBlock {
  return {
    name,
    start: `<!-- ${name}:start -->`,
    end: `<!-- ${name}:end -->`,
  };
}

/** The README before and after its marked block, looked for outside fenced code; undefined when it holds no marker. */
export function aroundMarkedBlock(
  current: string,
  { name, start, end }: MarkedBlock,
): { before: string; after: string } | undefined {
  const searched = unfenced(current);
  const starts = searched.split(start).length - 1;
  const ends = searched.split(end).length - 1;
  if (starts === 0 && ends === 0) return undefined;
  const from = searched.indexOf(start);
  const to = searched.indexOf(end);
  if (starts !== 1 || ends !== 1 || to < from)
    throw new Error(
      `invalid ${name} markers: a README holds exactly one start marker followed by one end marker. Repair or delete them, then rerun antelopejs-sync.`,
    );
  return {
    before: current.slice(0, from),
    after: current.slice(to + end.length).replace(/^\r?\n/, ""),
  };
}

/** `text` ending in a newline. */
export function finalNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/** The README with `block` between its markers; undefined when it holds no marker. */
export function placeMarkedBlock(
  current: string,
  marked: MarkedBlock,
  block: string,
): string | undefined {
  const around = aroundMarkedBlock(current, marked);
  return around && `${around.before}${block}${around.after}`;
}

/** The README with `block` placed under an existing heading outside fenced code, or in a new section at the end. */
export function placeUnderHeading(
  current: string,
  heading: { pattern: RegExp; title: string },
  block: string,
): string {
  const lines = current.split("\n");
  const index = unfenced(current)
    .split("\n")
    .findIndex((line) => heading.pattern.test(line));
  if (index !== -1) {
    let rest = index + 1;
    while (rest < lines.length && !lines[rest].trim()) rest++;
    return finalNewline(
      [
        ...lines.slice(0, index + 1),
        "",
        ...block.trimEnd().split("\n"),
        ...(rest < lines.length ? ["", ...lines.slice(rest)] : []),
      ].join("\n"),
    );
  }
  const before = current.trimEnd();
  return `${before}${before ? "\n\n" : ""}## ${heading.title}\n\n${block}`;
}
