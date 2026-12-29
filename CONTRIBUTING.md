# Contributing

Thanks for helping. This is a small library that consumes WebMCP tools exposed by a page; it never registers tools,
has no UI and no framework, and its core uses no `chrome.*` APIs. Please read `docs/04-architecture.md` and
`docs/06-errors-and-diagnostics.md` before larger changes, and open an issue first for anything that changes the
public API.

## Setup

- Node `^22.18`, `^24.11` or `>= 26` (`.node-version` says 24).
- pnpm, the version in `packageManager` in `package.json`. Install pnpm directly (`npm install -g pnpm`); do not rely on Corepack.

```sh
pnpm install
```

`pnpm install` also installs the git hooks (lefthook): Biome on staged files before a commit, commitlint on the
commit message.

## Commands

| Command | What it does |
|---|---|
| `pnpm build` | builds ESM, `.d.ts` and the IIFE into `dist/` (tsdown) |
| `pnpm test` | unit tests (vitest) |
| `pnpm test:coverage` | unit tests with coverage; fails when `src/core` drops below 90% |
| `pnpm test:types` | type tests (`*.test-d.ts`) |
| `pnpm test:compat` | compiles a sample client against the built `dist/*.d.ts` with TypeScript 5.0, 6.0 and 7.0 (run `pnpm build` first) |
| `pnpm typecheck` | `tsc` for the core, `src/extension` and `e2e/` |
| `pnpm e2e:install` | downloads Chrome for Testing 157 (pinned), stable and beta into `.cache/cft` |
| `pnpm test:e2e` | Playwright on Chrome for Testing with WebMCP enabled (`--enable-features=WebMCP`) |
| `pnpm lint` / `pnpm format` | Biome check / fix |
| `pnpm check:unused` | unused files, exports and dependencies (knip, `knip.json`) |
| `pnpm api:check` / `pnpm api:update` | compares the public API in `dist/` with the reports in `etc/*.api.md` / updates them (run `pnpm build` first) |
| `pnpm docs:api` | API reference from TSDoc into `site/` (TypeDoc; not committed). CI publishes it from `master` |
| `pnpm check:pkg` | `attw` (ESM only) and `publint` on the packed package |
| `pnpm size` | size budgets in `.size-limit.json`, minified and gzipped (run `pnpm build` first) |

A nightly CI run repeats the e2e tests on Chrome for Testing beta and canary. To try canary locally:
`pnpm e2e:install canary`, then `pnpm test:e2e --project='cft-canary*'`. From Chrome 162, the project
`cft-<channel>-new-api` runs the same tests with only the new API (`ToolSource`) turned on.

## Try a local build in your own project

No npm release is needed. Pack the library:

```sh
pnpm build
pnpm pack
```

Then install the tarball in your project:

```sh
npm install /path/to/webmcp-consumer/webmcp-consumer-<version>.tgz
```

`pnpm pack` prints the exact file name.

After a change, build, pack and install again. If your package manager keeps the old copy (same version number),
remove the package first. To try the library without a project of your own, use
[`examples/minimal-extension`](examples/minimal-extension).

## Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/), enforced by commitlint.

- Format: `type(scope): subject`
- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`.
- Scopes (optional): `core`, `rpc`, `utils`, `validate`, `extension`, `e2e`, `examples`, `deps`, `repo`.
- Subject: imperative mood, lowercase, no trailing period, at most 50 characters (hard limit 72).
- Say *what* changes, not how: `feat(core): detect missing webmcp api`, not `update files`.
- Add a body only when the *why* is not obvious; wrap it at 72 characters, after a blank line.
- One logical change per commit. No "WIP", "fix stuff" or "misc".
- Breaking change: `feat(core)!: ...` plus a `BREAKING CHANGE:` footer.

Examples:

```
feat(core): add tool change diffing
fix(rpc): reject calls after channel close
test(e2e): cover navigation during execute
docs: document api-disabled hint
ci: pin actions to commit shas
```

## Changesets

Every change that affects the published package needs a changeset:

```sh
pnpm changeset
```

While the package is on `0.x`, breaking changes are minor bumps. Releases are cut by the release workflow only
(npm trusted publishing with provenance); nobody publishes from a local machine.

## Public API reports

`etc/` holds one API Extractor report per subpath (`core`, `rpc`, `utils`, `validate`, `extension`). CI fails when the built types
no longer match them. If you change the public API on purpose, run `pnpm build` and `pnpm api:update` and commit the
changed report, so the API change is visible in the PR.

## Adding an issue code

Every problem the library reports is a `WebMCPIssue` with a code from the single `IssueCode` union. A new code needs:

1. the code in the `IssueCode` union;
2. an entry in the hint table of the subpath that raises it (core, `/rpc` or `/extension`), with a hint that says
   exactly what to fix;
3. a row in `docs/06-errors-and-diagnostics.md`;
4. a unit test asserting its hint.

## Pull requests

Work on a branch and open a PR into `master`. CI must be green. Fill in the PR template checklist.
