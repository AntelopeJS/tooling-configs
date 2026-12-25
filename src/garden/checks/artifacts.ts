import type { Check } from "../check.ts";
import { type GardenContext, type GardenRepo, ORG } from "../context.ts";
import { artifacts } from "../decode.ts";
import { list, object, parseJson, str, type JsonObject } from "../json.ts";
import { firstZipEntry } from "../zip.ts";
import { finding, found, skip, type Finding } from "../types.ts";

const WORKFLOWS_REPO = ".github";

/** The newest unexpired report on the default branch: of the newest push or scheduled run that kept one. Undefined when the workflow does not exist, null when no run kept a report. */
async function latestReport(
  context: GardenContext,
  repo: GardenRepo,
  workflow: string,
  name: string,
): Promise<JsonObject | null | undefined> {
  const runs = await context.branchRuns(repo, workflow, repo.defaultBranch);
  if (runs === undefined) return undefined;
  const root = `/repos/${ORG}/${repo.name}/actions`;
  for (const run of runs) {
    const [latest] = artifacts(
      await context.api.json(`${root}/runs/${run.id}/artifacts?name=${name}`),
    )
      .filter((artifact) => !artifact.expired)
      .sort((a, b) => b.createdAt - a.createdAt);
    if (latest === undefined) continue;
    const archive = await context.api.bytes(
      `${root}/artifacts/${latest.id}/zip`,
    );
    return object(parseJson(firstZipEntry(archive)), name);
  }
  return null;
}

export const linkRot: Check = {
  id: "link-rot",
  async run(context) {
    const workflows = (await context.repos()).find(
      ({ name }) => name === WORKFLOWS_REPO,
    );
    const report =
      workflows &&
      (await latestReport(context, workflows, "link-rot.yml", "link-rot"));
    if (report === undefined)
      return skip("AntelopeJS/.github has no link-rot.yml yet");
    if (report === null) return skip("no link-rot artifact exists yet");
    const repos = object(report.repos ?? {}, "repos");
    const findings: Finding[] = [];
    for (const repo of Object.keys(repos)) {
      const files = object(repos[repo], repo);
      for (const file of Object.keys(files)) {
        const links = list(files[file], file).map((link) => object(link, file));
        if (links.length)
          findings.push(
            finding(
              { repo: repo, check: "link-rot", subject: file },
              `${links.length} dead external links in ${file}: ${links.map((link) => str(link, "url")).join(", ")}`,
              `Every external link in ${file} resolves.`,
            ),
          );
      }
    }
    return found(findings);
  },
};
