import type { GardenApi } from "../api.ts";
import type { Check } from "../check.ts";
import { ORG } from "../context.ts";
import { object, str } from "../json.ts";
import { finding, found, type Finding } from "../types.ts";

const ALTAB = "Altab-S-R-L";

const ORG_BASELINE = [
  "claude",
  "chatgpt-codex-connector",
  "pkg-pr-new",
  "antelopejs-release",
  "renovate",
  "gitguardian",
  "blacksmith-sh",
  "amp-for-github",
];

const ALTAB_BASELINE = [
  "claude",
  "chatgpt-codex-connector",
  "gitguardian",
  "blacksmith-sh",
  "amp-for-github",
];

interface Installation {
  slug: string;
  selection: string;
}

async function installations(
  api: GardenApi,
  org: string,
): Promise<Installation[]> {
  const pages = await api.pages(`/orgs/${org}/installations`, "installations");
  return pages.map((entry) => {
    const source = object(entry, "installation");
    return {
      slug: str(source, "app_slug"),
      selection: str(source, "repository_selection"),
    };
  });
}

function drift(org: string, apps: Installation[]): Finding[] {
  const baseline = org === ALTAB ? ALTAB_BASELINE : ORG_BASELINE;
  const findings: Finding[] = [];
  for (const app of apps) {
    if (/cursor/i.test(app.slug))
      findings.push(
        finding(
          { repo: org, check: "ai-apps", subject: `cursor:${app.slug}` },
          `Cursor's app ${app.slug} is installed on ${org}.`,
          `The app is uninstalled from ${org}.`,
        ),
      );
    if (app.selection === "all" && !baseline.includes(app.slug))
      findings.push(
        finding(
          { repo: org, check: "ai-apps", subject: `app:${app.slug}` },
          `${app.slug} is installed on all repositories of ${org} and is not in the baseline.`,
          `${app.slug} is limited to selected repositories, or Antony adds it to the baseline.`,
        ),
      );
  }
  return findings;
}

export const aiApps: Check = {
  id: "ai-apps",
  async run(context) {
    const findings: Finding[] = [];
    for (const org of [ORG, ALTAB])
      findings.push(...drift(org, await installations(context.api, org)));
    return found(findings);
  },
};
