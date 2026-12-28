/** A calendar day as `YYYY-MM-DD`. */
export type IsoDate = `${number}-${number}-${number}`;

/** When a rule shipped and, once it fails CI, when it was promoted from warning to error. */
export interface Rollout {
  added: IsoDate;
  promoted?: IsoDate;
}

/** Days a new rule reports as a warning before it can be promoted. */
export const WARNING_DAYS = 7;

/** The nightly sets this to `error` so a rule still in warning reports at error and the consumers that break it fail. */
export const ROLLOUT_ENV = "ANTELOPEJS_ROLLOUT_SEVERITY";

/** Every anti-slop and antelopejs rule by full id. A rule with no `promoted` date reports as a warning; setting it is the explicit promotion to error. */
export const RULE_ROLLOUT = {
  "anti-slop/no-chained-type-assertions": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-conditional-empty-object-spread": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-known-value-widening": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-module-mocking": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-object-parameters": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-reflect-apply": { added: "2026-09-03", promoted: "2026-09-03" },
  "anti-slop/no-reflect-get": { added: "2026-09-03", promoted: "2026-09-03" },
  "anti-slop/no-runtime-typeof": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-shape-in-symbol-names": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-unknown-parameters": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-unknown-returns": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-unknown-type-aliases": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-unsafe-dictionary-type": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/no-widen-then-assert": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "anti-slop/require-safety-comment-for-type-assertion": {
    added: "2026-09-03",
    promoted: "2026-09-03",
  },
  "antelopejs/no-comments": { added: "2026-10-25", promoted: "2026-10-25" },
  "antelopejs/no-constant-value-assertion": {
    added: "2026-10-25",
    promoted: "2026-10-25",
  },
  "antelopejs/no-dist-import": { added: "2026-12-24" },
  "antelopejs/no-fs-read-in-tests": {
    added: "2026-10-25",
    promoted: "2026-10-25",
  },
  "antelopejs/no-inherited-key-lookup": {
    added: "2026-10-30",
    promoted: "2026-10-30",
  },
  "antelopejs/no-interface-instanceof": {
    added: "2026-11-25",
    promoted: "2026-11-25",
  },
  "antelopejs/no-optional-dependency-value-import": {
    added: "2026-12-11",
    promoted: "2026-12-11",
  },
  "antelopejs/no-presence-only-type-guard": {
    added: "2026-10-30",
    promoted: "2026-10-30",
  },
  "antelopejs/no-read-then-insert": {
    added: "2026-11-10",
    promoted: "2026-11-10",
  },
  "antelopejs/no-reexported-import": { added: "2026-12-24" },
  "antelopejs/no-self-import-in-tests": {
    added: "2026-10-28",
    promoted: "2026-10-28",
  },
  "antelopejs/no-typeof-function-only-test": {
    added: "2026-10-25",
    promoted: "2026-10-25",
  },
  "antelopejs/no-unrun-query": { added: "2026-11-14", promoted: "2026-11-14" },
  "antelopejs/no-unsafe-object-assign": {
    added: "2026-11-09",
    promoted: "2026-11-09",
  },
  "antelopejs/no-wall-clock-test-bound": { added: "2026-12-28" },
  "antelopejs/property-test-timeout": {
    added: "2026-11-28",
    promoted: "2026-11-28",
  },
  "antelopejs/refusal-key-in-locales": {
    added: "2026-11-27",
    promoted: "2026-11-27",
  },
  "antelopejs/refusal-message-is-key": {
    added: "2026-11-25",
    promoted: "2026-11-25",
  },
  "antelopejs/require-assertion": {
    added: "2026-10-25",
    promoted: "2026-10-25",
  },
  "antelopejs/require-tsconfig-include": {
    added: "2026-11-04",
    promoted: "2026-11-04",
  },
  "antelopejs/require-tsconfig-types": {
    added: "2026-11-09",
    promoted: "2026-11-09",
  },
  "antelopejs/shared-test-timeout": {
    added: "2026-11-27",
    promoted: "2026-11-27",
  },
} satisfies Record<string, Rollout>;

/** A full rule id of the anti-slop or antelopejs plugin. */
export type RolloutRule = keyof typeof RULE_ROLLOUT;

/** Whether `name` is a rule of the table. */
export function isRolloutRule(name: string): name is RolloutRule {
  return Object.hasOwn(RULE_ROLLOUT, name);
}

/** `error` for a promoted rule or under {@link ROLLOUT_ENV}`=error`, else `warn`. */
export function rolloutSeverity(
  rollout: Rollout,
  env: NodeJS.ProcessEnv = process.env,
): "warn" | "error" {
  return rollout.promoted !== undefined || env[ROLLOUT_ENV] === "error"
    ? "error"
    : "warn";
}

/** The severity `rule` reports at now. */
export function ruleSeverity(rule: RolloutRule): "warn" | "error" {
  if (!Object.hasOwn(RULE_ROLLOUT, rule))
    throw new RangeError(`No rollout entry for ${rule}`);
  const rollout: Rollout = RULE_ROLLOUT[rule];
  return rolloutSeverity(rollout);
}

/** Each of `rules` at the severity {@link ruleSeverity} gives it. */
export function atRolloutSeverity(
  ...rules: RolloutRule[]
): Record<string, "warn" | "error"> {
  return Object.fromEntries(rules.map((rule) => [rule, ruleSeverity(rule)]));
}

/** The rules still in warning with the day each was added, oldest first. */
export function warningRules(): { rule: RolloutRule; added: IsoDate }[] {
  return Object.entries<Rollout>(RULE_ROLLOUT)
    .flatMap(([rule, rollout]) =>
      isRolloutRule(rule) && rollout.promoted === undefined
        ? [{ rule, added: rollout.added }]
        : [],
    )
    .toSorted((a, b) => a.added.localeCompare(b.added));
}
