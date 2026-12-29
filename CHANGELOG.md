# Changelog

## v0.14.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.13.0...v0.14.0)

### 🚀 Enhancements

- **guardrails:** Warn on a wall-clock limit inside a test assertion ([#701](https://github.com/AntelopeJS/tooling-configs/pull/701))
- **checks:** Ask every perf pull request for a budget ([#702](https://github.com/AntelopeJS/tooling-configs/pull/702))
- **guardrails:** Catch knip, page length and config version mistakes before CI or a release ([#703](https://github.com/AntelopeJS/tooling-configs/pull/703))
- **garden:** Report a failed check as a finding and drop seven checks that report nothing ([#704](https://github.com/AntelopeJS/tooling-configs/pull/704))
- **guardrails:** Keep working public surface that no repository of ours uses ([#706](https://github.com/AntelopeJS/tooling-configs/pull/706))

### 🔥 Performance

- **garden:** Leave skipped check runs out of the flaky-tests queries ([#694](https://github.com/AntelopeJS/tooling-configs/pull/694))

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#680](https://github.com/AntelopeJS/tooling-configs/pull/680))
- Patch the defects a full review of the repo found ([#681](https://github.com/AntelopeJS/tooling-configs/pull/681))
- **sync:** Keep formal checks running and match AGENTS.md to the repository ([#690](https://github.com/AntelopeJS/tooling-configs/pull/690))
- Keep one stuck lease or stale lock from blocking other runs ([#687](https://github.com/AntelopeJS/tooling-configs/pull/687))
- **consumers:** Pass the consumer environment to the sync check ([#682](https://github.com/AntelopeJS/tooling-configs/pull/682))
- **consumers:** Plan ci.yml without loading the dependency-cruiser config ([#691](https://github.com/AntelopeJS/tooling-configs/pull/691))
- **deps:** Update non-major dependencies ([#692](https://github.com/AntelopeJS/tooling-configs/pull/692))
- **garden:** Name a result kind in the Renovate search ([#695](https://github.com/AntelopeJS/tooling-configs/pull/695))
- **sync:** Keep README prose around broken or quoted markers ([#696](https://github.com/AntelopeJS/tooling-configs/pull/696))
- Read formal configs without comments, and four smaller misreads ([#697](https://github.com/AntelopeJS/tooling-configs/pull/697))
- **oxc:** Judge aliases, patterns and imported catches as TypeScript runs them ([#698](https://github.com/AntelopeJS/tooling-configs/pull/698))
- **guardrails:** Read scripts, catalogs and exports as the tools do ([#699](https://github.com/AntelopeJS/tooling-configs/pull/699))

### 💅 Refactors

- **garden:** Remove dead code, fixtures, and duplicate test helpers ([#707](https://github.com/AntelopeJS/tooling-configs/pull/707))
- **oxc:** Deduplicate guardrail rules, helpers, and tests ([#708](https://github.com/AntelopeJS/tooling-configs/pull/708))

### ✅ Tests

- **api-diff:** Skip the default lib check in fixtures ([#683](https://github.com/AntelopeJS/tooling-configs/pull/683))
- **lease:** Kill only the process a test saw, not a reused pid ([#689](https://github.com/AntelopeJS/tooling-configs/pull/689))
- Share compiled modules between the processes of pnpm test ([#693](https://github.com/AntelopeJS/tooling-configs/pull/693))
- Purge duplicate tests, fix flakes and split the longest files ([#700](https://github.com/AntelopeJS/tooling-configs/pull/700))

### 🤖 CI

- Share compiled modules between the test processes ([#684](https://github.com/AntelopeJS/tooling-configs/pull/684))
- Run checks beside ci / checks ([#685](https://github.com/AntelopeJS/tooling-configs/pull/685))
- Start the longest test files of each shard first ([#686](https://github.com/AntelopeJS/tooling-configs/pull/686))
- Split the tests over 12 shards ([#688](https://github.com/AntelopeJS/tooling-configs/pull/688))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.12.2...v0.13.0)

### 🚀 Enhancements

- **checks:** Catch a test helper that reads sources and a root test script that runs none ([#668](https://github.com/AntelopeJS/tooling-configs/pull/668))
- **garden:** Report repositories whose tests are not uniform or not run ([#669](https://github.com/AntelopeJS/tooling-configs/pull/669))
- **docs:** Ask for a shorter page and fail a folder above 12 entries ([#674](https://github.com/AntelopeJS/tooling-configs/pull/674))
- **guardrails:** Refuse a re-exported import and an import from a module's dist ([#673](https://github.com/AntelopeJS/tooling-configs/pull/673))
- Check locales, exports and docs versions with one shared command each ([#675](https://github.com/AntelopeJS/tooling-configs/pull/675))

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#678](https://github.com/AntelopeJS/tooling-configs/pull/678))
- Give each consumer its own environment and read reports from the default branch ([#679](https://github.com/AntelopeJS/tooling-configs/pull/679))
- **guardrails:** Hold one TypeScript program at a time in oxlint ([#671](https://github.com/AntelopeJS/tooling-configs/pull/671))
- **anti-slop:** Accept unknown in the exported types of an interface package ([#672](https://github.com/AntelopeJS/tooling-configs/pull/672))
- **capture:** End the run when a setup scene fails ([#676](https://github.com/AntelopeJS/tooling-configs/pull/676))
- **capture:** Run a captured menu action once ([#677](https://github.com/AntelopeJS/tooling-configs/pull/677))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.12.1...v0.12.2)

### 🩹 Fixes

- **lint:** Stop reporting a used private member as unused ([#667](https://github.com/AntelopeJS/tooling-configs/pull/667))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.12.0...v0.12.1)

### 🚀 Enhancements

- **docs:** Event store: logs and events in an opt-in database ([#665](https://github.com/AntelopeJS/tooling-configs/pull/665))

### 🩹 Fixes

- **api-diff:** Keep the negative answers of the bundler's usage search ([#662](https://github.com/AntelopeJS/tooling-configs/pull/662))
- **checks:** Read every resolved peer of the @antelopejs packages in a lockfile ([#663](https://github.com/AntelopeJS/tooling-configs/pull/663))
- **lint:** Leave out the folders of ajs dms prepare-types in ESLint, oxlint and oxfmt ([#664](https://github.com/AntelopeJS/tooling-configs/pull/664))
- **checks:** Run lockfile:frozen alone so lint never lists its temporary lockfile ([#666](https://github.com/AntelopeJS/tooling-configs/pull/666))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.13...v0.12.0)

### 🚀 Enhancements

- **sync:** Require Node.js 24 as the minimum engines.node ([#661](https://github.com/AntelopeJS/tooling-configs/pull/661))

### 🩹 Fixes

- **deps:** Move antelopejs-tsc to TypeScript 7.1 ([#659](https://github.com/AntelopeJS/tooling-configs/pull/659))

### 📖 Documentation

- **readme:** Name the default export both TypeScript 6 and 7 declare as any ([#660](https://github.com/AntelopeJS/tooling-configs/pull/660))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.13

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.12...v0.11.13)

### 🚀 Enhancements

- **checks:** Fail a test script that runs no test (Wd1076079-2) ([#655](https://github.com/AntelopeJS/tooling-configs/pull/655))

### 🩹 Fixes

- **guardrails:** Keep a workspace:^ on a 0.x sibling in checkEntry ([#657](https://github.com/AntelopeJS/tooling-configs/pull/657))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.12

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.11...v0.11.12)

### 🩹 Fixes

- **checks:** Run as many steps at once as the memory allows and print each as it ends (ANT-4356) ([#651](https://github.com/AntelopeJS/tooling-configs/pull/651))
- **guardrails:** Sync scans skip .dms-types staging folders ([#653](https://github.com/AntelopeJS/tooling-configs/pull/653))
- **guardrails:** The synced .agents/setup keeps the .nvmrc Node for later shells ([#654](https://github.com/AntelopeJS/tooling-configs/pull/654))

### 🏡 Chore

- **setup:** Install a JRE for the TLC tests (wd1076079-13) ([#656](https://github.com/AntelopeJS/tooling-configs/pull/656))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.11

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.10...v0.11.11)

### 🚀 Enhancements

- **guardrails:** Read the shell files a test script runs for its mocha timeout (ANT-4325) ([#647](https://github.com/AntelopeJS/tooling-configs/pull/647))
- **checks:** List the gates with --list and end each run with a line per gate (ANT-4327) ([#648](https://github.com/AntelopeJS/tooling-configs/pull/648))
- **sync:** Write .agents/setup under the template profile, in the template source (Wfd02531b-1) ([#649](https://github.com/AntelopeJS/tooling-configs/pull/649))

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#642](https://github.com/AntelopeJS/tooling-configs/pull/642))
- **consumers:** End the gh credential loop and bound installs so registry:drift finishes in an Amp orb ([#643](https://github.com/AntelopeJS/tooling-configs/pull/643))

### 🏡 Chore

- **deps:** Update dependency @types/node to ^24.19.5 ([#645](https://github.com/AntelopeJS/tooling-configs/pull/645))
- **deps:** Update pnpm to v10.34.10 ([#646](https://github.com/AntelopeJS/tooling-configs/pull/646))

### 🤖 CI

- Drop the ci:weights:check gate a new test file fails (ANT-4326) ([#644](https://github.com/AntelopeJS/tooling-configs/pull/644))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.10

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.9...v0.11.10)

### 🩹 Fixes

- **deps:** Update dependency @antelopejs/interface-dms to ~0.21.0 ([#640](https://github.com/AntelopeJS/tooling-configs/pull/640))
- **garden:** Ignore flaky runs created before the fix of the same key (ANT-4302) ([#641](https://github.com/AntelopeJS/tooling-configs/pull/641))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.9

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.8...v0.11.9)

### 🚀 Enhancements

- **checks:** Move the registry steps to a nightly registry:drift run and open the oxlint/oxfmt peer ranges ([#636](https://github.com/AntelopeJS/tooling-configs/pull/636))
- **lint:** Warn on a new anti-slop or antelopejs rule for 7 days and list its breakers nightly ([#638](https://github.com/AntelopeJS/tooling-configs/pull/638))
- **checks:** Report and rewrite a -next pin left after its stable release (ANT-4220) ([#639](https://github.com/AntelopeJS/tooling-configs/pull/639))

### 🩹 Fixes

- **garden:** Accept the preset repository's own renovate.json5 in conformance (ANT-4229) ([#635](https://github.com/AntelopeJS/tooling-configs/pull/635))
- **garden:** Exempt .github from the ci-node caller conformance check ([#637](https://github.com/AntelopeJS/tooling-configs/pull/637))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.7...v0.11.8)

### 🩹 Fixes

- **guardrails:** Skip fixture manifests in the dependency range checks ([#634](https://github.com/AntelopeJS/tooling-configs/pull/634))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.6...v0.11.7)

### 🚀 Enhancements

- **guardrails:** Let a CI profile keep extra push branches, preview in template-dms-demo ([#633](https://github.com/AntelopeJS/tooling-configs/pull/633))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.5...v0.11.6)

### 🩹 Fixes

- **guardrails:** Add the interface-consumers job only to interface packages with a version ([#632](https://github.com/AntelopeJS/tooling-configs/pull/632))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.4...v0.11.5)

### 🚀 Enhancements

- **guardrails:** Refuse a value import of an optionalDependencies package (ANT-4160) ([#625](https://github.com/AntelopeJS/tooling-configs/pull/625))
- **knip:** Read the .vue files of a front end that lists no vue (ANT-4174) ([#628](https://github.com/AntelopeJS/tooling-configs/pull/628))
- **guardrails:** Accept the Renovate preset's own repo and skip reusable workflows in the size check ([#630](https://github.com/AntelopeJS/tooling-configs/pull/630))

### 🩹 Fixes

- **checks:** Run the registry steps on a pull request that changes a manifest, lockfile, README or antelope.config.ts ([#626](https://github.com/AntelopeJS/tooling-configs/pull/626))
- **lease:** Stop the flaky mongod-per-lease test on Windows runners ([#627](https://github.com/AntelopeJS/tooling-configs/pull/627))
- **guardrails:** Accept oxfmt 0.82 and oxlint 1.97 (W0f87289b-25) ([#629](https://github.com/AntelopeJS/tooling-configs/pull/629))
- **guardrails:** Skip test files in no-optional-dependency-value-import ([#631](https://github.com/AntelopeJS/tooling-configs/pull/631))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.3...v0.11.4)

### 🚀 Enhancements

- **sync:** Write an interface-consumers job per interface package ([#621](https://github.com/AntelopeJS/tooling-configs/pull/621))
- **knip:** Report auto-imported exports no front-end file names ([#623](https://github.com/AntelopeJS/tooling-configs/pull/623))

### 🩹 Fixes

- **docs:** Extract the Windows Vale zip with PowerShell only ([#622](https://github.com/AntelopeJS/tooling-configs/pull/622))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.2...v0.11.3)

### 🩹 Fixes

- **readme-version:** Accept a dependency range that admits any stable release ([#620](https://github.com/AntelopeJS/tooling-configs/pull/620))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.1...v0.11.2)

### 🩹 Fixes

- **knip:** Skip the frontend-vue workspace in the @antelopejs/dms package ([#615](https://github.com/AntelopeJS/tooling-configs/pull/615))
- **sync:** Pin actions/setup-node to v7.2.0 in the generated ci.yml ([#616](https://github.com/AntelopeJS/tooling-configs/pull/616))
- **garden:** Skip checks-context while the newest ci.yml run is in progress ([#617](https://github.com/AntelopeJS/tooling-configs/pull/617))
- **docs:** Extract the Vale zip with PowerShell when unzip is missing ([#619](https://github.com/AntelopeJS/tooling-configs/pull/619))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/interface-database to v0.4.6 ([#618](https://github.com/AntelopeJS/tooling-configs/pull/618))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.11.0...v0.11.1)

### 🚀 Enhancements

- **size:** Reject every disable of a dms/* rule in check-size ([#611](https://github.com/AntelopeJS/tooling-configs/pull/611))
- **checks:** Fail a pull request that raises a guardrails.budgets.json number without a Budget-Raise reason ([#612](https://github.com/AntelopeJS/tooling-configs/pull/612))

### 🩹 Fixes

- **knip:** Count dms.email.ts and dms.server.ts as entries, never load frontend-vue's vitest config and ignore @nuxt/ui ([#610](https://github.com/AntelopeJS/tooling-configs/pull/610))
- **lockfile:** Run the frozen lockfile installs one after another ([#614](https://github.com/AntelopeJS/tooling-configs/pull/614))
- **knip:** Ignore the generated .dms-types*/** folders in frontend-vue ([#613](https://github.com/AntelopeJS/tooling-configs/pull/613))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.23...v0.11.0)

### 🚀 Enhancements

- **sync:** Run the shared CI gates from checks ([#604](https://github.com/AntelopeJS/tooling-configs/pull/604))
- **sync:** Keep the Renovate and module-locks jobs in the template source only ([#608](https://github.com/AntelopeJS/tooling-configs/pull/608))
- **knip:** Check a DMS module's frontend-vue by default ([#609](https://github.com/AntelopeJS/tooling-configs/pull/609))

### 🩹 Fixes

- **guardrails:** Run the TypeScript 7 install test without npm_config_* variables ([#605](https://github.com/AntelopeJS/tooling-configs/pull/605))
- **consumers:** Release the consumers:lint lock on every exit and take over a stale one ([#606](https://github.com/AntelopeJS/tooling-configs/pull/606))
- **capture:** Draw the working tree's packages and start a throwaway PostgreSQL ([#607](https://github.com/AntelopeJS/tooling-configs/pull/607))

#### ⚠️ Breaking Changes

- **knip:** Check a DMS module's frontend-vue by default ([#609](https://github.com/AntelopeJS/tooling-configs/pull/609))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.23

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.22...v0.10.23)

### 🚀 Enhancements

- **guardrails:** Fail checks when a dependency's engines.node floor exceeds the package's ([#597](https://github.com/AntelopeJS/tooling-configs/pull/597))
- **guardrails:** Export checkDependencyRanges through ./guardrails/dependency-ranges ([#598](https://github.com/AntelopeJS/tooling-configs/pull/598))

### 🩹 Fixes

- **consumers:** Fail the release when the synced CI stops reporting a required check ([#596](https://github.com/AntelopeJS/tooling-configs/pull/596))
- **sync:** List workspace siblings, refuse a profile that contradicts pack, ignore first-run files, add --explain ([#599](https://github.com/AntelopeJS/tooling-configs/pull/599))
- **guardrails:** Follow refusal sentences through wrappers, forwarders and ?: branches ([#600](https://github.com/AntelopeJS/tooling-configs/pull/600))
- **guardrails:** Do not require antelope-lock/ to be committed before the first commit ([#603](https://github.com/AntelopeJS/tooling-configs/pull/603))

### 📖 Documentation

- **sync:** List every coding agent dms-assistant runs on in the module catalog ([#601](https://github.com/AntelopeJS/tooling-configs/pull/601))

### 🏡 Chore

- **deps:** Update actions/setup-node action to v7.2.0 ([#602](https://github.com/AntelopeJS/tooling-configs/pull/602))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.22

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.21...v0.10.22)

### ✅ Tests

- **guardrails:** Hold sync to the declared floor of a compound or tilde range beside a newer locked patch ([#595](https://github.com/AntelopeJS/tooling-configs/pull/595))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.21

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.20...v0.10.21)

### 🩹 Fixes

- **guardrails:** Pass the required jobs and the draft flag to ci-verdict.yml from each caller's planning ([#594](https://github.com/AntelopeJS/tooling-configs/pull/594))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.20

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.19...v0.10.20)

### 🚀 Enhancements

- **guardrails:** Check every shipped and synced skill against Anthropic's skill rules ([#576](https://github.com/AntelopeJS/tooling-configs/pull/576))
- **guardrails:** Write the verdict as a call to ci-verdict.yml and read the private runner from RUNNER_CI_PRIVATE ([#581](https://github.com/AntelopeJS/tooling-configs/pull/581))

### 🔥 Performance

- **garden:** Read flaky-tests check suites through batched GraphQL ([#577](https://github.com/AntelopeJS/tooling-configs/pull/577))
- **garden:** Read files, branches, check suites and settings through batched GraphQL ([#582](https://github.com/AntelopeJS/tooling-configs/pull/582))

### 🩹 Fixes

- **checks:** Run dependency:ranges on Renovate pull requests ([#575](https://github.com/AntelopeJS/tooling-configs/pull/575))
- **guardrails:** Grant renovate-sync only contents write ([#579](https://github.com/AntelopeJS/tooling-configs/pull/579))
- **garden:** Allow the two private scratch repositories as org ruleset exclusions ([#578](https://github.com/AntelopeJS/tooling-configs/pull/578))
- **guardrails:** Close the ANT-3872 lint rule gaps ([#580](https://github.com/AntelopeJS/tooling-configs/pull/580))
- **guardrails:** Exclude pnpm and npm lockfile temp files from the size check ([#585](https://github.com/AntelopeJS/tooling-configs/pull/585))
- **guardrails:** Restore every package.json the frozen lockfile install rewrites ([#586](https://github.com/AntelopeJS/tooling-configs/pull/586))
- **guardrails:** Read a refusal status through its number literal type ([#589](https://github.com/AntelopeJS/tooling-configs/pull/589))
- **guardrails:** Move a config's package source version with the manifest range sync rewrites ([#588](https://github.com/AntelopeJS/tooling-configs/pull/588))
- **garden:** Floor GraphQL points at 1000 and retry a thrown network error ([#587](https://github.com/AntelopeJS/tooling-configs/pull/587))
- **guardrails:** Walk manifests without following symlinks or entering node_modules ([#590](https://github.com/AntelopeJS/tooling-configs/pull/590))
- **guardrails:** Match only lockfile temp files, list a spent budget once, gate refusal-message-is-key on DMS first ([#591](https://github.com/AntelopeJS/tooling-configs/pull/591))
- **guardrails:** Accept oxlint 1.96.0 and read getter and setter keys in shared-test-timeout ([#593](https://github.com/AntelopeJS/tooling-configs/pull/593))

### 📖 Documentation

- Name only contents: write for the renovate-sync job ([#584](https://github.com/AntelopeJS/tooling-configs/pull/584))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/interface-database to v0.4.5 ([#583](https://github.com/AntelopeJS/tooling-configs/pull/583))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.19

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.18...v0.10.19)

### 🚀 Enhancements

- **consumers:** Lint every org consumer against the unreleased build ([#563](https://github.com/AntelopeJS/tooling-configs/pull/563))
- **guardrails:** Expect a tilde on every @antelopejs range and let sync rewrite the compound form ([#571](https://github.com/AntelopeJS/tooling-configs/pull/571))

### 🩹 Fixes

- **guardrails:** Write a prepare script that runs under cmd.exe ([#564](https://github.com/AntelopeJS/tooling-configs/pull/564))
- **consumers:** Refuse a checkout dir with a node_modules in or above it ([#568](https://github.com/AntelopeJS/tooling-configs/pull/568))
- **sync:** Drop the Gate note when the ruleset already requires the named check ([#570](https://github.com/AntelopeJS/tooling-configs/pull/570))
- **sync:** Leave a sibling's compound range that spans more than its minor ([#572](https://github.com/AntelopeJS/tooling-configs/pull/572))
- **garden:** Stop REST calls under 1000 remaining and read annotations through GraphQL ([#573](https://github.com/AntelopeJS/tooling-configs/pull/573))

### 📖 Documentation

- **sync:** List dms-antelope-cloud in the DMS modules block ([#565](https://github.com/AntelopeJS/tooling-configs/pull/565))
- Document allowBuilds false entries written by sync ([#566](https://github.com/AntelopeJS/tooling-configs/pull/566))
- **worktrees:** Name the DMS test harness in place of the removed dms-control ([#574](https://github.com/AntelopeJS/tooling-configs/pull/574))

### ✅ Tests

- **guardrails:** Pin the dependency:ranges verdict on the range Renovate writes for a core minor ([#569](https://github.com/AntelopeJS/tooling-configs/pull/569))

### 🤖 CI

- **sync:** Run docs:sources for the cloud site ([#567](https://github.com/AntelopeJS/tooling-configs/pull/567))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.18

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.17...v0.10.18)

### 🩹 Fixes

- **guardrails:** Read nuxt typecheck as vue-tsc -b and let a tsconfig declare itself editor-only ([#557](https://github.com/AntelopeJS/tooling-configs/pull/557))
- **guardrails:** Print typecheck hint with a ./-prefixed path ([#560](https://github.com/AntelopeJS/tooling-configs/pull/560))
- **knip:** Return KnipConfiguration from antelopeKnipConfig ([#561](https://github.com/AntelopeJS/tooling-configs/pull/561))
- **guardrails:** Resolve a const string in a refusal template substitution ([#562](https://github.com/AntelopeJS/tooling-configs/pull/562))

### 🏡 Chore

- **deps:** Update dependency @types/node to ^24.19.4 ([#558](https://github.com/AntelopeJS/tooling-configs/pull/558))
- **deps:** Update non-major dependencies ([#559](https://github.com/AntelopeJS/tooling-configs/pull/559))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.17

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.16...v0.10.17)

### 🚀 Enhancements

- **guardrails:** Require this.timeout(0) on a mocha test that runs a fast-check property ([#542](https://github.com/AntelopeJS/tooling-configs/pull/542))
- **guardrails:** Fail sync --check on a tracked tsconfig no script or workflow typechecks ([#545](https://github.com/AntelopeJS/tooling-configs/pull/545))
- **guardrails:** Fail checks when a lockfile locks a peer outside an @antelopejs package's range ([#547](https://github.com/AntelopeJS/tooling-configs/pull/547))
- **guardrails:** Ship a page per lint rule and an antelopejs-lint-summary bin ([#550](https://github.com/AntelopeJS/tooling-configs/pull/550))
- **checks:** Fail when a nested pnpm lockfile drifts from its manifests ([#548](https://github.com/AntelopeJS/tooling-configs/pull/548))
- **guardrails:** Run hand-written CI jobs on Blacksmith's 2 vCPU runners ([#555](https://github.com/AntelopeJS/tooling-configs/pull/555))

### 🩹 Fixes

- **guardrails:** Check every 4xx assert in refusal-message-is-key ([#541](https://github.com/AntelopeJS/tooling-configs/pull/541))
- **guardrails:** Fail lockfile:module-peers when interface ranges in package.json and a module release cannot meet ([#543](https://github.com/AntelopeJS/tooling-configs/pull/543))
- **guardrails:** Ask the type checker whether a no-inherited-key-lookup parameter key is open ([#546](https://github.com/AntelopeJS/tooling-configs/pull/546))
- **guardrails:** Report an insert keyed on a natural _id that no catch guards ([#544](https://github.com/AntelopeJS/tooling-configs/pull/544))
- **guardrails:** Report a no-inherited-key-lookup read whose key is declared string, whatever the table's type ([#549](https://github.com/AntelopeJS/tooling-configs/pull/549))
- **guardrails:** Quiet a keyed insert its callers guard and report an imported helper's insert ([#551](https://github.com/AntelopeJS/tooling-configs/pull/551))
- **guardrails:** Report the races no-read-then-insert's caller quieting hid ([#552](https://github.com/AntelopeJS/tooling-configs/pull/552))
- **guardrails:** Stop no-read-then-insert recursing through a derived receiver ([#553](https://github.com/AntelopeJS/tooling-configs/pull/553))
- **garden:** Add blacksmith-sh to the all-repositories app baselines ([#554](https://github.com/AntelopeJS/tooling-configs/pull/554))
- **docs:** Skip dependency declarations when type-checking docs examples ([#556](https://github.com/AntelopeJS/tooling-configs/pull/556))
- **deps:** Update dependency dts-bundle-generator to v10 ([#526](https://github.com/AntelopeJS/tooling-configs/pull/526))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.16

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.15...v0.10.16)

### 🩹 Fixes

- **guardrails:** Never move a matrix leg to a runner of another OS ([#539](https://github.com/AntelopeJS/tooling-configs/pull/539))
- **guardrails:** Leave a matrix alone when an os key is spelled in another case ([#540](https://github.com/AntelopeJS/tooling-configs/pull/540))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.15

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.14...v0.10.15)

### 🚀 Enhancements

- **guardrails:** Choose each owned job's runner from the repository visibility ([#538](https://github.com/AntelopeJS/tooling-configs/pull/538))

### 🩹 Fixes

- **guardrails:** Close three edges of 0.10.14 in module-peers, the --timeout core guard and release.yml ([#535](https://github.com/AntelopeJS/tooling-configs/pull/535))
- **guardrails:** Let module-peers admit a prerelease its comparator set names past a bare '<X.Y.Z' ([#536](https://github.com/AntelopeJS/tooling-configs/pull/536))
- **guardrails:** Let module-peers skip the bare '<X.Y.Z' veto when semver's default rule admits the prerelease ([#537](https://github.com/AntelopeJS/tooling-configs/pull/537))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.14

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.13...v0.10.14)

### 🚀 Enhancements

- **guardrails:** Forward the release app secrets to the renovate-sync job ([#534](https://github.com/AntelopeJS/tooling-configs/pull/534))

### 🩹 Fixes

- **guardrails:** Judge no type-aware directive spelled typescript-eslint/ or eslint-plugin-typescript/ under a tsconfig oxlint cannot load ([#528](https://github.com/AntelopeJS/tooling-configs/pull/528))
- **guardrails:** Accept a locked prerelease inside a module's peer range in lockfile:module-peers ([#529](https://github.com/AntelopeJS/tooling-configs/pull/529))
- **lease:** Give a live mongod 120 s to listen, so a cold first start on Windows is not reported as dead ([#532](https://github.com/AntelopeJS/tooling-configs/pull/532))
- **guardrails:** Fail sync while a manifest running ajs module test admits a core that rejects --timeout ([#530](https://github.com/AntelopeJS/tooling-configs/pull/530))
- **guardrails:** Take gateHandJobs out of the gate and unwire the ci callers it wired ([#531](https://github.com/AntelopeJS/tooling-configs/pull/531))
- **guardrails:** Run every package of a workspace release.yml on a bare preview dispatch, siblings first ([#533](https://github.com/AntelopeJS/tooling-configs/pull/533))

### 🏡 Chore

- **deps:** Update dependency node to v26 ([#523](https://github.com/AntelopeJS/tooling-configs/pull/523))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.13

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.12...v0.10.13)

### 🩹 Fixes

- **guardrails:** Judge no type-aware directive under a tsconfig oxlint cannot load, and run suppressions after lint ([#524](https://github.com/AntelopeJS/tooling-configs/pull/524))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.12

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.11...v0.10.12)

### 🩹 Fixes

- **guardrails:** Keep formal skills out of formal-checks when the repo selects its own checks ([#520](https://github.com/AntelopeJS/tooling-configs/pull/520))

### 🤖 CI

- Pin hand-written jobs to the shared versions, add verify-tooling-configs ([#521](https://github.com/AntelopeJS/tooling-configs/pull/521))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.11

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.10...v0.10.11)

### 🚀 Enhancements

- **guardrails:** Sync the hand-written jobs of ci.yml onto Blacksmith, the shared pins and the ci gate ([#516](https://github.com/AntelopeJS/tooling-configs/pull/516))

### 🩹 Fixes

- **deps:** Update non-major dependencies ([#517](https://github.com/AntelopeJS/tooling-configs/pull/517))
- **guardrails:** Wire hand-written jobs into ci only for repos that opt in with gateHandJobs ([#519](https://github.com/AntelopeJS/tooling-configs/pull/519))

### 🏡 Chore

- **deps:** Update dependency release-it to v21 ([#518](https://github.com/AntelopeJS/tooling-configs/pull/518))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.10

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.9...v0.10.10)

### 🚀 Enhancements

- **guardrails:** Sync a verify-changes skill and point the Guardrails block to it ([#512](https://github.com/AntelopeJS/tooling-configs/pull/512))
- **guardrails:** Ship one CI test timeout for mocha and vitest ([#513](https://github.com/AntelopeJS/tooling-configs/pull/513))
- **guardrails:** Write the shared test timeout into mocha scripts on sync ([#514](https://github.com/AntelopeJS/tooling-configs/pull/514))

### 🩹 Fixes

- **guardrails:** Emit merge_group in the integration-branch CI triggers ([#515](https://github.com/AntelopeJS/tooling-configs/pull/515))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.9

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.8...v0.10.9)

### 🩹 Fixes

- **guardrails:** Carry the release-age policy into the published:types scratch project ([#511](https://github.com/AntelopeJS/tooling-configs/pull/511))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.7...v0.10.8)

### 🚀 Enhancements

- **guardrails:** Write the caller's verdict job and forward the nightly dispatch input ([#495](https://github.com/AntelopeJS/tooling-configs/pull/495))
- **guardrails:** Follow import aliases in refusal-message-is-key and add refusal-key-in-locales ([#505](https://github.com/AntelopeJS/tooling-configs/pull/505))
- **guardrails:** Read refusal keys from const objects through their string literal types ([#508](https://github.com/AntelopeJS/tooling-configs/pull/508))

### 🩹 Fixes

- **guardrails:** Tell a nested pnpm pin to copy the root pin and name an invalid package.json ([#494](https://github.com/AntelopeJS/tooling-configs/pull/494))
- **guardrails:** Accept a skipLibCheck true that only a git-ignored extended tsconfig sets ([#498](https://github.com/AntelopeJS/tooling-configs/pull/498))
- **guardrails:** Accept oxlint 1.95, oxfmt 0.80 and verdict as the required check ([#499](https://github.com/AntelopeJS/tooling-configs/pull/499))
- **garden:** Accept the admin always bypass on the own ruleset of k8s-gitops-infra ([#504](https://github.com/AntelopeJS/tooling-configs/pull/504))
- **guardrails:** Refuse a job that needs verdict and quote pnpm-workspace.yaml as Prettier asks ([#506](https://github.com/AntelopeJS/tooling-configs/pull/506))
- **knip:** Include .mts scripts in the default project ([#509](https://github.com/AntelopeJS/tooling-configs/pull/509))
- **guardrails:** Write and keep the verdict job with if: ${{ !cancelled() }} ([#510](https://github.com/AntelopeJS/tooling-configs/pull/510))

### 🏡 Chore

- **deps:** Update dependency @typescript-eslint/parser to v8.74.0 ([#496](https://github.com/AntelopeJS/tooling-configs/pull/496))
- **deps:** Update dependency knip to v6.48.0 ([#497](https://github.com/AntelopeJS/tooling-configs/pull/497))
- **deps:** Land the open Renovate updates and keep fixture pnpm from fetching itself ([#507](https://github.com/AntelopeJS/tooling-configs/pull/507))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.10.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.6...v0.10.7)

### 🩹 Fixes

- **guardrails:** Fail pnpm:release-age on a pnpm pin before 10.17.0 in any package.json ([#493](https://github.com/AntelopeJS/tooling-configs/pull/493))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.5...v0.10.6)

### 🩹 Fixes

- **guardrails:** Write packages in a nested pnpm-workspace.yaml ([#492](https://github.com/AntelopeJS/tooling-configs/pull/492))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.4...v0.10.5)

### 🚀 Enhancements

- **guardrails:** Hold every pnpm install to a one-day release age ([#491](https://github.com/AntelopeJS/tooling-configs/pull/491))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.3...v0.10.4)

### 🩹 Fixes

- **oxc:** Ignore all of .claude/skills in the preset ([#484](https://github.com/AntelopeJS/tooling-configs/pull/484))
- **guardrails:** Attach TSDoc only directly above its declaration, accept .vue module docs and the Vitest pragma ([#486](https://github.com/AntelopeJS/tooling-configs/pull/486))
- **guardrails:** Skip type-aware lint in the commit hook for files whose tsconfig cannot load ([#487](https://github.com/AntelopeJS/tooling-configs/pull/487))
- **guardrails:** Fail comment-proof when the head side compares 0 entries ([#485](https://github.com/AntelopeJS/tooling-configs/pull/485))
- **guardrails:** Report a .vue script that TypeScript reads as a global script ([#490](https://github.com/AntelopeJS/tooling-configs/pull/490))

### 📖 Documentation

- **eslint:** Document the inherited **/public ignore of antelopeNuxtConfig ([#483](https://github.com/AntelopeJS/tooling-configs/pull/483))
- **oxc:** State the no-unknown-parameters convention for aliases resolving to unknown ([#488](https://github.com/AntelopeJS/tooling-configs/pull/488))
- **guardrails:** Drop the unsynced adapter link from the technical-writing skill ([#489](https://github.com/AntelopeJS/tooling-configs/pull/489))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.2...v0.10.3)

### 🚀 Enhancements

- **guardrails:** Flag in with a non-literal key and parameter-keyed const tables in no-inherited-key-lookup ([#464](https://github.com/AntelopeJS/tooling-configs/pull/464))
- **guardrails:** Add refusal-message-is-key rule ([#467](https://github.com/AntelopeJS/tooling-configs/pull/467))
- **guardrails:** Add no-interface-instanceof rule ([#468](https://github.com/AntelopeJS/tooling-configs/pull/468))
- **guardrails:** Add lockfile:module-peers step ([#471](https://github.com/AntelopeJS/tooling-configs/pull/471))
- **guardrails:** Ban shifted params indexing and derive skipped builds ([#474](https://github.com/AntelopeJS/tooling-configs/pull/474))

### 🩹 Fixes

- **guardrails:** Treat same-file enums and enclosing type parameters as closed keys ([#475](https://github.com/AntelopeJS/tooling-configs/pull/475))
- **deps:** Update dependency marked to v18.2.1 ([#476](https://github.com/AntelopeJS/tooling-configs/pull/476))
- **guardrails:** Scope refusal-message-is-key to DMS modules ([#478](https://github.com/AntelopeJS/tooling-configs/pull/478))
- **guardrails:** Resolve type parameter constraints, export lists, shadowing and template keys ([#479](https://github.com/AntelopeJS/tooling-configs/pull/479))
- **guardrails:** Resolve enclosing type parameters first and fail unreadable package sources ([#480](https://github.com/AntelopeJS/tooling-configs/pull/480))
- **guardrails:** Accept camelCase segments in refusal translation keys ([#481](https://github.com/AntelopeJS/tooling-configs/pull/481))
- **guardrails:** Write the release caller that dispatches previews with preview: true ([#482](https://github.com/AntelopeJS/tooling-configs/pull/482))

### 🏡 Chore

- **deps:** Update dependency eslint-plugin-perfectionist to v5.14.0 ([#466](https://github.com/AntelopeJS/tooling-configs/pull/466))
- **deps:** Update dependency oxlint-tsgolint to v7.0.2008 ([#465](https://github.com/AntelopeJS/tooling-configs/pull/465))
- **deps:** Update dependency knip to v6.47.0 ([#469](https://github.com/AntelopeJS/tooling-configs/pull/469))
- **deps:** Pin dependencies ([#448](https://github.com/AntelopeJS/tooling-configs/pull/448))
- **deps:** Update dependency mongodb-memory-server to v11.4.0 ([#472](https://github.com/AntelopeJS/tooling-configs/pull/472))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.1...v0.10.2)

### 🩹 Fixes

- **deps:** Update dependency semver to v7.8.6 ([#457](https://github.com/AntelopeJS/tooling-configs/pull/457))
- **garden:** State the branch governance scope and fix the unmet rule wording ([#463](https://github.com/AntelopeJS/tooling-configs/pull/463))

### 📖 Documentation

- **garden:** List merge_queue and the bypass modes in branch governance ([#456](https://github.com/AntelopeJS/tooling-configs/pull/456))
- **garden:** Name the allowed bypass actors in branch governance texts ([#459](https://github.com/AntelopeJS/tooling-configs/pull/459))
- **garden:** Align bypass evidence and branch-governance README with the checks ([#460](https://github.com/AntelopeJS/tooling-configs/pull/460))

### 🏡 Chore

- **garden:** Add gitguardian to the AI apps baseline ([#455](https://github.com/AntelopeJS/tooling-configs/pull/455))
- **deps:** Update dependency @types/node to v24.19.2 ([#458](https://github.com/AntelopeJS/tooling-configs/pull/458))
- **deps:** Update dependency @typescript-eslint/parser to v8.73.0 ([#461](https://github.com/AntelopeJS/tooling-configs/pull/461))
- **deps:** Update dependency eslint to v10.15.0 ([#462](https://github.com/AntelopeJS/tooling-configs/pull/462))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.10.0...v0.10.1)

### 🩹 Fixes

- **eslint:** Turn vue/one-component-per-file off for test files ([#454](https://github.com/AntelopeJS/tooling-configs/pull/454))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.9.5...v0.10.0)

### 🚀 Enhancements

- **lint:** Require SAFETY on non-null assertions and TSDoc on a declaration, in Vue too ([#447](https://github.com/AntelopeJS/tooling-configs/pull/447))

### 🩹 Fixes

- **lint:** Accept a SAFETY comment only before the assertion's innermost statement ([#451](https://github.com/AntelopeJS/tooling-configs/pull/451))

### 📖 Documentation

- Name every file-opening doc tag and the SAFETY comment scope in the README ([#450](https://github.com/AntelopeJS/tooling-configs/pull/450))

### 🏡 Chore

- **deps:** Update dependency playwright-core to v1.65.1 ([#449](https://github.com/AntelopeJS/tooling-configs/pull/449))
- **deps:** Update dependency semver to v7.8.6 ([#452](https://github.com/AntelopeJS/tooling-configs/pull/452))
- **deps:** Update dependency vite to v8.3.8 ([#453](https://github.com/AntelopeJS/tooling-configs/pull/453))

#### ⚠️ Breaking Changes

- **lint:** Require SAFETY on non-null assertions and TSDoc on a declaration, in Vue too ([#447](https://github.com/AntelopeJS/tooling-configs/pull/447))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.9.4...v0.9.5)

### 🚀 Enhancements

- **checks:** Flag one @antelopejs package declared with different ranges in one repo ([#446](https://github.com/AntelopeJS/tooling-configs/pull/446))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.9.3...v0.9.4)

### 🩹 Fixes

- **sync:** Stop forwarding RELEASE_GITHUB_TOKEN ([#445](https://github.com/AntelopeJS/tooling-configs/pull/445))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.9.2...v0.9.3)

### 🩹 Fixes

- **anti-slop:** Skip a validator's unknown input that its body narrows ([#437](https://github.com/AntelopeJS/tooling-configs/pull/437))
- **garden:** Add pkg-pr-new to the AntelopeJS app baseline ([#438](https://github.com/AntelopeJS/tooling-configs/pull/438))
- **anti-slop:** Judge a parameter by its own variable in no-unknown-parameters ([#439](https://github.com/AntelopeJS/tooling-configs/pull/439))
- **garden:** Skip assets/* branches in the stale-branches check ([#440](https://github.com/AntelopeJS/tooling-configs/pull/440))
- **guardrails:** Forward the release app secrets in the release and next-sync callers ([#441](https://github.com/AntelopeJS/tooling-configs/pull/441))
- **garden:** Baseline the antelopejs-release app bypass and installation ([#442](https://github.com/AntelopeJS/tooling-configs/pull/442))
- **garden:** Baseline the renovate app installation ([#443](https://github.com/AntelopeJS/tooling-configs/pull/443))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.9.1...v0.9.2)

### 🩹 Fixes

- **sync:** Write label events for an integration-branch caller ([#436](https://github.com/AntelopeJS/tooling-configs/pull/436))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.9.0...v0.9.1)

### 🚀 Enhancements

- **garden:** Require the merge_queue rule in branch governance ([#434](https://github.com/AntelopeJS/tooling-configs/pull/434))
- **garden:** Report flaky merge-queue tests and stop passing NOTION_TOKEN ([#435](https://github.com/AntelopeJS/tooling-configs/pull/435))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.9...v0.9.0)

### 💅 Refactors

- Remove the antelopejs-verify harness and the shared verify skills ([#433](https://github.com/AntelopeJS/tooling-configs/pull/433))

#### ⚠️ Breaking Changes

- Remove the antelopejs-verify harness and the shared verify skills ([#433](https://github.com/AntelopeJS/tooling-configs/pull/433))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.9

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.8...v0.8.9)

### 🚀 Enhancements

- **sync:** Pass affected-tests to callers whose package test scripts make up the suite ([#431](https://github.com/AntelopeJS/tooling-configs/pull/431))
- **sync:** Publish a pull request preview from release.yml while the PR carries the preview label ([#432](https://github.com/AntelopeJS/tooling-configs/pull/432))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.7...v0.8.8)

### 🩹 Fixes

- **oxc:** Support oxlint 1.94 and oxfmt 0.79 ([#430](https://github.com/AntelopeJS/tooling-configs/pull/430))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.6...v0.8.7)

### 🚀 Enhancements

- **sync:** Pass NOTION_TOKEN to ci-node.yml and keep slow-test repositories off single-job ([#428](https://github.com/AntelopeJS/tooling-configs/pull/428))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.5...v0.8.6)

### 🚀 Enhancements

- **sync:** Run pull request CI on label changes so ci:full starts the full tier ([#427](https://github.com/AntelopeJS/tooling-configs/pull/427))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.4...v0.8.5)

### 🚀 Enhancements

- **sync:** Trunk-based CI with merge queue, retire next ([#426](https://github.com/AntelopeJS/tooling-configs/pull/426))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.3...v0.8.4)

### 🩹 Fixes

- **api-diff:** Compare declarations a second tsconfig of the package emits ([#424](https://github.com/AntelopeJS/tooling-configs/pull/424))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.2...v0.8.3)

### 🚀 Enhancements

- **garden:** Report a consumer left on an older major of the shared workflows ([#421](https://github.com/AntelopeJS/tooling-configs/pull/421))

### 🩹 Fixes

- **guardrails:** Show the pnpm pack range for workspace: specs in the docs-compat table ([#418](https://github.com/AntelopeJS/tooling-configs/pull/418))
- **docs:** Compare a workspace: spec by the range pnpm pack writes in the docs action ([#419](https://github.com/AntelopeJS/tooling-configs/pull/419))
- **docs:** Accept a row equal to the manifest's workspace: spec in the docs action ([#422](https://github.com/AntelopeJS/tooling-configs/pull/422))

### 🤖 CI

- Run ci on push to next ([#420](https://github.com/AntelopeJS/tooling-configs/pull/420))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.1...v0.8.2)

### 🚀 Enhancements

- **guardrails:** Generate workflow_dispatch in the next-sync caller ([#416](https://github.com/AntelopeJS/tooling-configs/pull/416))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.8.0...v0.8.1)

### 🚀 Enhancements

- **sync:** Let a repository opt out of the shared verify skill with antelopeJs.kind none (ANT-3314) ([#410](https://github.com/AntelopeJS/tooling-configs/pull/410))

### 🔥 Performance

- **guardrails:** Run dependency:ranges and published:types on the full and nightly tiers only (ANT-3296) ([#408](https://github.com/AntelopeJS/tooling-configs/pull/408))

### 🩹 Fixes

- **verify:** Never hand two parallel journeys the same port (ANT-3076) ([#401](https://github.com/AntelopeJS/tooling-configs/pull/401))
- **guardrails:** Leave antelope-lock module locks out of lockfile:singletons (ANT-3077) ([#402](https://github.com/AntelopeJS/tooling-configs/pull/402))
- **verify:** Address symbol-keyed members by their source name in surface paths (ANT-3075) ([#403](https://github.com/AntelopeJS/tooling-configs/pull/403))
- **guardrails:** Let api-diff skip runtime entries and keep ./* scans inside the package ([#404](https://github.com/AntelopeJS/tooling-configs/pull/404))
- **guardrails:** Grant statuses write to the renovate-sync job (ANT-3294) ([#405](https://github.com/AntelopeJS/tooling-configs/pull/405))
- **checks:** Accept an exact preview pin in dependency:ranges and lockfile:singletons (ANT-3313) ([#409](https://github.com/AntelopeJS/tooling-configs/pull/409))
- **verify:** Give each journey --jobs process its own share of ports (ANT-3076) ([#411](https://github.com/AntelopeJS/tooling-configs/pull/411))
- **checks:** Count only runtime copies in lockfile:singletons (ANT-3379) ([#414](https://github.com/AntelopeJS/tooling-configs/pull/414))
- **suppressions:** Drop a budget key that suppresses nothing on --update and accept its removal (ANT-3377) ([#415](https://github.com/AntelopeJS/tooling-configs/pull/415))

### 💅 Refactors

- **docs:** Drop the detector of @antelopejs versions in prose (ANT-3297) ([#406](https://github.com/AntelopeJS/tooling-configs/pull/406))
- **guardrails:** Keep the suppression cap and drop the added-suppression policy (ANT-3295) ([#407](https://github.com/AntelopeJS/tooling-configs/pull/407))

### 📖 Documentation

- **sync:** List statuses write among the renovate-sync grants (ANT-3373) ([#413](https://github.com/AntelopeJS/tooling-configs/pull/413))

### 🏡 Chore

- Remove Amp and Orb leftovers ([#400](https://github.com/AntelopeJS/tooling-configs/pull/400))

### ✅ Tests

- **guardrails:** Fail when the managed AGENTS.md block names a removed command ([#398](https://github.com/AntelopeJS/tooling-configs/pull/398))

### ❤️ Contributors

- Antony Rizzitelli

## v0.8.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.7.4...v0.8.0)

### 🚀 Enhancements

- **sync:** Declare only the three-tier CI triggers and drop the Windows flag ([#395](https://github.com/AntelopeJS/tooling-configs/pull/395))
- **sync:** Write the next-sync and release-train callers and call the shared workflows at @v2 ([#397](https://github.com/AntelopeJS/tooling-configs/pull/397))

### 💅 Refactors

- **guardrails:** Slim the managed AGENTS.md block to 2 KB and keep only format and lint in the commit hook ([#394](https://github.com/AntelopeJS/tooling-configs/pull/394))
- Remove the checks and tools the tooling review dropped ([#396](https://github.com/AntelopeJS/tooling-configs/pull/396))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.7.3...v0.7.4)

### 🚀 Enhancements

- **guardrails:** Build and typecheck with TypeScript 7 through antelopejs-tsc while projects stay on TypeScript 6 ([#392](https://github.com/AntelopeJS/tooling-configs/pull/392))

### 🩹 Fixes

- **deps:** Keep the project's own tsc under npm by installing no aliased TypeScript ([#393](https://github.com/AntelopeJS/tooling-configs/pull/393))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.7.2...v0.7.3)

### 🚀 Enhancements

- **published-types:** Declare known errors in a dependency's declarations ([#390](https://github.com/AntelopeJS/tooling-configs/pull/390))

### 🩹 Fixes

- **lint:** Parse a file once for every tsconfig program that reads it, whatever directory declares its paths ([#391](https://github.com/AntelopeJS/tooling-configs/pull/391))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.7.1...v0.7.2)

### 🚀 Enhancements

- **guardrails:** Fail dependency:ranges on an interface range that excludes its newest release ([#374](https://github.com/AntelopeJS/tooling-configs/pull/374))
- **guardrails:** Fail dependency:ranges on an interface range that excludes the version the newest DMS release implements ([#381](https://github.com/AntelopeJS/tooling-configs/pull/381))

### 🩹 Fixes

- **verify:** Pack interfaces without lifecycle scripts so a POSIX prepare passes on Windows ([#368](https://github.com/AntelopeJS/tooling-configs/pull/368))
- **lint:** Report an any default into an unknown declaration slot in no-unsafe-any-in-vue ([#369](https://github.com/AntelopeJS/tooling-configs/pull/369))
- **lint:** Leave an aliased any array assigned or passed alone in no-unsafe-any-in-vue ([#370](https://github.com/AntelopeJS/tooling-configs/pull/370))
- **lint:** Report an any returned from an unannotated callback in no-unsafe-any-in-vue ([#371](https://github.com/AntelopeJS/tooling-configs/pull/371))
- **verify:** Follow the <name>@<version> cache entries ajs writes since core 1.23.1 ([#377](https://github.com/AntelopeJS/tooling-configs/pull/377))
- **sync:** Exclude AntelopeJS interfaces from pnpm's release age so a fresh install locks one copy ([#376](https://github.com/AntelopeJS/tooling-configs/pull/376))
- **sync:** Write the release-age exclusion in nested install folders and template repositories ([#378](https://github.com/AntelopeJS/tooling-configs/pull/378))
- **sync:** Write the release-age exclusion in pnpm-installed folders of an npm repository ([#383](https://github.com/AntelopeJS/tooling-configs/pull/383))
- **sync:** Count an unpinned root that holds another package manager's lockfile as not pnpm's ([#384](https://github.com/AntelopeJS/tooling-configs/pull/384))
- **lint:** Match tsgolint on destructuring defaults, generics and returns in no-unsafe-any-in-vue ([#379](https://github.com/AntelopeJS/tooling-configs/pull/379))
- **api-diff:** Compare a bundler's dist declarations through their source modules ([#387](https://github.com/AntelopeJS/tooling-configs/pull/387))
- **lint:** Check class fields, JSX attributes and tuple spreads in no-unsafe-any-in-vue ([#386](https://github.com/AntelopeJS/tooling-configs/pull/386))
- **lint:** Check tagged template substitutions as arguments in no-unsafe-any-in-vue ([#388](https://github.com/AntelopeJS/tooling-configs/pull/388))
- **api-diff:** Match a bundler's dist declaration through its source module when rootDir is set without outDir ([#389](https://github.com/AntelopeJS/tooling-configs/pull/389))
- **lint:** Skip String() on an unknown narrowed to {} in no-base-to-string ([#373](https://github.com/AntelopeJS/tooling-configs/pull/373))

### 📖 Documentation

- **guardrails:** List dms-assistant in the DMS modules table ([#330](https://github.com/AntelopeJS/tooling-configs/pull/330))
- **oxlint:** Say a bare run lints node_modules without the shared ignores or a .gitignore ([#375](https://github.com/AntelopeJS/tooling-configs/pull/375))
- **lint:** List the union-order ties no-unsafe-any-in-vue cannot break as tsgo does ([#385](https://github.com/AntelopeJS/tooling-configs/pull/385))

### ✅ Tests

- **lease:** Tell a stopped process from one that reused its pid ([#372](https://github.com/AntelopeJS/tooling-configs/pull/372))
- **verify:** Cover each cache keeper refusal from a layout core 1.23.1 can reach ([#380](https://github.com/AntelopeJS/tooling-configs/pull/380))
- **lease:** Tell a stopped mongod from a process that reused its pid ([#382](https://github.com/AntelopeJS/tooling-configs/pull/382))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.7.0...v0.7.1)

### 🚀 Enhancements

- **lint:** Report any assigned, passed or returned in a Vue script under oxlint ([#361](https://github.com/AntelopeJS/tooling-configs/pull/361))

### 🩹 Fixes

- **lint:** Report an unrun query a mapped, intersected or indexed project type holds ([#357](https://github.com/AntelopeJS/tooling-configs/pull/357))
- **guardrails:** Name the file and oxlint's message when a measured file does not parse ([#358](https://github.com/AntelopeJS/tooling-configs/pull/358))
- **lint:** Report an unrun query resolved by an overloaded, this-typed, cast or method executor ([#356](https://github.com/AntelopeJS/tooling-configs/pull/356))
- **guardrails:** Check every @antelopejs package a README example names against the range rule ([#359](https://github.com/AntelopeJS/tooling-configs/pull/359))
- **lint:** Follow a literal-keyed element access to a new Promise executor in no-unrun-query ([#360](https://github.com/AntelopeJS/tooling-configs/pull/360))
- **lint:** Report an unsafe Object.assign in a Vue script under oxlint ([#363](https://github.com/AntelopeJS/tooling-configs/pull/363))
- **lint:** Report any in Vue object properties, defaults, spreads, destructuring and typed arrays ([#364](https://github.com/AntelopeJS/tooling-configs/pull/364))
- **guardrails:** Pack published:types tarballs without lifecycle scripts so a POSIX prepare passes on Windows ([#365](https://github.com/AntelopeJS/tooling-configs/pull/365))
- **lint:** Locate a Vue script by its own block in no-unsafe-any-in-vue ([#366](https://github.com/AntelopeJS/tooling-configs/pull/366))
- **lint:** Match tsgolint on destructuring assignments, any slots and labelled tuples in no-unsafe-any-in-vue ([#367](https://github.com/AntelopeJS/tooling-configs/pull/367))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.6.0...v0.7.0)

### 🚀 Enhancements

- **guardrails:** ⚠️  Typecheck each package's published declarations as a consumer installs them ([#355](https://github.com/AntelopeJS/tooling-configs/pull/355))

### 🩹 Fixes

- **anti-slop:** Skip a declared this parameter when no-known-value-widening matches a guard's predicate subject ([#348](https://github.com/AntelopeJS/tooling-configs/pull/348))
- **guardrails:** Print a JS plugin's error and stack when its rule throws ([#349](https://github.com/AntelopeJS/tooling-configs/pull/349))
- **garden:** Skip org-checks-ruleset with the scope the token lacks instead of failing on a bare 404 ([#350](https://github.com/AntelopeJS/tooling-configs/pull/350))
- **lint:** Report an unrun query wrapped before an awaiting caller receives it ([#351](https://github.com/AntelopeJS/tooling-configs/pull/351))
- **guardrails:** Fail the suppressions check when a touched file does not parse ([#353](https://github.com/AntelopeJS/tooling-configs/pull/353))
- **guardrails:** Report an insert a called function makes once an awaited read found nothing ([#352](https://github.com/AntelopeJS/tooling-configs/pull/352))
- **lint:** Report an unrun query an interface holds or a named promise executor resolves ([#354](https://github.com/AntelopeJS/tooling-configs/pull/354))

### 🤖 CI

- Download a mongod on Linux so the lease mongod tests run there ([#347](https://github.com/AntelopeJS/tooling-configs/pull/347))

#### ⚠️ Breaking Changes

- **guardrails:** ⚠️  Typecheck each package's published declarations as a consumer installs them ([#355](https://github.com/AntelopeJS/tooling-configs/pull/355))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.8...v0.6.0)

### 🚀 Enhancements

- **guardrails:** Analyse repositories with the pack's own TypeScript 6 so they can move to TypeScript 7 ([#321](https://github.com/AntelopeJS/tooling-configs/pull/321))
- **eslint:** Allow an empty catch block in the Nuxt preset ([#326](https://github.com/AntelopeJS/tooling-configs/pull/326))
- **lint:** Pin no-base-to-string checkUnknown off and skip no-thenable in tests ([#327](https://github.com/AntelopeJS/tooling-configs/pull/327))
- **anti-slop:** Exempt guard-only and forward-only unknown parameters ([#328](https://github.com/AntelopeJS/tooling-configs/pull/328))
- **guardrails:** ⚠️  Fail checks on an AntelopeJS range open past the next minor ([#336](https://github.com/AntelopeJS/tooling-configs/pull/336))
- **eslint:** Type-check .vue components with every type-aware rule and report imports a tsconfig cannot resolve ([#341](https://github.com/AntelopeJS/tooling-configs/pull/341))
- **sync:** Write an LF .gitattributes and report stack repos without one ([#334](https://github.com/AntelopeJS/tooling-configs/pull/334))
- **guardrails:** Fail checks when a README config example's version range does not admit package.json's version ([#343](https://github.com/AntelopeJS/tooling-configs/pull/343))
- **anti-slop:** Exempt guarded reads beside forwards and forwards to a built callee ([#340](https://github.com/AntelopeJS/tooling-configs/pull/340))
- **lint:** Report an unrun interface-database query an awaited function returns ([#333](https://github.com/AntelopeJS/tooling-configs/pull/333))

### 🩹 Fixes

- **eslint:** Align vue/html-self-closing with the formatter and leave hex case to it ([#329](https://github.com/AntelopeJS/tooling-configs/pull/329))
- **guardrails:** Report backend boundary paths with / separators on every OS ([#331](https://github.com/AntelopeJS/tooling-configs/pull/331))
- **lease:** Stop a lease's processes and run its own mongod on Windows ([#332](https://github.com/AntelopeJS/tooling-configs/pull/332))
- **guardrails:** Show a linked workspace package's version in the docs-compat table ([#335](https://github.com/AntelopeJS/tooling-configs/pull/335))
- **guardrails:** Type-check verify layers only with the repository's own TypeScript ([#339](https://github.com/AntelopeJS/tooling-configs/pull/339))
- **body-check:** Print an empty findings block and the lint error when oxlint prints no report ([#342](https://github.com/AntelopeJS/tooling-configs/pull/342))
- **eslint:** Report unreachable code and Vue script rules in Nuxt layer script files ([#337](https://github.com/AntelopeJS/tooling-configs/pull/337))
- **garden:** Read organization rulesets through the repository endpoint so branch-governance runs without admin:org ([#344](https://github.com/AntelopeJS/tooling-configs/pull/344))
- **garden:** Count a ci-node caller without a windows input by the default at its ref, and add mysql to the stack ([#345](https://github.com/AntelopeJS/tooling-configs/pull/345))
- **api-diff:** Print each changed declaration once, under the entries it affects ([#346](https://github.com/AntelopeJS/tooling-configs/pull/346))
- **anti-slop:** Skip a declared this parameter when matching call arguments in no-unknown-parameters ([#338](https://github.com/AntelopeJS/tooling-configs/pull/338))

#### ⚠️ Breaking Changes

- **guardrails:** ⚠️  Fail checks on an AntelopeJS range open past the next minor ([#336](https://github.com/AntelopeJS/tooling-configs/pull/336))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.7...v0.5.8)

### 🤖 CI

- Run the pack's checks on Windows and report stack repos without Windows CI ([#317](https://github.com/AntelopeJS/tooling-configs/pull/317))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.6...v0.5.7)

### 🚀 Enhancements

- **docs:** List mysql among the Database providers ([#324](https://github.com/AntelopeJS/tooling-configs/pull/324))
- **verify:** Pass a service's args to its container after the image ([#325](https://github.com/AntelopeJS/tooling-configs/pull/325))

### 🩹 Fixes

- **api-diff:** Skip packages outside the repository's workspace ([#322](https://github.com/AntelopeJS/tooling-configs/pull/322))
- **sync:** Keep nested pnpm installs in their own project ([#323](https://github.com/AntelopeJS/tooling-configs/pull/323))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.5...v0.5.6)

### 🩹 Fixes

- **sync:** Move a module's range for the interface released beside it ([#314](https://github.com/AntelopeJS/tooling-configs/pull/314))

### 📖 Documentation

- **readme:** Adopt the AntelopeJS framework README style ([#316](https://github.com/AntelopeJS/tooling-configs/pull/316))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.4...v0.5.5)

### 🚀 Enhancements

- **docs:** Generate the framework module table and the framework strip banner ([#315](https://github.com/AntelopeJS/tooling-configs/pull/315))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.3...v0.5.4)

### 🩹 Fixes

- **sync:** Align catalog: and plain pack specs across workspace members in --init ([#311](https://github.com/AntelopeJS/tooling-configs/pull/311))
- **sync:** Let pnpm 11 install the capture peer mongodb-memory-server without ERR_PNPM_IGNORED_BUILDS ([#310](https://github.com/AntelopeJS/tooling-configs/pull/310))
- **sync:** Move npm, yarn and bun repositories to pnpm in --init ([#313](https://github.com/AntelopeJS/tooling-configs/pull/313))
- **sync:** Bake the pack's packageManager into dist so a pnpm-packed tarball syncs ([#312](https://github.com/AntelopeJS/tooling-configs/pull/312))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.2...v0.5.3)

### 🚀 Enhancements

- **garden:** Check default branch protection on every repository ([#302](https://github.com/AntelopeJS/tooling-configs/pull/302))
- **garden:** Audit repository administrators per person ([#309](https://github.com/AntelopeJS/tooling-configs/pull/309))

### 🩹 Fixes

- **sync:** Drop the redundant checks job in the run that adds renovate-sync ([#301](https://github.com/AntelopeJS/tooling-configs/pull/301))
- **sync:** Report checks steps antelopejs-checks does not run ([#304](https://github.com/AntelopeJS/tooling-configs/pull/304))
- **sync:** Name docs-typescript-project when --init enables the docs check over TypeScript fences ([#303](https://github.com/AntelopeJS/tooling-configs/pull/303))
- **sync:** Make --init onboard a bare JavaScript repository to a green ci / checks ([#306](https://github.com/AntelopeJS/tooling-configs/pull/306))
- **sync:** Let pnpm 11 install lefthook without ERR_PNPM_IGNORED_BUILDS ([#307](https://github.com/AntelopeJS/tooling-configs/pull/307))
- **sync:** Align workspace members and move their oxlint options to flags in --init ([#305](https://github.com/AntelopeJS/tooling-configs/pull/305))

### 💅 Refactors

- **garden:** ⚠️  Drop the NEXT_AUTOMERGE pause machinery ([#308](https://github.com/AntelopeJS/tooling-configs/pull/308))

#### ⚠️ Breaking Changes

- **garden:** ⚠️  Drop the NEXT_AUTOMERGE pause machinery ([#308](https://github.com/AntelopeJS/tooling-configs/pull/308))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.1...v0.5.2)

### 🚀 Enhancements

- **sync:** Onboard a repository in one command with --init ([#299](https://github.com/AntelopeJS/tooling-configs/pull/299))

### 🔥 Performance

- **ci:** Refresh test shard weights from the last 10 main runs ([#294](https://github.com/AntelopeJS/tooling-configs/pull/294))

### 🩹 Fixes

- **sync:** Show workspace as the tested version of a linked sibling ([#295](https://github.com/AntelopeJS/tooling-configs/pull/295))
- **checks:** Run typecheck before the other steps when it writes files they read ([#296](https://github.com/AntelopeJS/tooling-configs/pull/296))
- **ci:** Weigh typecheck-writes.test.ts from the last 10 main runs ([#300](https://github.com/AntelopeJS/tooling-configs/pull/300))

### 📖 Documentation

- **readme:** Describe the no-unknown-parameters and no-runtime-typeof behaviour since #281 ([#293](https://github.com/AntelopeJS/tooling-configs/pull/293), [#281](https://github.com/AntelopeJS/tooling-configs/issues/281))

### 🤖 CI

- Fail when a test file has no shard weight ([#298](https://github.com/AntelopeJS/tooling-configs/pull/298))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.5.0...v0.5.1)

### 🚀 Enhancements

- **checks:** Fail when the repository's git config sets a commit identity ([#280](https://github.com/AntelopeJS/tooling-configs/pull/280))
- **sync:** Write the AntelopeJS DMS module table ([#279](https://github.com/AntelopeJS/tooling-configs/pull/279))
- **anti-slop:** Trust only schema-library decoders and report typeof in messages ([#281](https://github.com/AntelopeJS/tooling-configs/pull/281))
- **sync:** Fail --check on the release-typecheck and skipLibCheck rules ([#282](https://github.com/AntelopeJS/tooling-configs/pull/282))
- **verify:** Store the judgement and render the verdict in one command ([#286](https://github.com/AntelopeJS/tooling-configs/pull/286))
- **rules:** Report a read followed by an unguarded insert on the same table ([#287](https://github.com/AntelopeJS/tooling-configs/pull/287))

### 🔥 Performance

- **sync:** Parse each pnpm lockfile once per run ([#288](https://github.com/AntelopeJS/tooling-configs/pull/288))
- **lint:** Share parsed source files across the object-assign rule's programs ([#289](https://github.com/AntelopeJS/tooling-configs/pull/289))

### 🩹 Fixes

- **garden:** Exempt the repository publishing tooling-configs from the dependency check ([#283](https://github.com/AntelopeJS/tooling-configs/pull/283))
- **garden:** Exempt tooling-configs from the ci-caller conformance check ([#285](https://github.com/AntelopeJS/tooling-configs/pull/285))
- **guardrails:** Accept Object.prototype name guards in no-inherited-key-lookup ([#291](https://github.com/AntelopeJS/tooling-configs/pull/291))
- **lease:** Stop the Mongo test depending on a released port ([#292](https://github.com/AntelopeJS/tooling-configs/pull/292))
- **verify:** Read declarations instead of instantiating types so the declared-surface walk terminates ([#290](https://github.com/AntelopeJS/tooling-configs/pull/290))

### 📖 Documentation

- **readme:** Document the scheduled antelope-lock/ modules update in the guardrail pack ([#284](https://github.com/AntelopeJS/tooling-configs/pull/284))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.5.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.4.1...v0.5.0)

### 🚀 Enhancements

- **rules:** Report Object.assign writing an unknown or any value over a typed field ([#262](https://github.com/AntelopeJS/tooling-configs/pull/262))

### 🔥 Performance

- **verify:** Let the built-in template journeys share the scaffolded project ([#219](https://github.com/AntelopeJS/tooling-configs/pull/219))
- **verify:** Hard-link shared files when copying a prepared folder ([#221](https://github.com/AntelopeJS/tooling-configs/pull/221))

### 🩹 Fixes

- **docs:** Retry the Vale download and fail the step when it cannot ([#240](https://github.com/AntelopeJS/tooling-configs/pull/240))
- **lint:** Exempt only root sync-written configs from require-tsconfig-include ([#246](https://github.com/AntelopeJS/tooling-configs/pull/246))
- **sync:** Write the suppression budget under the template profile ([#242](https://github.com/AntelopeJS/tooling-configs/pull/242))
- **body-check:** Read suppression rows only from the suppression table ([#268](https://github.com/AntelopeJS/tooling-configs/pull/268))
- **verify:** Record SIGINT as sent only when stop delivers it ([#261](https://github.com/AntelopeJS/tooling-configs/pull/261))
- **api-diff:** Resolve type roots from each package's tsconfig directory ([#254](https://github.com/AntelopeJS/tooling-configs/pull/254))
- **api-diff:** Order same-named declaration blocks by their text ([#267](https://github.com/AntelopeJS/tooling-configs/pull/267))
- **lint:** Report self-imports in tests run by ajs module test even when self-linked ([#229](https://github.com/AntelopeJS/tooling-configs/pull/229))
- **guardrails:** Keep tracked node_modules symlinks in proof worktrees ([#239](https://github.com/AntelopeJS/tooling-configs/pull/239))
- **sync:** Fall back to a home bin directory when corepack cannot enable globally ([#220](https://github.com/AntelopeJS/tooling-configs/pull/220))
- **verify:** Point seeded .bin shims at their own project cache ([#224](https://github.com/AntelopeJS/tooling-configs/pull/224))
- **guardrails:** Locate require-assertion's assertions by ancestry so the rule works under ESLint ([#238](https://github.com/AntelopeJS/tooling-configs/pull/238))
- **anti-slop:** Report instanceof Function and Object in no-runtime-typeof ([#255](https://github.com/AntelopeJS/tooling-configs/pull/255))
- **api-diff:** Build with the package manager the workspace root declares ([#256](https://github.com/AntelopeJS/tooling-configs/pull/256))
- **sync:** Link .claude/skills to the own skill under --verify custom ([#259](https://github.com/AntelopeJS/tooling-configs/pull/259))
- **api-diff:** Stop the wildcard walk at a link back into a directory it is inside ([#252](https://github.com/AntelopeJS/tooling-configs/pull/252))
- **anti-slop:** Let no-chained-type-assertions pass a phantom retype of this ([#258](https://github.com/AntelopeJS/tooling-configs/pull/258))
- **checks:** Run an optional checks:prepare script before the parallel steps ([#274](https://github.com/AntelopeJS/tooling-configs/pull/274))
- **verify:** Keep no module cache when one non-ajs command installs several modules ([#223](https://github.com/AntelopeJS/tooling-configs/pull/223))
- **sync:** Keep comments under an empty key in place when rewriting ci.yml ([#233](https://github.com/AntelopeJS/tooling-configs/pull/233))
- **comment-proof:** Emit with the pack's TypeScript when the package's has no compiler API ([#228](https://github.com/AntelopeJS/tooling-configs/pull/228))
- **verify:** Load companion modules in the module kind's fixture project ([#251](https://github.com/AntelopeJS/tooling-configs/pull/251))
- **verify:** Let context.dev drive a template that is not an ajs project ([#241](https://github.com/AntelopeJS/tooling-configs/pull/241))
- **verify:** Clean refuses shared run folders and other checkouts' runs ([#218](https://github.com/AntelopeJS/tooling-configs/pull/218))
- **ratchet:** Link gitignored entries into the staged baseline tree ([#270](https://github.com/AntelopeJS/tooling-configs/pull/270))
- **api-diff:** Describe wildcard runtime entries that print or exit on import ([#237](https://github.com/AntelopeJS/tooling-configs/pull/237))
- **docs:** Check the module's own version in config examples ([#253](https://github.com/AntelopeJS/tooling-configs/pull/253))
- **verify:** Send request headers through JourneyContext.http ([#248](https://github.com/AntelopeJS/tooling-configs/pull/248))
- **anti-slop:** Report JSDoc casts in JavaScript files without a SAFETY comment ([#249](https://github.com/AntelopeJS/tooling-configs/pull/249))
- **capture:** Play each screenshot scene in a fresh context seeded with the setup session ([#271](https://github.com/AntelopeJS/tooling-configs/pull/271))
- **checks:** Fail a lockfile that resolves an interface package at two versions ([#257](https://github.com/AntelopeJS/tooling-configs/pull/257))
- **checks:** Split readiness out of verify context and guard the bench site address ([#277](https://github.com/AntelopeJS/tooling-configs/pull/277))
- **capture:** Refuse an unbuilt module and keep the demo logs on failure ([#269](https://github.com/AntelopeJS/tooling-configs/pull/269))
- **verify:** Drive an interface of the module's own package without a self link ([#247](https://github.com/AntelopeJS/tooling-configs/pull/247))
- **verify:** Keep the registry modules of a cache that also holds a git module ([#225](https://github.com/AntelopeJS/tooling-configs/pull/225))
- **guardrails:** Let comment-proof skip a workspace base tsconfig and resolve tsconfig types per package ([#234](https://github.com/AntelopeJS/tooling-configs/pull/234))
- **verify:** Create module templates with ajs module init ([#250](https://github.com/AntelopeJS/tooling-configs/pull/250))
- **api-diff:** Follow `@/` path aliases in declarations and at runtime ([#235](https://github.com/AntelopeJS/tooling-configs/pull/235))
- **comment-proof:** Skip a package whose tsconfig extends an uncommitted file ([#230](https://github.com/AntelopeJS/tooling-configs/pull/230))
- **api-diff:** Fail declaration errors only in modules a published entry reaches ([#245](https://github.com/AntelopeJS/tooling-configs/pull/245))
- **docs:** Flag framework and tool versions in standard-mode prose ([#273](https://github.com/AntelopeJS/tooling-configs/pull/273))
- **verify:** Report a registry outage as NOT VERIFIED only after a live probe ([#222](https://github.com/AntelopeJS/tooling-configs/pull/222))
- **eslint:** Run the type-aware rules on Vue script blocks ([#226](https://github.com/AntelopeJS/tooling-configs/pull/226))
- **sync:** Write the scripts checks runs under the template profile ([#227](https://github.com/AntelopeJS/tooling-configs/pull/227))
- **guardrails:** Report computed destructures, unknown aliases and unguarded reads in no-inherited-key-lookup ([#264](https://github.com/AntelopeJS/tooling-configs/pull/264))
- **guardrails:** Measure staged files the working tree deleted or changed after staging ([#265](https://github.com/AntelopeJS/tooling-configs/pull/265))
- **formal:** Deterministic BROKEN traces and violating-state counts for findings ([#266](https://github.com/AntelopeJS/tooling-configs/pull/266))
- **api-diff:** Build each revision against its own workspace packages ([#272](https://github.com/AntelopeJS/tooling-configs/pull/272))
- **verify:** Narrow the probe test's server address with a type guard ([#278](https://github.com/AntelopeJS/tooling-configs/pull/278))
- **sync:** Add the capture tool's optional peers to repos with docs/captures.ts ([#263](https://github.com/AntelopeJS/tooling-configs/pull/263))
- **verify:** Seed prepared copies from the run's module cache ([#217](https://github.com/AntelopeJS/tooling-configs/pull/217))
- **lint:** Report a tsconfig that lists no types under type-aware lint ([#232](https://github.com/AntelopeJS/tooling-configs/pull/232))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.4.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.4.0...v0.4.1)

### 🩹 Fixes

- **checks:** Find tsc on TypeScript 7 through its package.json ([#276](https://github.com/AntelopeJS/tooling-configs/pull/276))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.4.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.8...v0.4.0)

### 💅 Refactors

- **verify:** ⚠️  Remove publish, its evidence branch, comment and status ([#275](https://github.com/AntelopeJS/tooling-configs/pull/275))

#### ⚠️ Breaking Changes

- **verify:** ⚠️  Remove publish, its evidence branch, comment and status ([#275](https://github.com/AntelopeJS/tooling-configs/pull/275))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.7...v0.3.8)

### 🩹 Fixes

- **verify:** Record processes per command and bound interrupts under --jobs ([#216](https://github.com/AntelopeJS/tooling-configs/pull/216))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.6...v0.3.7)

### 🔥 Performance

- **verify:** Run features concurrently with journey --jobs ([#215](https://github.com/AntelopeJS/tooling-configs/pull/215))

### 🩹 Fixes

- **verify:** Fail a formal check whose own edit breaks a rule the base did not ([#206](https://github.com/AntelopeJS/tooling-configs/pull/206))
- **verify:** Match dotfiles in verify globs ([#213](https://github.com/AntelopeJS/tooling-configs/pull/213))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.5...v0.3.6)

### 🚀 Enhancements

- **verify:** Accept a covered formal check that breaks the same recorded findings as base ([#203](https://github.com/AntelopeJS/tooling-configs/pull/203))
- **checks:** Type-check verify layers and their lockfiles ([#205](https://github.com/AntelopeJS/tooling-configs/pull/205))
- **sync:** Report when build or release can skip what typecheck checks ([#211](https://github.com/AntelopeJS/tooling-configs/pull/211))
- **sync:** Turn the CI test job off when the test script is a placeholder ([#214](https://github.com/AntelopeJS/tooling-configs/pull/214))

### 🔥 Performance

- **verify:** Call the verify CLI through node_modules/.bin in the synced skills ([#207](https://github.com/AntelopeJS/tooling-configs/pull/207))
- **verify:** Run every planned feature in one journey call ([#209](https://github.com/AntelopeJS/tooling-configs/pull/209))
- **verify:** Reuse the cached tarball of a published interface version ([#210](https://github.com/AntelopeJS/tooling-configs/pull/210))
- **verify:** Probe app readiness every 25 ms while it starts ([#212](https://github.com/AntelopeJS/tooling-configs/pull/212))

### 🩹 Fixes

- **verify:** Count a single-interface module's src/interface as shared ([#208](https://github.com/AntelopeJS/tooling-configs/pull/208))

### 📖 Documentation

- **readme:** Recommend oxfmt 0.77, the version the preset moved to ([#202](https://github.com/AntelopeJS/tooling-configs/pull/202))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.4...v0.3.5)

### 🚀 Enhancements

- **verify:** Time each phase of a run and show it in the verdict ([#186](https://github.com/AntelopeJS/tooling-configs/pull/186))

### 🔥 Performance

- **verify:** Prepare a project once per run and copy it per journey ([#197](https://github.com/AntelopeJS/tooling-configs/pull/197))
- **verify:** Install a project's registry modules once per run ([#200](https://github.com/AntelopeJS/tooling-configs/pull/200))

### 🩹 Fixes

- **verify:** Run journeys, setup and formal checks in the operator's environment, not the lease's ([#198](https://github.com/AntelopeJS/tooling-configs/pull/198))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.3...v0.3.4)

### 🚀 Enhancements

- **sync:** Drop the caller checks job that only re-aggregates ci ([#189](https://github.com/AntelopeJS/tooling-configs/pull/189))
- **verify:** Run every feature when a shared file changes or before a release ([#188](https://github.com/AntelopeJS/tooling-configs/pull/188))
- **lease:** Stop only this worktree's own work with down --stop ([#196](https://github.com/AntelopeJS/tooling-configs/pull/196))

### 🔥 Performance

- **checks:** Run the check steps concurrently ([#190](https://github.com/AntelopeJS/tooling-configs/pull/190))
- **verify:** Build an interface once when its prepack is the build ([#192](https://github.com/AntelopeJS/tooling-configs/pull/192))
- **verify:** Reuse a passed journey of another feature within one run ([#194](https://github.com/AntelopeJS/tooling-configs/pull/194))
- **fmt:** Move to oxfmt 0.77, which formats Markdown without a Node worker pool ([#195](https://github.com/AntelopeJS/tooling-configs/pull/195))
- **formal:** Cache checkSpec results by everything TLC reads ([#199](https://github.com/AntelopeJS/tooling-configs/pull/199))

### 🩹 Fixes

- **garden:** Start the ci-duration baseline after the last change to the CI caller or its reusable workflows ([#187](https://github.com/AntelopeJS/tooling-configs/pull/187))
- **sync:** Install lefthook hooks from prepare only at the git top level ([#191](https://github.com/AntelopeJS/tooling-configs/pull/191))
- **verify:** Stop forcing prefer-offline on the shared npm cache ([#193](https://github.com/AntelopeJS/tooling-configs/pull/193))
- **verify:** Raise the open-file limit of service containers ([#201](https://github.com/AntelopeJS/tooling-configs/pull/201))

### 🤖 CI

- Balance test shards by measured file duration ([#185](https://github.com/AntelopeJS/tooling-configs/pull/185))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.2...v0.3.3)

### 🚀 Enhancements

- **sync:** Write and check renovate.json extending the AntelopeJS preset ([#184](https://github.com/AntelopeJS/tooling-configs/pull/184))

### 🤖 CI

- Report the gate as ci / checks ([#183](https://github.com/AntelopeJS/tooling-configs/pull/183))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.1...v0.3.2)

### 🚀 Enhancements

- **checks:** Start the .github/compose.yml services for local runs ([#179](https://github.com/AntelopeJS/tooling-configs/pull/179))
- **triage:** Rank untriaged community issues with antelopejs-triage ([#182](https://github.com/AntelopeJS/tooling-configs/pull/182))

### 🩹 Fixes

- **verify:** State that scaffolds ship without the agent layer in verify-template ([#181](https://github.com/AntelopeJS/tooling-configs/pull/181))
- **verify:** Delete each journey's install when it ends and prune stale runs ([#180](https://github.com/AntelopeJS/tooling-configs/pull/180))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.3.0...v0.3.1)

### 🏡 Chore

- **sync:** Stop writing the weekly mutation caller ([#178](https://github.com/AntelopeJS/tooling-configs/pull/178))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.3.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.19...v0.3.0)

### 🚀 Enhancements

- **verify:** ⚠️  Remove the seeded, seeded-doors and containments commands ([#176](https://github.com/AntelopeJS/tooling-configs/pull/176))

### 🩹 Fixes

- **garden:** Stop requiring a verify-gate check ([#175](https://github.com/AntelopeJS/tooling-configs/pull/175))

### 🤖 CI

- **release:** Accept an exact release version ([#177](https://github.com/AntelopeJS/tooling-configs/pull/177))

#### ⚠️ Breaking Changes

- **verify:** ⚠️  Remove the seeded, seeded-doors and containments commands ([#176](https://github.com/AntelopeJS/tooling-configs/pull/176))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.19

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.18...v0.2.19)

### 🚀 Enhancements

- **garden:** Prune stale branches and enforce delete_branch_on_merge ([#169](https://github.com/AntelopeJS/tooling-configs/pull/169))
- **lease:** Lease ports, Mongo and run dirs per git worktree ([#173](https://github.com/AntelopeJS/tooling-configs/pull/173))
- **sync:** Pass test-job: true from the generated CI caller ([#174](https://github.com/AntelopeJS/tooling-configs/pull/174))

### 🔥 Performance

- **checks:** Run tests beside the other checks, in balanced shards ([#172](https://github.com/AntelopeJS/tooling-configs/pull/172))

### 🩹 Fixes

- **sync:** Check the template agent layer only in the template source ([#170](https://github.com/AntelopeJS/tooling-configs/pull/170))

### 📖 Documentation

- **verify:** Record the browser driver choice ([#171](https://github.com/AntelopeJS/tooling-configs/pull/171))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.18

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.17...v0.2.18)

### 🩹 Fixes

- **suppressions:** Count directives and size in repo-authored agent files ([#84](https://github.com/AntelopeJS/tooling-configs/pull/84))

### 📖 Documentation

- **guardrails:** List per-step checks to run while iterating ([#86](https://github.com/AntelopeJS/tooling-configs/pull/86))
- **readme:** Use one Discord invite ([#123](https://github.com/AntelopeJS/tooling-configs/pull/123))
- **github:** Send questions and ideas to Discord ([#145](https://github.com/AntelopeJS/tooling-configs/pull/145))

### 🏡 Chore

- Land the cleanup campaign on main ([#167](https://github.com/AntelopeJS/tooling-configs/pull/167))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.17

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.16...v0.2.17)

### 🚀 Enhancements

- **lint:** Reject any and once-used type parameters standing in for unknown ([#69](https://github.com/AntelopeJS/tooling-configs/pull/69))
- **sync:** Restore the DMS backend boundary plugin from the pack ([#72](https://github.com/AntelopeJS/tooling-configs/pull/72))
- **docs:** Typecheck every TypeScript fence against the repo's own source ([#67](https://github.com/AntelopeJS/tooling-configs/pull/67))
- **docs:** Fail @antelopejs version prose outside the generated compatibility block ([#71](https://github.com/AntelopeJS/tooling-configs/pull/71))
- **sync:** Generate the docs-compat block and the caller's docs-files ([#68](https://github.com/AntelopeJS/tooling-configs/pull/68))
- **anti-slop:** Exempt boundary parameters, rejection reasons and type-guard records ([#81](https://github.com/AntelopeJS/tooling-configs/pull/81))
- **guardrails:** Ratchet --update adopts only the rules a pack release newly enabled ([#78](https://github.com/AntelopeJS/tooling-configs/pull/78))
- **api-diff:** Compare the names and signatures DMS frontend modules auto-import ([#73](https://github.com/AntelopeJS/tooling-configs/pull/73))
- **lint:** Flag inherited-key lookups and presence-only type guards ([#70](https://github.com/AntelopeJS/tooling-configs/pull/70))
- **guardrails:** Check PR-body proof tables and findings lists against HEAD ([#82](https://github.com/AntelopeJS/tooling-configs/pull/82))

### 🩹 Fixes

- **suppressions:** Count lint config rule-offs against the budget ([#66](https://github.com/AntelopeJS/tooling-configs/pull/66))
- **guardrails:** Compare the staged ratchet with the merge-base of the pull request base ([#65](https://github.com/AntelopeJS/tooling-configs/pull/65))
- **sync:** Fail a CI caller whose gate reads needs of a job it does not need ([#79](https://github.com/AntelopeJS/tooling-configs/pull/79))
- **oxc:** Ignore only the agent files sync writes, and type the skill's own files ([#80](https://github.com/AntelopeJS/tooling-configs/pull/80))
- **suppressions:** Fail dead and reasonless directives in files a change touches ([#83](https://github.com/AntelopeJS/tooling-configs/pull/83))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.16

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.15...v0.2.16)

### 🩹 Fixes

- **verify:** Close the residual emit holes and sync rename leftovers ([#64](https://github.com/AntelopeJS/tooling-configs/pull/64))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.15

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.14...v0.2.15)

### 🩹 Fixes

- **verify:** Require containments to fail with their door, and follow-ups ([#62](https://github.com/AntelopeJS/tooling-configs/pull/62))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.14

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.13...v0.2.14)

### 🩹 Fixes

- **sync:** Grant write permissions only to the renovate-sync caller job ([#60](https://github.com/AntelopeJS/tooling-configs/pull/60))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.13

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.12...v0.2.13)

### 🩹 Fixes

- **verify:** Fail formal findings only on changed behaviour, resolve Node built-ins in declarations ([#53](https://github.com/AntelopeJS/tooling-configs/pull/53))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.12

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.11...v0.2.12)

### 🚀 Enhancements

- **verify:** Add the shared verify-interface, verify-module and verify-template skills ([#51](https://github.com/AntelopeJS/tooling-configs/pull/51))

### 🩹 Fixes

- **suppressions:** Name the missing base ref when fetching it fails ([#46](https://github.com/AntelopeJS/tooling-configs/pull/46))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.11

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.10...v0.2.11)

### 🚀 Enhancements

- **lint:** Flag tests that import their own package name instead of local source ([#43](https://github.com/AntelopeJS/tooling-configs/pull/43))

### 🩹 Fixes

- **api-diff:** Skip ./tests/* test-helper entries in both halves and say so ([#42](https://github.com/AntelopeJS/tooling-configs/pull/42))
- **ratchet:** Compare staged findings by net per-rule count so moves and reformats pass ([#40](https://github.com/AntelopeJS/tooling-configs/pull/40))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.10

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.9...v0.2.10)

### 🚀 Enhancements

- **lint:** Accept typeof inside type guards and assertion functions ([#39](https://github.com/AntelopeJS/tooling-configs/pull/39))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.9

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.8...v0.2.9)

### 🚀 Enhancements

- **garden:** Add the antelopejs-garden bin and sync the CI and mutation callers ([#38](https://github.com/AntelopeJS/tooling-configs/pull/38))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.7...v0.2.8)

### 🚀 Enhancements

- **guardrails:** Reject suppressing instead of fixing in added code ([#36](https://github.com/AntelopeJS/tooling-configs/pull/36))

### 🩹 Fixes

- **guardrails:** Fail api-diff when a declared typescript cannot resolve ([#37](https://github.com/AntelopeJS/tooling-configs/pull/37))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.6...v0.2.7)

### 🚀 Enhancements

- **guardrails:** Cap suppressions with a per-repository budget ([#35](https://github.com/AntelopeJS/tooling-configs/pull/35))

### 🩹 Fixes

- **guardrails:** Count every suppression comment with one parser-based counter ([#34](https://github.com/AntelopeJS/tooling-configs/pull/34))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.5...v0.2.6)

### 🩹 Fixes

- **guardrails:** Exclude every JSON file from the size guard ([#33](https://github.com/AntelopeJS/tooling-configs/pull/33))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.4...v0.2.5)

### 🩹 Fixes

- **guardrails:** Compare api-diff declarations independent of object member order ([#30](https://github.com/AntelopeJS/tooling-configs/pull/30))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.3...v0.2.4)

### 🚀 Enhancements

- **guardrails:** Let api-diff pass added @internal entries with --allow-added ([#26](https://github.com/AntelopeJS/tooling-configs/pull/26))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.2...v0.2.3)

### 🚀 Enhancements

- **guardrails:** Fail entry-only exemptions and runtime export changes in cleanup proofs ([#23](https://github.com/AntelopeJS/tooling-configs/pull/23))

### 🩹 Fixes

- **guardrails:** Pass the staged ratchet when oxlint ignores every staged file ([#22](https://github.com/AntelopeJS/tooling-configs/pull/22))
- **guardrails:** Scope generated-output globs and carry oversize allowances across renames ([#24](https://github.com/AntelopeJS/tooling-configs/pull/24))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Maxime Westhoven ([@mwesto](http://github.com/mwesto))

## v0.2.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.1...v0.2.2)

### 🚀 Enhancements

- **guardrails:** Add cleanup proofs and retire the ratchet at zero debt ([#19](https://github.com/AntelopeJS/tooling-configs/pull/19))

### 🏡 Chore

- Configure Renovate with the shared preset ([#18](https://github.com/AntelopeJS/tooling-configs/pull/18))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.1

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.2.0...v0.2.1)

### 🩹 Fixes

- **guardrails:** Exclude assets and fixtures under dot directories from the size guard ([#17](https://github.com/AntelopeJS/tooling-configs/pull/17))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.2.0

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.9...v0.2.0)

### 🚀 Enhancements

- ⚠️  Turn tooling-configs into the guardrail pack ([#16](https://github.com/AntelopeJS/tooling-configs/pull/16))

#### ⚠️ Breaking Changes

- ⚠️  Turn tooling-configs into the guardrail pack ([#16](https://github.com/AntelopeJS/tooling-configs/pull/16))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.9

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.8...v0.0.9)

### 🚀 Enhancements

- **docs:** Add a commit-pinned shared documentation guardrail ([#15](https://github.com/AntelopeJS/tooling-configs/pull/15))

### 📖 Documentation

- Rewrite the README ([#14](https://github.com/AntelopeJS/tooling-configs/pull/14))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.8

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.7...v0.0.8)

### 🩹 Fixes

- **fmt:** Ignore CHANGELOG.md in the oxfmt preset ([#13](https://github.com/AntelopeJS/tooling-configs/pull/13))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.7

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.6...v0.0.7)

### 🚀 Enhancements

- Add antelopejs-check-interface-ranges ([#12](https://github.com/AntelopeJS/tooling-configs/pull/12))

### 🏡 Chore

- Align community files with the organization defaults ([#9](https://github.com/AntelopeJS/tooling-configs/pull/9))

### 🤖 CI

- **release:** Release next from a dedicated branch and restore requireCommits ([#10](https://github.com/AntelopeJS/tooling-configs/pull/10))
- **release:** Reference the shared release workflows through v1 ([#11](https://github.com/AntelopeJS/tooling-configs/pull/11))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.6

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.5...v0.0.6)

### 🩹 Fixes

- Retire the Nuxt-layer ignores and cover the whole test harness ([#8](https://github.com/AntelopeJS/tooling-configs/pull/8))

### 📖 Documentation

- Complete open source project metadata ([#7](https://github.com/AntelopeJS/tooling-configs/pull/7))

### 🤖 CI

- Use shared npm release workflow ([#6](https://github.com/AntelopeJS/tooling-configs/pull/6))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.5

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.4...v0.0.5)

### 🚀 Enhancements

- Leave import sorting off by default ([#4](https://github.com/AntelopeJS/tooling-configs/pull/4))

### 🩹 Fixes

- Leave GitHub's legacy issue templates alone ([#5](https://github.com/AntelopeJS/tooling-configs/pull/5))

### ❤️ Contributors

- Thomas ([@Thomasims](http://github.com/Thomasims))
- Fabrice Cst <fabrice@altab.be>

## v0.0.4

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.3...v0.0.4)

### 🚀 Enhancements

- Leave seven anti-slop rules off by default ([#3](https://github.com/AntelopeJS/tooling-configs/pull/3))

### ❤️ Contributors

- Fabrice Cst <fabrice@altab.be>

## v0.0.3

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.2...v0.0.3)

### 🚀 Enhancements

- Ignore the ajs binary by default ([a5ef9e2](https://github.com/AntelopeJS/tooling-configs/commit/a5ef9e2))
- Stage no-base-to-string too ([4f31de3](https://github.com/AntelopeJS/tooling-configs/commit/4f31de3))
- Ignore the antelopejs scope by default ([52646de](https://github.com/AntelopeJS/tooling-configs/commit/52646de))
- Restore the rules Biome blocked and correctness does not ([8d9d531](https://github.com/AntelopeJS/tooling-configs/commit/8d9d531))
- Ignore the ajs binary by default" ([924ee36](https://github.com/AntelopeJS/tooling-configs/commit/924ee36))
- Leave Vue emit signatures alone ([8898c4f](https://github.com/AntelopeJS/tooling-configs/commit/8898c4f))

### 🤖 CI

- Add npm release workflow ([#2](https://github.com/AntelopeJS/tooling-configs/pull/2))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- MrSociety404 <fabrice@altab.be>

## v0.0.2

[compare changes](https://github.com/AntelopeJS/tooling-configs/compare/v0.0.1...v0.0.2)

### 🩹 Fixes

- Leave the generated changelog alone ([26de107](https://github.com/AntelopeJS/tooling-configs/commit/26de107))
- Build before checking ([99b2d2d](https://github.com/AntelopeJS/tooling-configs/commit/99b2d2d))
- Lint from source, so releasing does not need a build first ([14572c7](https://github.com/AntelopeJS/tooling-configs/commit/14572c7))

### 🏡 Chore

- Stop committing dist ([b8b2089](https://github.com/AntelopeJS/tooling-configs/commit/b8b2089))

### ❤️ Contributors

- MrSociety404 <fabrice@altab.be>

## v0.0.1


### 🚀 Enhancements

- Shared oxlint and knip presets ([c020597](https://github.com/AntelopeJS/tooling-configs/commit/c020597))
- Let a repository stage import/no-cycle ([3780d6f](https://github.com/AntelopeJS/tooling-configs/commit/3780d6f))
- Add the oxfmt preset and drop Biome ([12c3d52](https://github.com/AntelopeJS/tooling-configs/commit/12c3d52))
- Add the shared Nuxt ESLint config ([893ffa0](https://github.com/AntelopeJS/tooling-configs/commit/893ffa0))
- Ignore the layer typecheck binary by default ([dcea0c2](https://github.com/AntelopeJS/tooling-configs/commit/dcea0c2))
- Stage the rules type-aware linting brings with it ([653e568](https://github.com/AntelopeJS/tooling-configs/commit/653e568))

### 🩹 Fixes

- Export the preset's ignore patterns ([3d31ee0](https://github.com/AntelopeJS/tooling-configs/commit/3d31ee0))
- Add extra oxfmt ignores instead of replacing them ([7c511e9](https://github.com/AntelopeJS/tooling-configs/commit/7c511e9))
- Stop listing src/index.ts as a Knip entry ([66ff4c6](https://github.com/AntelopeJS/tooling-configs/commit/66ff4c6))
- Fail on correctness, stop bundling perfectionist ([665c978](https://github.com/AntelopeJS/tooling-configs/commit/665c978))
- Honour the underscore convention in no-unused-vars ([33f8f73](https://github.com/AntelopeJS/tooling-configs/commit/33f8f73))

### 📦 Build

- Commit dist for the git install path ([77e1f03](https://github.com/AntelopeJS/tooling-configs/commit/77e1f03))

### 🏡 Chore

- **release:** Configure release-it ([d079f3a](https://github.com/AntelopeJS/tooling-configs/commit/d079f3a))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- MrSociety404 <fabrice@altab.be>

