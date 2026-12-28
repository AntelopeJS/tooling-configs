import type { Check } from "../check.ts";
import { finding, found, skip } from "../types.ts";
import { redSince } from "./ci-health.ts";

const DAY = 24 * 60 * 60 * 1000;
const WEB = "antelope-web";

export const webBuild: Check = {
  id: "antelope-web-build",
  async run(context) {
    const repo = (await context.repos()).find(({ name }) => name === WEB);
    if (repo === undefined)
      return skip("antelope-web is not in the organization");
    const workflows = (await context.tree(repo)).filter((path) =>
      /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path),
    );
    const texts = await context.texts(repo, workflows);
    const scheduled = workflows.filter((_, index) =>
      /^\s*schedule:/m.test(texts[index] ?? ""),
    );
    if (!scheduled.length)
      return skip("antelope-web has no scheduled workflow yet");
    const findings = [];
    for (const path of scheduled) {
      const runs =
        (await context.workflowRuns(
          repo,
          path.split("/").pop() ?? "",
          repo.defaultBranch,
          "schedule",
        )) ?? [];
      const since = redSince(runs);
      if (
        since !== undefined &&
        context.api.now().getTime() - since.createdAt > DAY
      )
        findings.push(
          finding(
            { repo: WEB, check: "antelope-web-build", subject: path },
            `${path} has been red since ${new Date(since.createdAt).toISOString()}: ${since.url}`,
            `${path} is green.`,
          ),
        );
    }
    return found(findings);
  },
};
