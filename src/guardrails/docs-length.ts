import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isUnpublished,
  lengthFailure,
  parsePage,
} from "../../actions/docs/page.mjs";
import { callerDocsFiles } from "./ci-docs-files.ts";
import { CI_PATH } from "./ci-workflow.ts";
import { repositoryPath } from "./files.ts";

/** Whether the docs gate checks `file` for `entry`, a file or folder of `docs-files`: a file named directly always, a page of a folder unless the site leaves it out. */
function covers(entry: string, file: string): boolean {
  return (
    entry === file ||
    (file.startsWith(`${entry}/`) &&
      !isUnpublished(file.slice(entry.length + 1)))
  );
}

/** One line per page of `files` above the word limit of the Docs standard, among the pages the `docs-files` of the CI caller select, as the docs gate counts and names it. */
export function longPages(root: string, files: readonly string[]): string[] {
  const workflow = join(root, CI_PATH);
  if (!existsSync(workflow)) return [];
  const entries = callerDocsFiles(readFileSync(workflow, "utf8"));
  return files
    .map((file) => repositoryPath(root, file))
    .filter((file) => entries.some((entry) => covers(entry, file)))
    .flatMap(
      (file) =>
        lengthFailure(
          parsePage(readFileSync(join(root, file), "utf8")),
          file,
        ) ?? [],
    );
}
