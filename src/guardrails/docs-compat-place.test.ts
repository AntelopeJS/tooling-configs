import assert from "node:assert/strict";
import test from "node:test";

import {
  compatBlock,
  DOCS_COMPAT_END,
  DOCS_COMPAT_START,
  placeCompatBlock,
} from "./docs-compat.ts";

const BLOCK = compatBlock([
  { name: "@antelopejs/interface-core", supported: "~0.3.0", tested: "0.3.0" },
]);

test("the block goes in the real place, not in a fenced example of the markers or of the heading, where a search of the raw text writes the table inside the example", () => {
  const example = `\`\`\`md\n${DOCS_COMPAT_START}\n${DOCS_COMPAT_END}\n## Compatibility\n\`\`\`\n`;
  assert.equal(
    placeCompatBlock(`# A\n\n${example}\n## Compatibility\n\nProse.\n`, BLOCK),
    `# A\n\n${example}\n## Compatibility\n\n${BLOCK}\nProse.\n`,
  );
});

test("a line that opens with inline code in three backticks opens no fence, so a second placement finds the first block, where a search that blanks the rest of the file appends another", () => {
  const placed = placeCompatBlock("# A\n\n```pnpm i``` installs it.\n", BLOCK);
  assert.equal(placeCompatBlock(placed, BLOCK), placed);
});

test("an orphan start marker above a valid pair is an error naming the fix, where a placement that pairs the first start with the first end deletes the prose between them", () => {
  assert.throws(
    () =>
      placeCompatBlock(
        `# A\n\n${DOCS_COMPAT_START}\n\nKeep me.\n\n${BLOCK}`,
        BLOCK,
      ),
    /invalid antelopejs-docs-compat markers.*rerun antelopejs-sync/u,
  );
});
