import assert from "node:assert/strict";
import test from "node:test";

import {
  compatBlock,
  DOCS_COMPAT_END,
  DOCS_COMPAT_START,
  placeCompatBlock,
} from "./docs-compat.ts";

test("the block goes in the real place, not in a fenced example of the markers or of the heading, where a search of the raw text writes the table inside the example", () => {
  const block = compatBlock([
    {
      name: "@antelopejs/interface-core",
      supported: "~0.3.0",
      tested: "0.3.0",
    },
  ]);
  const example = `\`\`\`md\n${DOCS_COMPAT_START}\n${DOCS_COMPAT_END}\n## Compatibility\n\`\`\`\n`;
  assert.equal(
    placeCompatBlock(`# A\n\n${example}\n## Compatibility\n\nProse.\n`, block),
    `# A\n\n${example}\n## Compatibility\n\n${block}\nProse.\n`,
  );
});
