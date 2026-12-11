# 05 — Decisions, open questions and spikes

## Owner decisions (2026-12-10/11)

| # | Decision |
|---|---|
| P1 | v1 supports **native** `document.modelContext` **only**; MCP-B polyfill (MAIN world) maybe later |
| P2 | **No agent / LLM loop** in the package |
| P3 | License **MIT** |
| P4 | **No UI and no framework** — no React hooks, components or bundler plugins |
| P5 | The library does **only WebMCP on the page**. Everything extension-related (manifest, permissions, injection, messaging, service worker, multiple tabs, UI) belongs to the client. A demo extension may live next to it in the repo |
| P6 | It must be **simple**: one function `createWebMCP()` + small optional subpaths |
| P7 | The library **never registers tools** — it only reads the ones the page already has and executes them |
| P8 | **Actionable diagnostics**: the integrator must know what is missing (manifest, permissions, content script, flag, page policy). Catalog: [06-errors-and-diagnostics.md](06-errors-and-diagnostics.md) |
| P9 | **Everything in English**: code, comments, docs, commits, issues, PRs |
| P10 | **Short, descriptive commits**: Conventional Commits, public rules in `CONTRIBUTING.md`, enforced by commitlint |
| P11 | Package name **`webmcp-consumer`**; instance type `WebMCPConsumer`, remote `RemoteWebMCPConsumer`, IIFE global `WebMCPConsumer`. No public type is called `WebMCP` (it would shadow the official namespace) |
| P12 | Tool **`id` = frame + name + definition version**: `execute(id)` on a stale version → `not-found`, `execute(name)` → the current definition. Details: [04-architecture.md](04-architecture.md) |
| P13 | Default **`scope: 'all'`** (like native `getTools()`), option `'local'`. `execute(name)`: the local tool first, then the only match, else `ambiguous-name` |
| P14 | The **IIFE contains the core and `exposeWebMCP`** |
| P15 | Annotations keep the **spec names**: `readOnlyHint`, `untrustedContentHint`, `consequentialHint`, `debugging` |
| P16 | One **`IssueCode` union**; hint texts live **per subpath**, so the core ships only core hints |

## Owner decisions — plan review (2026-12-11)

| # | Decision |
|---|---|
| P17 | GitHub repository **`psrednicki/webmcp-consumer`**, public from the first push. LICENSE: MIT, © 2026 Patryk Średnicki. CODEOWNERS: `@psrednicki` |
| P18 | **0.1.0 = core + `/rpc` + `/extension`.** `/utils` and `/validate` move to **0.2.0** |
| P19 | Step 1b is **phased**: minimal repo standard now (community files, Biome, lefthook + commitlint, changesets, basic CI); api-extractor, TypeDoc, size-limit, knip, coverage threshold, CodeQL, Scorecard and Renovate come after step 3 (core) |
| P20 | `timeout` is **`retriable: false`**: the tool may have run. `retriable: true` only where the tool certainly did not run (`invalid-state`) |
| P21 | Default **`timeoutMs` = 60 000**; `timeoutMs: Infinity` disables the limit |
| P22 | **`execute()` waits for `ready`** before resolving the id or name; the timeout counts from the call |
| P23 | Minimum Chrome 157 stays; the e2e matrix adds a **pinned Chrome for Testing 157** next to stable and beta |
| P24 | The owner registers an **origin-trial token** for spike S1: first for `localhost`, else for the repo's GitHub Pages origin |
| P25 | No external client yet: `examples/minimal-extension` is the dogfood; "a newcomer runs it in under 10 minutes" is a hard 0.1.0 criterion |
| P26 | Stay on **0.x** until WebMCP ships in Chrome stable without a flag or token; breaking changes are minor bumps with a changeset |
| P27 | Contingencies: if **S1** fails (ISOLATED world does not see the OT-enabled API), document a MAIN-world recipe (IIFE via `executeScript({ world: 'MAIN' })` + a `postMessage` `Channel`) in README and demo only, no bridge in the library, and mention it in the `api-disabled` hint. If **S2** fails (top frame cannot execute iframe tools), the default becomes `scope: 'local'` with injection into every frame |
| P28 | First npm publish: the owner needs an npm account with 2FA before step 5. Try to configure the trusted publisher before the package exists (`npm trust` or npmjs.com; the npm docs say a new configuration expires unless the first publish succeeds within 2 days). If npm refuses, the owner publishes 0.1.0 manually once; every later version goes through OIDC |
| P29 | Skeleton (steps 1 and minimal 1b) is committed directly to local `master` (the default branch, P30); one push after local checks pass and with the owner's OK. From step 2 on, all work goes through branches and PRs |
| P30 | The default branch is **`master`** (owner, 2026-12-11) |

## Technical decisions (recommendations)

| # | Decision | Rationale |
|---|---|---|
| D1 | Scope: WebMCP **consumer** only | The provider side is well covered (polyfills, hooks) |
| D2 | Minimum **Chrome 157** | Google's example requires it; older versions have a different API |
| D3 | **No `chrome.*`** and no dependencies in the core | Framework/transport agnostic, testable without an extension |
| D4 | Output is always **serializable** (`ToolDescriptor`, `ToolResult`, `WebMCPIssue`) | The client sends it over any channel |
| D5 | `/rpc` optional, built on an abstract `Channel` | Everyone writes it anyway; not tied to `chrome.runtime` |
| D6 | Optional validation (`/validate`, peer `@cfworker/json-schema`) | Ajv does not work in MV3 due to CSP |
| D7 | Build **ESM + IIFE, no CJS** (`dist/webmcp-consumer.iife.js`); confirmed by the owner 2026-12-11 | Browser-only library consumed by bundlers; Node ≥ 22.12 can `require()` ESM; CJS can be added later without breaking anyone, removing it would break |
| D8 | Stack: TypeScript **6.0.x** for development (consumers ≥ 5.0, checked on 5.0 / 6.0 / 7.x), pnpm, tsdown, vitest, Playwright with **Chrome for Testing**, Biome, changesets; Node **22/24/26** in CI, 24 locally; confirmed by the owner 2026-12-11 | TS 7 is npm `latest`, but TypeDoc, api-extractor and the language server support TS ≤ 6; tsdown and vitest need Node ^22.12 / ^22.18 / ^24 / ≥ 26; branded Chrome ignores `--load-extension` |
| D9 | Official `webmcp-types` (~0.2.1) as a **dependency**; the public API exposes our own serializable types, `WebMCP.Tool` only via `getNativeTool()` | Official, current types; upstream changes rarely break our API. Details: [07-types.md](07-types.md) |
| D10 | Integration diagnostics in a separate `/extension` with **read-only** `chrome.*`; core stays `chrome`-free | Core stays agnostic, integrators still get clear manifest/permission messages |
| D11 | One `WebMCPIssue` type (`code`, `severity`, `message`, `hint`, `docs`, `cause`) for all layers | One error-handling path for the client |

## Open questions

None. Resolved on 2026-12-11: the npm name (P11), multiple frames (P12, P13; confirm with spike S2),
`/rpc` and `/extension` in 0.1.0, `/utils` and `/validate` in 0.2.0 (P18), first publish (P28).

## Spikes (before writing code, ~1–2 days)

Tested on the raw API (`page.evaluate` on `document.modelContext`; the library does not exist yet) and in a minimal
spike extension (`e2e/spikes/extension/`), on Chrome for Testing 157 (pinned), stable (159) and beta (160), with the
flag and on a page with an OT token (P24).

| # | Question | Impact |
|---|---|---|
| S0 | How to enable WebMCP from the Chrome command line (equivalent of `chrome://flags/#enable-webmcp-testing`) for Playwright/CI? Lead: `--enable-features=WebMCP` exposed `document.modelContext` in Chrome 158 headless on 2026-12-11; confirm on Chrome for Testing 159 and 160 under Playwright. | Prerequisite for all e2e tests |
| S1 | Origin trial: does `document.modelContext` exist in a content script on a page with an OT token but without the flag? And without a token but with the flag? | Whether it works for regular users; `api-disabled` hint |
| S2 | Frames: can the top frame execute a tool from a same-origin iframe (`source !== window`), or must it run in the owner frame (like Google does)? | Default `scope: 'all'` (P13) and `execute` behaviour |
| S3 | `executeTool` from another document while the tool navigates: same-document / cross-document / new tab — `null`, `AbortError`, or a hanging Promise? | `navigated` / `aborted` statuses |
| S4 | `toolchange` bursts (e.g. 50 registrations) and `waitForToolsUntil` — is debouncing enough, when to resolve `ready`, is any readiness visible to consumers? | List stability, `no-tools` timing |
| S5 | Can a declarative tool be told apart from an imperative one on the `Tool` object? | `kind` field (or drop it) |
| S6 | What exactly does `executeTool` return for non-JSON / very large results? | `ToolResult.raw` and limits |
| S7 | Can "flag off" vs "page without OT token" vs "`tools` policy disabled" be distinguished without calling `getTools` (e.g. `document.featurePolicy.allowsFeature('tools')`)? | Precision of `api-disabled` / `permissions-policy` |
| S8 | Exact wording of `chrome.runtime.lastError` messages (no receiver, missing permission, restricted URL, invalidated context) in Chrome 157+ | `explainChromeError` |
| S9 | Does an `executeScript` probe see the global marker of the library injected by a content script (same ISOLATED world)? | `library-not-loaded` in `diagnoseTab` |
| S10 | Does `getTools()` return new `Tool` objects on every call (as the spec says) on 159 and 160? Is `source` / `window` the same object across calls? | Frame key in tool ids (P12) |
| S11 | Field shapes on 159 vs 160: `undefined` vs `null`, `window` vs `source`, `title` when absent, `inputSchema` as an object | Exact scope of the compat layer |
| S12 | A navigating tool called from its own document: does the caller ever see `null`? Does `pagehide` fire early enough to settle in-flight calls as `navigated` and send them over a `chrome.runtime.Port`? | `navigated` delivery, `/rpc` `channel-closed` |
| S13 | Exact rejections: non-object or non-serializable input (`TypeError`?), invalid `fromOrigins` (`SecurityError`), blocked `tools` policy for `getTools` and `executeTool` (`NotAllowedError`) | Mapping to `invalid-input`, `invalid-option`, `permissions-policy` |

### Spike results

_(fill in during step 2 of [08-implementation-plan.md](08-implementation-plan.md): number, date, Chrome version, result, impact on decisions)_

Purely extension-side questions (activeTab with the side panel, `registerContentScripts` with optional permissions,
service-worker suspension) are **not our spikes** — they go into the integration guide (docs/02).

## Roadmap

- **M0 — spikes** S0–S13.
- **M1 — core:** `createWebMCP()` (support, list, changes, execute/cancel/timeout, compat) + `WebMCPIssue` and core codes + IIFE + unit and e2e tests.
- **M2 — add-ons:** `/rpc` (with `no-receiver` / `channel-timeout` / `channel-closed`; `exposeWebMCP` joins the IIFE), `/extension` (`diagnoseTab`, `explainChromeError`); deferred repo tooling (P19).
- **M3 — examples and 0.1.0:** minimal extension in `examples/` (vanilla, no UI framework), README with integration recipes, npm release.
- **M4 — 0.2.0:** `/utils`, `/validate` (P18).
- **Later:** MCP-B polyfill (MAIN-world bridge), cross-origin `fromOrigins` in examples, a CJS build if users ask for it.

## Risks
- The spec changes every few Chrome versions → isolated compat layer + CI on Chrome for Testing beta and nightly canary.
- Chrome 160 reaches stable only on 2027-01-05 → until then most users have the pre-160 API shape; the compat layer is
  the main path, not an edge case.
- TypeScript 7 is npm `latest`, but our docs and API tooling support TS ≤ 6 → development pinned to 6.0.x, upgrade via Renovate.
- Chrome only → small market at first.
- MCP-B may move in this direction → differentiators: native API, simplicity, zero dependencies, no `chrome.*`.
