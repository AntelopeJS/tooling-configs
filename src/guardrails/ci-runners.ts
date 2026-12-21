/**
 * The runner of each OS a hand-written job runs on, chosen at run time: the repository variable when it is set, else
 * the organisation variable `privateVariable` when the OS has one, else Blacksmith's two-vCPU image, whatever the
 * repository's visibility. Only Linux has a private variable. The shared workflows choose theirs the same way.
 */
const RUNNERS = {
  linux: {
    variable: "RUNNER_CI",
    privateVariable: "RUNNER_CI_PRIVATE",
    label: "blacksmith-2vcpu-ubuntu-2404",
  },
  windows: {
    variable: "RUNNER_CI_WINDOWS",
    privateVariable: undefined,
    label: "blacksmith-2vcpu-windows-2025",
  },
} as const;

/** An OS sync has a runner for. */
export type Os = keyof typeof RUNNERS;

function runnerChoice(os: Os): string {
  const { variable, privateVariable, label } = RUNNERS[os];
  const fallback = privateVariable ? `vars.${privateVariable} || ` : "";
  return `vars.${variable} || ${fallback}'${label}'`;
}

/** The `runs-on` sync writes for a hand-written job of each OS. */
export const RUNS_ON: Readonly<Record<Os, string>> = {
  linux: `\${{ ${runnerChoice("linux")} }}`,
  windows: `\${{ ${runnerChoice("windows")} }}`,
};

/** The `runs-on` of a job on a matrix `os`: the choice of `os` for the leg whose `matrix.os` is `label`, the other OS's for every other leg. */
export function matrixRunsOn(label: string, os: Os): string {
  const other: Os = os === "windows" ? "linux" : "windows";
  return `\${{ matrix.os == '${label}' && (${runnerChoice(os)}) || (${runnerChoice(other)}) }}`;
}

const WHOLE_EXPRESSION = /^\$\{\{([\s\S]*)\}\}$/;
const PRIVATE_SLOT = String.raw`(?:vars\.${RUNNERS.linux.privateVariable}\s*\|\|\s*)?`;
/** A choice of {@link runnerChoice}'s shape: a variable, then the private variable or not, then a label. */
const CHOICE = String.raw`vars\.\w+\s*\|\|\s*${PRIVATE_SLOT}'[^']*'`;
/** The choice of an earlier sync, which sent a public repository to GitHub's runner of its OS. */
const VISIBILITY_CHOICE = String.raw`vars\.\w+\s*\|\|\s*\(\s*github\.event\.repository\.visibility\s*==\s*'public'\s*&&\s*'[^']*'\s*\|\|\s*${PRIVATE_SLOT}'[^']*'\s*\)`;
const WHOLE_VISIBILITY_CHOICE = new RegExp(
  String.raw`^\s*${VISIBILITY_CHOICE}\s*$`,
);
const BRANCH = String.raw`'[^']*'|vars\.\w+|\(\s*(?:${CHOICE}|${VISIBILITY_CHOICE})\s*\)`;
/** A `runs-on` ternary on `matrix.os` whose two branches are each a label, a variable or a choice, current or by visibility, captured in order. */
export const SIMPLE_TERNARY = new RegExp(
  String.raw`^\$\{\{\s*matrix\.os\s*==\s*'[^']+'\s*&&\s*(${BRANCH})\s*\|\|\s*(${BRANCH})\s*\}\}$`,
);

function osOf(label: string): Os | undefined {
  if (/windows/i.test(label)) return "windows";
  return /macos|arm/i.test(label) ? undefined : "linux";
}

/** The OS of a matrix label, read only from a name that says it: a Windows, or an Ubuntu or Linux one that is not Arm. */
export function legOsOf(label: string): Os | undefined {
  if (/arm/i.test(label)) return undefined;
  if (/windows/i.test(label)) return "windows";
  return /ubuntu|linux/i.test(label) ? "linux" : undefined;
}

/** The OS whose variable of {@link RUNNERS} the first `vars.<name>` of `term` names, else none. */
function variableOsOf(term: string): Os | undefined {
  const variable = /vars\.(\w+)/.exec(term)?.[1];
  if (variable === RUNNERS.linux.variable) return "linux";
  return variable === RUNNERS.windows.variable ? "windows" : undefined;
}

/** The OS of a choice, current or by visibility, with or without the private variable: that of its variable by {@link variableOsOf} when every runner label of it is of that OS, else none. */
function choiceOsOf(choice: string): Os | undefined {
  const os = variableOsOf(choice);
  const labels = choice.replace(/==\s*'public'/, "").matchAll(/'([^']*)'/g);
  return [...labels].every(([, label]) => osOf(label) === os) ? os : undefined;
}

/** The OS a ternary branch runs on: a label by {@link legOsOf}, a choice by {@link choiceOsOf}, else the OS of its variable. */
export function branchOsOf(term: string): Os | undefined {
  const literal = /^'([^']*)'$/.exec(term)?.[1];
  if (literal !== undefined) return legOsOf(literal);
  return term.startsWith("(") ? choiceOsOf(term) : variableOsOf(term);
}

function osOfChain(expression: string): Os | undefined {
  if (WHOLE_VISIBILITY_CHOICE.test(expression)) return choiceOsOf(expression);
  const literals: string[] = [];
  for (const term of expression.split("||").map((part) => part.trim())) {
    const literal = /^'([^']*)'$/.exec(term);
    if (literal) literals.push(literal[1]);
    else if (!/^vars\.\w+$/.test(term)) return undefined;
  }
  return osOf(literals.at(-1) ?? "");
}

/**
 * The {@link RUNS_ON} expression a `runs-on` string stands for: the Windows one when the label is, or the last literal of
 * an expression is, a Windows one, else the Linux one. A literal label maps by itself, an expression sync writes stays,
 * the visibility choice an earlier sync wrote, on a variable of {@link RUNNERS} whose labels are of that variable's OS,
 * maps by its variable, with or without the private variable and whatever its Blacksmith size, so a caller that sent a
 * public repository to GitHub's runner moves to Blacksmith, and an expression made only of `vars.<name>` and
 * `'literal'` terms joined by `||`, such as `${{ vars.RUNNER_CI || 'ubuntu-latest' }}`, maps by its last literal. `undefined` for a macOS or Arm label, which no
 * runner of {@link RUNS_ON} stands for, and for any other expression, which sync cannot resolve.
 */
export function runsOnFor(value: string): string | undefined {
  if (value === RUNS_ON.linux || value === RUNS_ON.windows) return value;
  const expression = WHOLE_EXPRESSION.exec(value.trim())?.[1];
  const os = !value.includes("${{")
    ? osOf(value)
    : expression === undefined
      ? undefined
      : osOfChain(expression);
  return os === undefined ? undefined : RUNS_ON[os];
}
