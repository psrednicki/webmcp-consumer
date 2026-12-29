# 08 — Implementation plan

The order is deliberate: first test infrastructure and spikes (browser behaviour), then the core, then add-ons.
Every step ends with acceptance criteria (✔).

## Step 0 — decisions

Decided on 2026-12-11 ([05-decisions-and-questions.md](05-decisions-and-questions.md)):

| Topic | Decision |
|---|---|
| Package name | `webmcp-consumer` (P11); re-check availability right before the first publish |
| Tool ids, scope, IIFE, annotations, issue catalog | P12–P16 |
| Build formats | ESM + IIFE, no CJS (D7) |
| Node, TypeScript, browsers | Node 22/24/26 in CI, 24 locally; TypeScript 6.0.x for development; Chrome for Testing (D8) |

Confirmed in the plan review on 2026-12-11 (P17–P29 in docs/05):

| Question | Decision |
|---|---|
| 0.1.0 scope | core + `/rpc` + `/extension` + `/utils`; `/validate` in 0.2.0 (P18, P35) |
| Repo | single package + `examples/` + `e2e/` (no monorepo workspaces at first) |
| Git | `git init`, default branch `master` (P30); skeleton committed to local `master`, branches + PRs from step 2 (P29) |
| GitHub repository | `psrednicki/webmcp-consumer`, public from the first push (P17) |
| LICENSE and CODEOWNERS | MIT, © 2026 Patryk Średnicki; `@psrednicki` (P17) |
| Repo standard | phased: minimal now, the rest after step 3 (P19) |
| Versioning | 0.x until WebMCP ships in stable without flag or token (P26) |

## Step 1 — repo skeleton

```
.
├─ package.json            # "type": "module", no "engines"; exports for ".", "./rpc", "./utils", "./extension", "./iife" (./validate in 0.2.0)
├─ .node-version           # 24
├─ tsconfig.json           # base, strict (see docs/07), "types": []
├─ tsconfig.extension.json # for src/extension, "types": ["chrome"]
├─ tsdown.config.ts        # ESM + d.ts; separate IIFE build (src/iife.ts → dist/webmcp-consumer.iife.js, global WebMCPConsumer)
├─ vitest.config.ts        # unit (happy-dom) + typecheck
├─ playwright.config.ts    # Chrome for Testing 157 (pinned) + stable + beta; web server for e2e/pages on two origins
├─ biome.json
├─ .changeset/
├─ .gitignore              # already present
├─ src/
│  ├─ index.ts             # public core exports
│  ├─ core/
│  │  ├─ create.ts         # createWebMCP(), one shared instance per frame
│  │  ├─ support.ts        # support detection → Support / WebMCPIssue
│  │  ├─ tools.ts          # Tool → ToolDescriptor, slots, versions, ids, diff
│  │  ├─ execute.ts        # execute/cancel/timeout, name resolution, result parsing, null / pagehide → navigated
│  │  ├─ compat.ts         # source ?? window, undefined vs null, feature detection
│  │  ├─ issues.ts         # core hint table (as const), createIssue(), mapError()
│  │  └─ types.ts          # public types, IssueCode union, JsonValue
│  ├─ rpc/                 # exposeWebMCP, createRemoteWebMCP, Channel, protocol v1, rpc hint table
│  ├─ utils/               # needsConfirmation, spotlight, truncate, toToolDefinitions
│  ├─ validate/            # 0.2.0: validateInput (peer @cfworker/json-schema)
│  ├─ extension/           # diagnoseTab, explainChromeError (read-only chrome.*), extension hint table
│  └─ iife.ts              # core + exposeWebMCP
├─ test/
│  ├─ unit/                # fake document.modelContext with controllable events
│  └─ types/               # *.test-d.ts
├─ e2e/
│  ├─ pages/               # test pages (localhost; 127.0.0.1 as the second origin for cross-origin tests)
│  ├─ spikes/              # spikes S0–S13 on the raw API (results recorded in docs/05)
│  │  └─ extension/        # minimal MV3 spike extension (raw API, no library) for S1, S8, S9, S12
│  └─ *.spec.ts
├─ examples/
│  └─ minimal-extension/   # vanilla TS, MV3, content script + plain-HTML side panel, no framework
└─ docs/                   # research and decisions
```

✔ `pnpm build`, `pnpm test`, `pnpm test:types`, `pnpm lint`, `pnpm check:pkg` pass on the empty skeleton.
✔ `.d.ts` for every subpath; `attw --profile esm-only` (with `./iife` excluded) reports no problems.

### Step 1b — professional open-source repo standard

Phased (P19). **Now (minimal):** community files, `.editorconfig`, `.node-version`, `packageManager`, Biome,
lefthook + commitlint, changesets, `ci.yml` with lint / types / unit / build / `attw` / `publint` on Node 22/24/26,
`release.yml`. **After step 3 (core exists):** `knip`, `size-limit`, coverage threshold, `api-extractor`, TypeDoc,
`e2e.yml` canary cron, TypeScript compatibility check, `codeql.yml`, dependency review, Scorecard, Renovate.
The full target list follows.

**Status (2026-12-12):** the tooling is in the repo.

| Tool | Where | Notes |
|---|---|---|
| `size-limit`, TypeScript 5.0 / 6.0 / 7.0 check, nightly beta + canary e2e | `.size-limit.json`, `pnpm test:compat`, `e2e.yml` | done earlier |
| `knip` | `knip.json`, `pnpm check:unused` | the example extension is a separate project and is left out |
| Coverage | `vitest.config.ts`, `pnpm test:coverage` | 90% threshold for `src/core`; measured 92% branches, 96–99% for the rest |
| API reports | `scripts/api-report.ts`, `etc/*.api.md`, `pnpm api:check` | one report per typed subpath, read from `dist/` |
| TypeDoc | `tsconfig.typedoc.json`, `pnpm docs:api` | built in CI, output in `site/`; `docs.yml` publishes `master` to <https://psrednicki.github.io/webmcp-consumer/> |
| CodeQL, dependency review, Scorecard | `.github/workflows/` | Scorecard results stay in code scanning; not published |
| Renovate | `renovate.json` | no automerge for now; TypeScript majors need approval in the dashboard |
| Dependabot alerts | GitHub | two open, both `minimatch` 10 under TypeDoc 0.28: no patched 10.x, and TypeDoc crashes with 11. Development only; wait for TypeDoc |

The dependency graph (dependency review fails without it), Dependabot alerts and private vulnerability reporting are on.
Still open, for the owner: install the Renovate app, and decide on publishing
Scorecard results (badge) and on automerge for devDependencies.

**Community files (root and `.github/`):**
- `LICENSE` (MIT), `README.md` with badges (npm, CI, coverage, bundle size, license);
- `CONTRIBUTING.md`: setup (Node ^22.18 / ^24.11 / ≥ 26, pnpm), commands, **commit rules** (the public source of truth
  for Conventional Commits), changesets, how to add an issue code;
- `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1);
- `SECURITY.md`: reports via GitHub Private Vulnerability Reporting; threat model (prompt injection, `untrustedContentHint` results);
- `CHANGELOG.md` generated by changesets;
- `.github/ISSUE_TEMPLATE/` (bug report with Chrome version and `WebMCPIssue` code, feature request, `config.yml`);
- `.github/pull_request_template.md` (checklist: tests, changeset, issue-code docs);
- `.github/CODEOWNERS`, `.github/FUNDING.yml` (optional).

**Code quality:**
- `.editorconfig`, `.node-version` (24), `packageManager` in `package.json`. pnpm reads `packageManager` itself; do not
  rely on Corepack (not bundled with Node ≥ 25, and Corepack 0.34 cannot start pnpm 12). No `engines` in the published
  package: it runs in the browser, and the Node requirement only concerns development;
- Biome (lint + format) and `lefthook`: pre-commit `biome check --staged`, commit-msg `commitlint` (Conventional Commits,
  rules in `CONTRIBUTING.md`);
- `knip` (unused exports and dependencies);
- `size-limit` budgets (min+gzip) in `.size-limit.json`: core ≤ 5.7 kB with core hints only, the subpaths and the IIFE
  separately;
- coverage with `@vitest/coverage-v8` and a threshold (e.g. 90% in `src/core`);
- public API report: `api-extractor` (`etc/*.api.md` checked in) so API changes are visible in PRs.

**CI/CD (GitHub Actions):**
- `ci.yml`: lint, types, unit + coverage, build, `attw`, `publint`, `size-limit`, `knip`; matrix Node 22/24/26;
  `pnpm test:compat` compiles the sample client against `dist/*.d.ts` with TypeScript 5.0, 6.0 and 7.x;
- `e2e.yml`: Playwright on **Chrome for Testing** 157 (pinned) + stable + beta (branded Chrome ignores `--load-extension` since 137);
  nightly cron on beta and canary to catch WebMCP changes early;
- `release.yml`: changesets action ("Version Packages" PR; set its commit message and title to
  `chore(repo): version packages` so commitlint passes), publish on Node 24+ (npm ≥ 11.5 for trusted publishing) via
  **npm trusted publishing (OIDC) with provenance**, no npm token;
- `codeql.yml`, dependency review, **OpenSSF Scorecard**;
- actions pinned to SHAs, minimal `permissions:` in every workflow;
- Renovate (grouping, automerge for devDependencies on green CI, separate rules for `webmcp-types` and TypeScript majors).

**GitHub repo settings (done manually by the owner):**
- `master` protection: required checks, PR review, linear history, signed commits (optional);
- Private Vulnerability Reporting, Dependabot alerts, secret scanning + push protection enabled;
- trusted publisher configured on npmjs.com for the `release.yml` workflow.

**API docs:** TypeDoc → GitHub Pages (generated from TSDoc), output to `site/` (TypeDoc's default `./docs` would
overwrite the research docs; add `site/` to `.gitignore`). Every public export has TSDoc with an `@example`.

✔ Locally: all checks green; `npm pack --dry-run` contains only `dist/`, `README.md`, `LICENSE`, `package.json`.
✔ Locally: `git ls-files -ci --exclude-standard` prints nothing (no ignored file is tracked).
✔ After the first push (with the owner's OK): CI green on GitHub. Scorecard is tracked from then on; ≥ 7 is a later
  goal, because a new single-maintainer repo scores 0 on "Maintained" for its first 90 days.

## Step 2 — e2e infrastructure and spikes

1. Playwright with **Chrome for Testing** 157 (pinned, P23), stable 159 and beta 160 (on 2026-12-11). Branded Chrome ignores
   `--load-extension` since 137, so extension tests need Chrome for Testing (or Chromium).
   **First confirm how to enable WebMCP from the command line** (equivalent of `chrome://flags/#enable-webmcp-testing`):
   the lead is `--enable-features=WebMCP`, which worked in Chrome 158 headless on 2026-12-11 — spike S0. Record it in `docs/05`.
2. Test pages in `e2e/pages/`, served by a small Node server (per-path headers; two origins: `localhost` and `127.0.0.1`):
   - `imperative.html`: several tools, various annotations, a throwing tool, a slow tool (timeout), a navigating tool;
   - `declarative.html`: `<form toolname>` with and without `respondWith`;
   - `iframe-same.html`, `iframe-cross.html` (`allow="tools"`, `exposedTo`);
   - `burst.html`: 50 registrations at once + `waitForToolsUntil`;
   - `blocked.html`: `Permissions-Policy: tools=()` header.
3. Spikes call the raw API (`page.evaluate` on `document.modelContext`): the library does not exist yet.
   From step 3 on, tests inject the library with `page.addScriptTag` and `dist/webmcp-consumer.iife.js`.
4. Spikes S1–S13 (`docs/05`) as tests in `e2e/spikes/`, each on CfT 157, stable and beta. S1 needs the owner's
   origin-trial token (P24): for `localhost` if the registration accepts it, else for the GitHub Pages origin.
   If S1 or S2 fail, apply the contingencies in P27. S1, S8, S9 and S12 need an
   extension: the minimal spike extension in `e2e/spikes/extension/` (raw API, no library), loaded with Playwright
   `launchPersistentContext` and `--load-extension`.

✔ Results of S0–S13 recorded in `docs/05`, decisions updated if anything was not confirmed.

## Step 3 — core `createWebMCP()`

Order: `types.ts` → `issues.ts` → `compat.ts` → `support.ts` → `tools.ts` → `execute.ts` → `create.ts` → `iife.ts`.

- `support`: codes `wrong-context`, `insecure-context`, `legacy-api`, `browser-unsupported`, `api-disabled` (feature
  detection first); `permissions-policy` and `invalid-option` from the first `getTools()`.
- `ready`: resolves after the first list read + one debounce window (at once when unsupported), never rejects;
  then info `no-tools` (transient) / `cross-origin-hidden`.
- `tools` + `onToolsChange({ tools, added, removed, changed })`: slots (frame + name), versions, ids; debounce
  (default 100 ms); `scope: 'all' | 'local'`.
- `execute(idOrName, input, { timeoutMs, signal })` → `{ result: Promise<ToolResult>, cancel() }`: name resolution
  after waiting for `ready` (P22); default `timeoutMs` 60 000, `Infinity` disables it (P21);
  (local → only match → `ambiguous-name`); `timeout` / `cancelled` via abort reasons, any other `AbortError` →
  `navigated` (P31); one re-read and retry on `NotFoundError` with an unchanged definition; `pagehide` → `navigated`.
- `onActivity`, `onIssue`, `issues`, `getNativeTool(id)`, `destroy()`.
- Idempotency: one shared instance per frame + warning `multiple-instances` naming ignored options; `destroy()` affects
  every holder.
- `debug` option (each issue logged once).
- `iife.ts` exposes the core now and adds `exposeWebMCP` in step 4.

✔ Unit: every issue code has a test asserting its `hint`. Diff (slots, versions), debounce, timeout, cancel, name
  resolution and error mapping are covered.
✔ E2E on the step-2 pages, on CfT 157, stable and beta: list, changes, execution, navigation, errors, blocked policy.
✔ Type tests: `ToolResult` narrows on `status`; `ToolDescriptor`, `ToolResult` and `WebMCPIssue` have no non-serializable fields.

## Step 4 — add-ons

- `/rpc`: `Channel { send, onMessage, onClose? }`, protocol `v: 1` (union on `type`), `exposeWebMCP(webmcp, channel)`,
  `createRemoteWebMCP(channel)` → `RemoteWebMCPConsumer` (the core API without `getNativeTool`; snapshots after `ready`).
  Codes `no-receiver`, `channel-timeout`, `channel-closed`, `protocol-mismatch`. `exposeWebMCP` joins the IIFE.
  ✔ Test with two ends connected by a `MessageChannel`; e2e over `chrome.runtime.Port` in the example extension,
  including a tool that navigates.
- `/extension`: `diagnoseTab(tabId)`, `explainChromeError(err)` per `docs/06` (tab URL first).
  ✔ Unit with a fake `chrome.*`; e2e in the example extension: missing host permission, tab opened before install, `chrome://`.
- Deferred repo tooling from step 1b (P19): done, see the status table there.

## Step 4b — `/utils` (in 0.1.0, P35) and `/validate` (0.2.0, P18)

- `/utils` (done): `needsConfirmation`, `spotlight`, `truncate`, `toToolDefinitions(tools, format)` with name mapping.
  ✔ Unit and type tests for every format; e2e: same-name tools of two frames run by `idByName`.
- `/validate` (done): `validateInput(tool, input)` → issue `invalid-input` or `null` (P40, P41); `checkInput(tool, input)` also reports an unchecked
  input (P46).
  ✔ Unit and type tests; e2e: real schemas of script and form tools, and input Chrome would let through.

## Step 5 — example, docs, 0.1.0

- `examples/minimal-extension`: content script with `createWebMCP()` + `exposeWebMCP` over `chrome.runtime.Port`,
  a plain-HTML side panel with the tool list, a "Run" button and a diagnostics panel (`diagnoseTab`). No framework.
- README:
  - quick start;
  - integration recipes (static content script, `executeScript` with the IIFE, `registerContentScripts`;
    top frame with `scope: 'all'` vs every frame with `scope: 'local'`);
  - error-code table;
  - requirements (Chrome ≥ 157, flag / origin trial);
  - FAQ (CSP, Ajv, frames, navigation).
- CI green on the full matrix.
- changesets → `0.1.0` on npm (publish only on the owner's explicit request).

**Released:** `0.1.0` on 2026-12-12, published by the owner from a local `master` (`pnpm release`), without provenance.
npm needs a package to exist before it accepts a trusted publisher (P28). The registry showed only the placeholder
`0.0.0-stage` for the first minutes; it stays in the version list and does no harm.

Every later release goes through GitHub Actions. Once, right before the first of them:
1. Configure the trusted publisher on npmjs.com: GitHub Actions, `psrednicki/webmcp-consumer`, workflow `release.yml`,
   no environment, and **allow `npm publish`** (new configurations allow only staged publishing by default). It expires
   unless a publish succeeds within 2 days.
2. Set the repository variable `NPM_PUBLISH=true`.

For every release: the bot opens the "version packages" PR without checks, because GitHub starts no workflows for it.
Close and reopen it, wait for green checks, then merge.

✔ A newcomer runs the example from the README in under 10 minutes (hard criterion, P25).

## Out of scope for v1
MCP-B polyfill / MAIN-world bridge, LLM loop, UI, framework hooks, tool registration, multi-tab management, CJS build.
