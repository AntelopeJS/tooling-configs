import { posix } from "node:path";
import { major, minVersion, validRange } from "semver";

import type { TestCommand } from "../../guardrails/test-script.ts";
import { PartialFailure, scanEach, type Check } from "../check.ts";
import type { GardenContext, GardenRepo } from "../context.ts";
import {
  object,
  optChild,
  optStr,
  parseJson,
  stringValues,
  strings,
} from "../json.ts";
import { mayRun, remoteTestCommands, suiteName } from "../suite-runs.ts";
import { finding, found, type Finding } from "../types.ts";

const TEST_SETUP = "test-setup";
const MANIFEST = "package.json";
const PNPM_WORKSPACE = "pnpm-workspace.yaml";
const NOT_OWN = /(?:^|\/)(?:node_modules|fixtures)\//u;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/u;
const FORMAL_SKILL = /^\.agents\/skills\/(formal-[\w-]+)\/SKILL\.md$/u;
const FORMAL_RUNNER = /(?:^|\/)[^/]*formal[^/]*\.[cm]?[jt]s$/u;
const CONFORMANCE_SUITE =
  /(?:^|\/)conformance(?:\/(?:.*\/)?[^/]+)?\.(?:test|spec)\.[cm]?[jt]s$/u;
const TEST_FILE = /[\w./-]+\.(?:test|spec)\.[cm]?[jt]s/gu;
const FENCE = /^```[^\n]*\n([\s\S]*?)^```/gmu;
const SCRIPT_RUN =
  /\b(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?(?:-s\s+)?([\w:.-]+)/gu;
const MOCKED = /\buseMock:\s*true\b/u;

/** The test tools compared across the organization, by package name. */
const TOOLS = new Map([
  ["vitest", "vitest"],
  ["mocha", "mocha"],
  ["@playwright/test", "playwright"],
  ["playwright", "playwright"],
  ["playwright-core", "playwright"],
  ["fast-check", "fast-check"],
]);

interface ToolRange {
  path: string;
  tool: string;
  name: string;
  range: string;
  major: number;
}

/** An AntelopeJS package and the test configuration `ajs module test` runs it with. */
interface TestedPackage {
  repo: string;
  name: string;
  implements: string[];
  config: string | undefined;
  configText: string | undefined;
}

interface RepoSetup {
  repo: string;
  findings: Finding[];
  ranges: ToolRange[];
  packages: TestedPackage[];
}

/** The files of a repository that say which tests it runs. */
interface RepoFiles {
  tree: string[];
  manifests: Map<string, string>;
  scripts: Map<string, string>;
  /** The workflow files without their comments. */
  workflows: string;
  commands: TestCommand[];
}

function problem(
  repo: string,
  subject: string,
  evidence: string,
  doneMeans: string,
): Finding {
  return finding({ repo, check: TEST_SETUP, subject }, evidence, doneMeans);
}

async function textsByPath(
  context: GardenContext,
  repo: GardenRepo,
  paths: readonly string[],
): Promise<Map<string, string>> {
  const texts = await context.texts(repo, paths);
  return new Map(
    paths.flatMap((path, index): [string, string][] => {
      const text = texts[index];
      return text === undefined ? [] : [[path, text]];
    }),
  );
}

function scriptsNamed(text: string): string[] {
  return [...text.matchAll(SCRIPT_RUN)].map(([, name]) => name);
}

async function repoFiles(
  context: GardenContext,
  repo: GardenRepo,
): Promise<RepoFiles> {
  const tree = (await context.tree(repo)).filter((path) => !NOT_OWN.test(path));
  const manifests = await textsByPath(
    context,
    repo,
    tree.filter(
      (path) => posix.basename(path) === MANIFEST || path === PNPM_WORKSPACE,
    ),
  );
  const workflows = [
    ...(
      await textsByPath(
        context,
        repo,
        tree.filter((path) => WORKFLOW.test(path)),
      )
    ).values(),
  ]
    .join("\n")
    .replaceAll(/^\s*#.*$/gmu, "");
  const root = manifests.get(MANIFEST);
  const scripts = stringValues(
    root === undefined
      ? undefined
      : optChild(object(parseJson(root), MANIFEST), "scripts"),
  );
  return {
    tree,
    manifests,
    scripts,
    workflows,
    commands: remoteTestCommands(manifests, [
      ...new Set(["test", ...scriptsNamed(workflows)]),
    ]),
  };
}

function testScript(repo: string, { manifests, scripts }: RepoFiles) {
  const script = scripts.get("test");
  if (!script || remoteTestCommands(manifests, ["test"]).length > 0) return [];
  return [
    problem(
      repo,
      "test-script",
      `The root test script runs no test: \`${script}\`.`,
      "The root test script runs the tests of the repository, and the test:runs step of antelopejs-checks passes.",
    ),
  ];
}

/** The test files the command block of a SKILL.md runs, itself or through a script of the repository. */
function skillTests(markdown: string, { tree, scripts }: RepoFiles): string[] {
  const block = [...markdown.matchAll(FENCE)]
    .map(([, body]) => body)
    .join("\n");
  const commands = [
    block,
    ...scriptsNamed(block).map((name) => scripts.get(name) ?? ""),
  ].join("\n");
  const names = new Set((commands.match(TEST_FILE) ?? []).map(suiteName));
  return tree.filter((path) =>
    [...names].some((name) => `/${suiteName(path)}`.endsWith(`/${name}`)),
  );
}

async function formalSkills(
  context: GardenContext,
  repo: GardenRepo,
  files: RepoFiles,
): Promise<Finding[]> {
  const skills = files.tree.flatMap((path) => {
    const name = FORMAL_SKILL.exec(path)?.[1];
    return name === undefined || files.workflows.includes(name)
      ? []
      : [{ name, path }];
  });
  if (skills.length === 0) return [];
  const runners = [
    ...(
      await textsByPath(
        context,
        repo,
        files.tree.filter(
          (path) => !path.startsWith(".") && FORMAL_RUNNER.test(path),
        ),
      )
    ).values(),
  ].join("\n");
  const markdown = await textsByPath(
    context,
    repo,
    skills.map(({ path }) => path),
  );
  return skills.flatMap(({ name, path }) => {
    if (runners.includes(name)) return [];
    const hasChecker = files.tree.includes(`${posix.dirname(path)}/check.mjs`);
    const tests = hasChecker ? [] : skillTests(markdown.get(path) ?? "", files);
    const isRun = (test: string) =>
      files.commands.some((command) => mayRun(command, test));
    if (tests.length > 0 && tests.every(isRun)) return [];
    const unrun = tests.filter((test) => !isRun(test));
    return [
      problem(
        repo.name,
        `formal:${name}`,
        `No workflow or test names ${name}${unrun.length ? `, and no script CI runs reaches ${unrun.join(", ")}` : ""}.`,
        `A CI job or a test the root test script runs executes the check of ${posix.dirname(path)}.`,
      ),
    ];
  });
}

function conformanceSuites(repo: string, files: RepoFiles): Finding[] {
  return files.tree
    .filter(
      (path) =>
        CONFORMANCE_SUITE.test(path) &&
        !files.commands.some((command) => mayRun(command, path)),
    )
    .map((path) =>
      problem(
        repo,
        `conformance:${path}`,
        `No script CI runs reaches ${path}: the test commands are ${files.commands.map(({ command }) => `\`${command}\``).join(", ") || "none"}.`,
        `A script CI runs executes ${path}.`,
      ),
    );
}

async function testedPackages(
  context: GardenContext,
  repo: GardenRepo,
  { manifests }: RepoFiles,
): Promise<TestedPackage[]> {
  const packages = [...manifests].flatMap(([path, text]) => {
    if (posix.basename(path) !== MANIFEST) return [];
    const source = object(parseJson(text), path);
    const name = optStr(source, "name");
    const antelope = optChild(source, "antelopeJs");
    if (name === undefined || antelope === undefined) return [];
    const config = optStr(antelope, "test");
    return [
      {
        repo: repo.name,
        name,
        implements: strings(antelope, "implements"),
        config: config && posix.join(posix.dirname(path), config),
      },
    ];
  });
  const texts = await textsByPath(
    context,
    repo,
    packages.flatMap(({ config }) => (config ? [config] : [])),
  );
  return packages.map((entry) => ({
    ...entry,
    configText: entry.config && texts.get(entry.config),
  }));
}

function toolRanges({ manifests }: RepoFiles): ToolRange[] {
  return [...manifests].flatMap(([path, text]) => {
    if (posix.basename(path) !== MANIFEST) return [];
    const source = object(parseJson(text), path);
    return ["dependencies", "devDependencies"].flatMap((group) =>
      [...stringValues(optChild(source, group))].flatMap(([name, range]) => {
        const tool = TOOLS.get(name);
        const lowest =
          tool === undefined || validRange(range) === null
            ? null
            : minVersion(range);
        return tool === undefined || lowest === null
          ? []
          : [{ path, tool, name, range, major: major(lowest) }];
      }),
    );
  });
}

/** The newest major that more than half of the repositories using a tool are at or past. */
function commonMajor(newest: readonly number[]): number | undefined {
  return [...new Set(newest)]
    .sort((a, b) => b - a)
    .find(
      (candidate) =>
        newest.filter((value) => value >= candidate).length * 2 > newest.length,
    );
}

function oldMajors(setups: readonly RepoSetup[]): Finding[] {
  return [...new Set(TOOLS.values())].flatMap((tool) => {
    const users = setups
      .map(({ repo, ranges }) => ({
        repo,
        ranges: ranges.filter((range) => range.tool === tool),
      }))
      .filter(({ ranges }) => ranges.length > 0);
    const newest = users.map(({ ranges }) =>
      Math.max(...ranges.map((range) => range.major)),
    );
    const common = commonMajor(newest);
    if (common === undefined) return [];
    const upToDate = newest.filter((value) => value >= common).length;
    return users.flatMap(({ repo, ranges }) => {
      const old = ranges.filter((range) => range.major < common);
      return old.length === 0
        ? []
        : [
            problem(
              repo,
              `major:${tool}`,
              `${old.map(({ path, name, range }) => `${path} has ${name} ${range}`).join("; ")}, while ${upToDate} of the ${users.length} repositories that use it are on ${common} or newer.`,
              `Every ${tool} range of the repository is on major ${common} or newer.`,
            ),
          ];
    });
  });
}

/** Interfaces whose suite runs against a mocked module both in their own repository and in that of every module that implements them. */
function mockedSuites(packages: readonly TestedPackage[]): Finding[] {
  const isMocked = ({ configText }: TestedPackage) =>
    configText !== undefined && MOCKED.test(configText);
  return packages.flatMap((entry) => {
    const modules = packages.filter((other) =>
      other.implements.includes(entry.name),
    );
    if (
      !isMocked(entry) ||
      !modules.every(isMocked) ||
      !modules.some(({ name }) => entry.configText?.includes(name))
    )
      return [];
    const configs = [entry, ...modules].map(
      ({ repo, config }) => `${repo} ${config}`,
    );
    return [
      problem(
        entry.repo,
        "conformance:mock",
        `The suite of ${entry.name} runs only on a mock: ${configs.join(" and ")} set \`useMock: true\`.`,
        `A script CI runs executes the suite of ${entry.name} on the real service.`,
      ),
    ];
  });
}

async function scan(
  context: GardenContext,
  repo: GardenRepo,
): Promise<RepoSetup> {
  const files = await repoFiles(context, repo);
  return {
    repo: repo.name,
    findings: [
      ...testScript(repo.name, files),
      ...(await formalSkills(context, repo, files)),
      ...conformanceSuites(repo.name, files),
    ],
    ranges: toolRanges(files),
    packages: await testedPackages(context, repo, files),
  };
}

/** Reports every repository whose tests are not set up like the others' or do not run: a root test script with no test, an old major of a test tool, a formal skill or a conformance suite CI never runs, and an interface suite that only meets a mock. */
export const testSetup: Check = {
  id: TEST_SETUP,
  async run(context) {
    const { results, failures } = await scanEach(
      await context.repos(),
      async (repo) => [await scan(context, repo)],
    );
    const findings = [
      ...results.flatMap((setup) => setup.findings),
      ...oldMajors(results),
      ...mockedSuites(results.flatMap(({ packages }) => packages)),
    ];
    if (failures.length) throw new PartialFailure(findings, failures);
    return found(findings);
  },
};
