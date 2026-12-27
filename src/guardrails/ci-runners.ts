/**
 * The runner of each OS a hand-written job runs on, chosen at run time: the repository variable when it is set, else
 * GitHub's runner for a public repository, else the organisation variable `privateVariable` when the OS has one, else
 * Blacksmith's two-vCPU image for any other repository or an event without the visibility. Only Linux has a private
 * variable. The shared workflows choose theirs the same way.
 */
const RUNNERS = {
  linux: {
    variable: "RUNNER_CI",
    public: "ubuntu-latest",
    privateVariable: "RUNNER_CI_PRIVATE",
    private: "blacksmith-2vcpu-ubuntu-2404",
  },
  windows: {
    variable: "RUNNER_CI_WINDOWS",
    public: "windows-latest",
    privateVariable: undefined,
    private: "blacksmith-2vcpu-windows-2025",
  },
} as const;

/** An OS sync has a runner for. */
export type Os = keyof typeof RUNNERS;

function runnerChoice(os: Os): string {
  const {
    variable,
    public: open,
    privateVariable,
    private: closed,
  } = RUNNERS[os];
  const fallback = privateVariable ? `vars.${privateVariable} || ` : "";
  return `vars.${variable} || (github.event.repository.visibility == 'public' && '${open}' || ${fallback}'${closed}')`;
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
const CHOICE = String.raw`vars\.\w+\s*\|\|\s*\(\s*github\.event\.repository\.visibility\s*==\s*'public'\s*&&\s*'[^']*'\s*\|\|\s*(?:vars\.${RUNNERS.linux.privateVariable}\s*\|\|\s*)?'[^']*'\s*\)`;
const WHOLE_CHOICE = new RegExp(String.raw`^\s*${CHOICE}\s*$`);
/** A `runs-on` ternary on `matrix.os` whose two branches are each a label, a variable or a visibility choice, captured in order. */
export const SIMPLE_TERNARY = new RegExp(
  String.raw`^\$\{\{\s*matrix\.os\s*==\s*'[^']+'\s*&&\s*('[^']*'|vars\.\w+|\(\s*${CHOICE}\s*\))\s*\|\|\s*('[^']*'|vars\.\w+|\(\s*${CHOICE}\s*\))\s*\}\}$`,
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

/** The OS of a visibility choice, with or without the private variable: that of its variable by {@link variableOsOf} when both its labels are of that OS, else none. */
function choiceOsOf(choice: string): Os | undefined {
  const os = variableOsOf(choice);
  const labels = [...choice.matchAll(/'([^']*)'/g)].slice(1);
  return labels.every(([, label]) => osOf(label) === os) ? os : undefined;
}

/** The OS a ternary branch runs on: a label by {@link legOsOf}, a visibility choice by {@link choiceOsOf}, else the OS of its variable. */
export function branchOsOf(term: string): Os | undefined {
  const literal = /^'([^']*)'$/.exec(term)?.[1];
  if (literal !== undefined) return legOsOf(literal);
  return term.startsWith("(") ? choiceOsOf(term) : variableOsOf(term);
}

function osOfChain(expression: string): Os | undefined {
  if (WHOLE_CHOICE.test(expression)) return choiceOsOf(expression);
  const terms = expression.split("||").map((part) => part.trim());
  const literals: string[] = [];
  for (const term of terms) {
    const literal = /^'([^']*)'$/.exec(term);
    if (literal) literals.push(literal[1]);
    else if (!/^vars\.\w+$/.test(term)) return undefined;
  }
  if (literals.length) return osOf(literals.at(-1) ?? "");
  const oses = new Set(terms.map(variableOsOf));
  return oses.size === 1 ? [...oses][0] : undefined;
}

/**
 * The {@link RUNS_ON} expression a `runs-on` string stands for: the Windows one when the label is, or the last literal of
 * an expression is, a Windows one, else the Linux one. A literal label maps by itself, an expression sync writes stays,
 * the visibility choice of a variable of {@link RUNNERS} whose labels are of that variable's OS maps by its variable,
 * with or without the private variable, so the Linux expression of an earlier sync, written without
 * `vars.RUNNER_CI_PRIVATE`, moves to the current one, and an expression made only of `vars.<name>` and `'literal'` terms joined by `||`, such as
 * `${{ vars.RUNNER_CI || 'ubuntu-latest' }}`, maps by its last literal, and one with no literal maps to the OS of
 * its variables when every one is a variable of {@link RUNNERS} of the same OS. `undefined` for a macOS or Arm label, which no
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
