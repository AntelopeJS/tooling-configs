# Contributing to AntelopeJS

Thank you for helping improve AntelopeJS.

## Before you start

- Search existing issues and discussions before opening a new one.
- Use an issue to discuss substantial features or behavior changes first.
- Report vulnerabilities privately as described in [SECURITY.md](https://github.com/AntelopeJS/.github/blob/main/SECURITY.md).
- Follow our [Code of Conduct](https://github.com/AntelopeJS/.github/blob/main/CODE_OF_CONDUCT.md).

## Development

Each repository documents its prerequisites and commands in its README. Most
AntelopeJS JavaScript projects use Node.js and pnpm.

1. Fork or clone the repository.
2. Create a focused branch from the default branch.
3. Install dependencies with the lockfile intact.
4. Make the smallest change that solves the problem.
5. Run the repository's formatting, linting, type-checking, and test commands.
6. Add or update documentation and tests when behavior changes.

Do not commit generated artifacts, credentials, or unrelated formatting
changes unless the repository explicitly requires them.

Write comments only as TSDoc on the declaration they document and as a
`SAFETY:` comment on each type assertion and non-null assertion. Encode any
other constraint in a type, a lint rule, or a test.

## Commits and pull requests

Use [Conventional Commits](https://www.conventionalcommits.org/) for commit and
pull request titles, for example `fix(api): handle an empty response`.

Pull requests should:

- explain the problem and the chosen solution;
- link the relevant issue or discussion;
- call out breaking changes and migration steps;
- include evidence that the change was tested;
- remain small enough to review safely.

Maintainers may ask for changes before merging. AntelopeJS repositories
normally squash pull requests, so the pull request title becomes the commit on
the default branch.

## Releases

Maintainers publish from GitHub Actions with `.github/workflows/release.yml`.
The release train dispatches it to publish a stable release (`latest`) from the
default branch. A maintainer dispatches it with `preview: true` to publish a
prerelease under the `next` dist-tag from the default branch or a `work/*`
branch. A pull request with the `preview` label publishes a `pr-<n>` preview
each time it is labeled, pushed to or reopened.
See the organization-wide
[release channels](https://github.com/AntelopeJS/.github/blob/main/CONTRIBUTING.md#release-channels)
guide for the full workflow.
