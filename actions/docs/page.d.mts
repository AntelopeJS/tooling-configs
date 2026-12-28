/** A parsed Markdown source, as the page checks read it. */
export interface Page {
  frontmatter: string;
  text: string;
  firstLine: number;
}

/** The frontmatter and text of a Markdown source, with the place of each code block. */
export function parsePage(markdown: string): Page;

/** The failure of a page above the word limit, which counts neither code blocks nor frontmatter; undefined for a shorter one. */
export function lengthFailure(page: Page, name: string): string | undefined;

/** Whether antelope-web leaves `path`, relative to its docs folder, out of every docs source. */
export function isUnpublished(path: string): boolean;
