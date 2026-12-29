# 05 — Decisions, open questions and spikes

## Owner decisions (2026-12-10/11)

| # | Decision |
|---|---|
| P1 | v1 supports **native** `document.modelContext` **only**; MCP-B polyfill (MAIN world) maybe later. Changed by P48 |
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
| P18 | **0.1.0 = core + `/rpc` + `/extension`.** `/utils` and `/validate` move to **0.2.0** (changed for `/utils` by P35) |
| P19 | Step 1b is **phased**: minimal repo standard now (community files, Biome, lefthook + commitlint, changesets, basic CI); api-extractor, TypeDoc, size-limit, knip, coverage threshold, CodeQL, Scorecard and Renovate come after step 3 (core) |
| P20 | `timeout` is **`retriable: false`**: the tool may have run. `retriable: true` only where the tool certainly did not run (`invalid-state`) |
| P21 | Default **`timeoutMs` = 60 000**; `timeoutMs: Infinity` disables the limit |
| P22 | **`execute()` waits for `ready`** before resolving the id or name; the timeout counts from the call |
| P23 | Minimum Chrome 157 stays; the e2e matrix adds a **pinned Chrome for Testing 157** next to stable and beta |
| P24 | The owner registers an **origin-trial token** for spike S1: first for `localhost`, else for the repo's GitHub Pages origin |
| P25 | No external client yet: `examples/minimal-extension` is the dogfood; "a newcomer runs it in under 10 minutes" is a hard 0.1.0 criterion |
| P26 | Stay on **0.x** until WebMCP ships in Chrome stable without a flag or token; breaking changes are minor bumps with a changeset |
| P27 | Contingencies: if **S1** fails (ISOLATED world does not see the OT-enabled API), document a MAIN-world recipe (IIFE via `executeScript({ world: 'MAIN' })` + a `postMessage` `Channel`) in README and demo only, no bridge in the library, and mention it in the `api-disabled` hint. If **S2** fails (top frame cannot execute iframe tools), the default becomes `scope: 'local'` with injection into every frame |
| P28 | First npm publish: the owner needs an npm account with 2FA before step 5. Try to configure the trusted publisher before the package exists (`npm trust` or npmjs.com; the npm docs say a new configuration expires unless the first publish succeeds within 2 days). If npm refuses, the owner publishes 0.1.0 manually once; every later version goes through OIDC. **Result (2026-12-12):** npm requires an existing package, so the owner published 0.1.0 manually; the steps for later releases are in [docs/08](08-implementation-plan.md) |
| P29 | Skeleton (steps 1 and minimal 1b) is committed directly to local `master` (the default branch, P30); one push after local checks pass and with the owner's OK. From step 2 on, all work goes through branches and PRs |
| P30 | The default branch is **`master`** (owner, 2026-12-11) |

## Owner decisions — spike review (2026-12-11)

| # | Decision |
|---|---|
| P31 | An `AbortError` we did not cause (the tool's document navigated or unloaded mid-call, S3) is reported as **`{ status: 'navigated' }`**, like `null`. The `aborted` code is dropped: with P31 and P33 nothing raises it any more |
| P32 | **`kind` is dropped** from `ToolDescriptor`: nothing on the `Tool` object tells declarative tools apart (S5) |
| P33 | Chrome 157 compat: `UnknownError` from `executeTool` maps to **`tool-failed`** with the original `cause`. Stale tools are detected by our own definition-version check, not by `NotFoundError` (157 runs stale `Tool` objects, S10) |
| P34 | **Arrays are accepted as input**, as Chrome does (S13). `invalid-input` covers input that is not a JSON object or array |

## Owner decisions — `/utils` (2026-12-12)

| # | Decision |
|---|---|
| P35 | **`/utils` ships in the first release**, 0.1.0, next to the core, `/rpc` and `/extension` (changes P18): nothing is published yet, and `master` is what gets released. `/validate` stays in 0.2.0 |
| P36 | The **`'openai'`** format is the **Responses API** shape, with an explicit `strict: false` |
| P37 | `needsConfirmation` returns a boolean; its policy is **`{ allow?(tool) }`**, which never overrides `consequentialHint` |
| P38 | `truncate` and `spotlight` take a **`ToolResult` or a string** and return text: `truncate` a string, `spotlight` **`{ text, instruction }`**, with the instruction meant for the system prompt |

## Owner decisions — `/validate` (2026-12-12)

| # | Decision |
|---|---|
| P40 | `validateInput(tool, input)` returns **one `invalid-input` issue or `null`**. Its message lists the problems with their paths; there is no separate type for them |
| P41 | A **broken page schema lets the input through** (`null`), like a missing one. There is no issue code for it |
| P46 | A second function, **`checkInput(tool, input)`**, returns `valid`, `invalid` or **`unchecked`** with a reason (#38, 2026-12-29). `validateInput()` keeps its behaviour (P40, P41). Problems in the working parts of a broken schema are not reported: that gives false errors in general |

## Owner decisions — reported issues (2026-12-28)

| # | Decision |
|---|---|
| P42 | `getNativeTool()` returns our own **`NativeTool`**, and `webmcp-types` moves to devDependencies: it declares `document.modelContext` globally, so any import of the library changed the client's types (#29). The subpaths need no DOM types |
| P44 | A tool that reports its own failure in the result (`isError`, `{ error }`) stays **`success`**, documented without a helper (#27): WebMCP defines no such field, and the shapes differ |
| P45 | `truncate()` **keeps the information from `isError: true`** when it cuts a result (#37): the text starts with `The tool reported an error.` This narrows P44 to `status` and exports: there is still no helper, and `{ error }` is not recognized |
| P47 | A tool without annotations on **Chrome 162+** gets **`annotationsUnknown: true`** (2026-12-29), and `needsConfirmation` then always asks, whatever `allow` says: Chrome drops the page's annotations there (S14), so a consequential tool looks harmless. Tools that never had annotations get it too; the two cases look the same |

## Owner decisions — the new WebMCP API (2026-12-29)

Reasons and rejected options: [09-tool-source-plan.md](09-tool-source-plan.md).

| # | Decision |
|---|---|
| P48 | **Both native APIs** are supported: `document.modelContext` and `ToolSource` (changes P1). Still no polyfill and no bridge |
| P49 | When a page has both, **`document.modelContext` wins**. `ToolSource` is used when it is missing |
| P50 | `data` and `raw` are **the same with both APIs**: `raw` is text, `data` is `raw` parsed if possible |
| P51 | Tools **without `naturalLanguageProperties` are hidden**: they are meant for page code, and their results may not be JSON |
| P52 | `onActivity` **stays, deprecated**: it never fires with the new API alone |
| P53 | Tools in **iframes inside shadow roots** are not listed with the new API alone. This is documented, not worked around |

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
| D9 | Official `webmcp-types` (~0.2.1) as a **devDependency** (changed by P42); the public API exposes only our own types, with `NativeTool` for `getNativeTool()` | Official, current types inside; no global types and no breaking upstream changes for clients. Details: [07-types.md](07-types.md) |
| D10 | Integration diagnostics in a separate `/extension` with **read-only** `chrome.*`; core stays `chrome`-free | Core stays agnostic, integrators still get clear manifest/permission messages |
| D11 | One `WebMCPIssue` type (`code`, `severity`, `message`, `hint`, `docs`, `cause`) for all layers | One error-handling path for the client |

## Open questions

None. Resolved on 2026-12-11: the npm name (P11), multiple frames (P12, P13; confirm with spike S2),
`/rpc`, `/extension` and `/utils` in 0.1.0, `/validate` in 0.2.0 (P18, P35), first publish (P28).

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

Run on 2026-12-11 with Playwright 1.65 (headless) on Chrome for Testing **157.0.8103.78** (pinned), **159.0.8154.59**
(stable) and **160.0.8195.19** (beta), Windows 11. Tests: `e2e/spikes/sNN-*.spec.ts`; `pnpm e2e:install && pnpm test:e2e`
writes the raw observations to `.cache/spike-results/<project>/`. "All" means the same result on all three versions.

| # | Result | Impact |
|---|---|---|
| S0 | ✅ `--enable-features=WebMCP` exposes `document.modelContext` on all, headless and headed. `--enable-experimental-web-platform-features` also enables it; `--enable-features=WebMCPTesting` does not. Without a switch there is no API. | Playwright projects launch with `--enable-features=WebMCP`. The `api-disabled` hint can name both switches. |
| S1 | Flag half ✅: with the flag, a content script (ISOLATED world) sees `document.modelContext`, lists the page's tools and executes them (all). Without flag and token the API is absent in both worlds. **Token half ✅ (2026-12-12, by hand):** without the flag, an extension listed the tools on 17 of 17 public [GoogleChromeLabs demos](https://github.com/GoogleChromeLabs/webmcp-tools) with a token in `<meta>` (all), and ran tools on 8 of them (159). ⚠️ If any content script touches `document` at `document_start`, before the token is read, the API never appears in the ISOLATED world; the MAIN world has it (all). | P27 not needed. Issue `content-script-too-early`, a README section, and a hint in `api-disabled`. The automated S1c still needs the owner's token (P24). |
| S2 | ✅ Same-origin: `getTools()` in the top frame lists the iframe's tools, and `executeTool` from the top frame runs them in the iframe (all). The iframe also sees the top frame's tools. A name present in both frames is listed twice and each copy runs in its own frame. Cross-origin: the tools appear only with all three opt-ins (`allow="tools"`, `exposedTo`, `fromOrigins`); missing `allow` or `exposedTo` hides them silently; with all three, the top frame executes them. | P13 confirmed: default `scope: 'all'`, inject into the top frame only. No P27 contingency. |
| S3 | ⚠️ Caller in another document (top frame), tool in a same-origin iframe: **cross-document navigation or reload while `execute` is pending → rejects with `AbortError` "Tool execution aborted."** (159, 160) / **`UnknownError`** (157), not `null`. If the tool returns before the navigation commits, the caller gets the normal result string. Hash change, `pushState` and `window.open` do not affect the call. `null` appears **only for declarative forms** whose submit navigates (S5). | `null` → `navigated` stays. An `AbortError` not caused by us is a navigation or unload of the tool's document: **proposal A** below. |
| S4 | 50 registrations → 50 `toolchange` events within ~2 ms (all). Polling `getTools()` every 10 ms never saw a partial list (0 → 50). `waitForToolsUntil` exists only on 160 and does not delay `getTools()` (0 tools during the wait). No readiness member on `ModelContext` (157/159: `registerTool`, `getTools`, `executeTool`, `on*`; 160 adds `waitForToolsUntil`). | Debounce (100 ms) is enough. `no-tools` right after `ready` may be transient, as documented. Nothing to wait for. |
| S5 | ⚠️ No field, class or prototype tells a declarative tool from an imperative one (all). Only heuristics: a form-derived `inputSchema` always has `required`, adds `format` / `multipleOf`, and appends text such as "Dates MUST be provided in 'YYYY-MM-DD' format." to descriptions. Declarative tools have `annotations` `null`/`undefined` and `title` `''`. `respondWith()` → result string; normal submit → `null`; a form without `toolautosubmit` never resolves until aborted (`toolcancel` fires). Form values arrive as strings (`"2"`). | **Proposal B**: drop `kind` from `ToolDescriptor`. |
| S6 | ⚠️ The result is **not always JSON**: a returned string comes back verbatim (`'plain string'`), anything else is `JSON.stringify`-ed, `undefined` and functions give `"undefined"`, `NaN` gives `"NaN"`, BigInt `"10"`, `Map`/`Error` `"{}"`. A returned string `'{"a":1}'` and an object `{a:1}` give the same result. A cyclic object or a rejected promise → `OperationError` (157: `UnknownError`). **Returning a `Symbol` crashes the renderer on 157 and 159**; 160 rejects with `OperationError`. 64 MB results pass in ~0.3 s, no size limit. | `ToolResult`: `raw` is always the string; `data` = `JSON.parse(raw)` with fallback to the raw string (so `"undefined"` stays a string). No size limit in the core; truncation stays in `/utils` (0.2.0). |
| S7 | ✅ Without `getTools()`: `document.featurePolicy.allowsFeature('tools')` is `false` on a page with `Permissions-Policy: tools=()` and in a cross-origin iframe without `allow="tools"` (all), while `document.modelContext` still exists. ❌ Flag off and "no OT token" cannot be told apart: in both, `document.modelContext`, `ModelContext` and `ToolActivatedEvent` are missing and `featurePolicy.features()` does not even list `tools`. `document.permissionsPolicy` does not exist. CfT reports `navigator.userAgentData.brands` as `Chromium` (no `Google Chrome`). | `permissions-policy` can be raised synchronously in `support` (`featurePolicy` when present, `NotAllowedError` as fallback). `api-disabled` keeps one hint covering flag **or** token. `browser-unsupported` must accept the `Chromium` brand. |
| S8 | ✅ Messages (all): `tabs.sendMessage` without receiver → "Could not establish connection. Receiving end does not exist." (also for a **non-existent tab id**); `scripting.executeScript` without host permission → `Cannot access contents of url "<url>". Extension manifest must request permission to access this host.`; on `chrome://` → "Cannot access a chrome:// URL"; `tabs.get(999999)` → "No tab with id: 999999." and `executeScript` on it → "No tab with id: 999999" (no period). After the extension reloads, an orphaned content script gets "Extension context invalidated." from `runtime.sendMessage`, `chrome.runtime.id` becomes `undefined`, and its open Port fires `onDisconnect`. All are plain `Error`s. | `explainChromeError` matches on these fragments (docs/06). `tab-closed` can only come from `tabs.get` / `executeScript`, not from `sendMessage`. Chrome Web Store and `view-source:` messages not tested (need network / other URLs). |
| S9 | ✅ `scripting.executeScript({ func })` (default ISOLATED world) sees a global set by the content script; with `world: 'MAIN'` and from `page.evaluate` it is not visible (all). | `diagnoseTab` probe for `library-not-loaded` works as designed. |
| S10 | ✅ `getTools()` returns new objects on every call, in the same (name-sorted) order; `source ?? window` is the same object across calls and `===` the frame's `window` (all). ⚠️ **157: an old `Tool` keeps working after unregister + re-register under the same name** (it runs the new registration); 159 and 160 reject with `NotFoundError`. | Frame key = `source ?? window` (P12) confirmed. The library must check staleness itself (it already compares definition versions), because 157 does not. |
| S11 | 157: `Tool` is a **plain `Object`** with own enumerable keys (`description, name, origin, title, window`, plus `inputSchema` etc. only when given); absent fields are missing (`undefined`); `JSON.stringify(tool)` throws (circular `window`) and `{ ...tool }` copies the fields. 159: a `Tool` interface object with getters on the prototype, absent fields `null`, `window`; `JSON.stringify` → `{}`. 160: as 159 but `source` instead of `window`. All: `title` is `''` when absent; `inputSchema` is a parsed object; when `annotations` are given, all four booleans are filled in (defaults `false`); `structuredClone(tool)` throws. | Compat layer as planned (`source ?? window`, `== null`, empty `title` omitted). Serializing must read fields explicitly (157 would leak `window` through a spread). docs/01 "null since 160" is wrong for 159 (already `null`; only 157–158 use `undefined`). |
| S12 | ✅ A caller in the navigating document never settles: `page.evaluate` fails with "Execution context was destroyed" (all). A content-script caller gets `pagehide` while its call is in flight (`inflight: 1`), and a `Port.postMessage` sent from the `pagehide` handler reaches the service worker before the Port's `onDisconnect` (~10 ms after the call started). | `pagehide` → settle in-flight calls as `navigated` and deliver them over `/rpc` before `channel-closed`: confirmed. |
| S13 | See the table below. | Mapping in docs/06 confirmed with changes: 157 uses `UnknownError` where 159+ use `OperationError` / `NotFoundError`; arrays are accepted as input. |
| S14 | ⚠️ **Chrome 162** (162.0.8246.0, 2026-12-29), see below. | Compat for annotations and `ToolExecutionError`; P47 |
| S15 | ✅ **`ToolSource` and `Tool.execute()`** (162.0.8246.0, 2026-12-29). Full results in [09-tool-source-plan.md](09-tool-source-plan.md#spike-s15). | The adapter in `src/core/tool-source.ts`; P48–P53 |

**S13 rejections** (159 / 160; 157 differs where noted):

| Call | Result |
|---|---|
| `executeTool(tool, 'str' \| 42 \| null)` | `TypeError` "…parameter 2 is not of type 'object'." |
| `executeTool(tool, [1])` | **accepted**, the tool receives the array |
| `executeTool(tool, undefined)` | accepted, the tool receives `{}` |
| `executeTool(tool, { a: 1n })` / cyclic input | `TypeError` "…Do not know how to serialize a BigInt" / "…Converting circular structure to JSON…" |
| input with a function / a `Date` | the function is dropped, the `Date` becomes an ISO string |
| `executeTool({}, …)` / `executeTool(null, …)` | `TypeError` "parameter 1 is not of type 'Tool'." (157: "…not of type 'RegisteredTool'." / "Failed to read the 'description' property from 'RegisteredTool'…") |
| tool throws | `OperationError` "Tool execution failed." (157: `UnknownError` "Tool was executed but the invocation failed…") |
| unregistered tool | `NotFoundError` "The requested tool was not found or is not accessible." (157: `UnknownError` "The operation failed for an unknown transient reason (e.g. out of memory).") |
| form tool: a value the field cannot hold (`'14:30:00Z'` for `time`, `'abc'` for `number`, an unknown option), an unknown parameter, `null` or an object as a value, or an array as input | `DataError` "Failed to parse tool input arguments." (157: `UnknownError` with the reason, e.g. `Invalid value "14:30:00Z" for parameter time`) |
| form tool: a value the field holds but form validation refuses (`min` / `max`, `step`, `required`, `email`) | `OperationError` "Tool execution failed." (157: `UnknownError` "Form validation failed: …") |
| `getTools({ fromOrigins: ['http://example.com' \| 'not a url' \| '*'] })` | `SecurityError` "Only secure origins are allowed in the fromOrigins list." |
| `fromOrigins` with an unknown https origin / an origin with a path | accepted (ignored / treated as the origin) |
| `signal` aborted without reason | `AbortError` "signal is aborted without reason"; already aborted → rejected at once, the tool never starts |
| `signal.abort(reason)` | rejects with **the same `reason` object**; the page's tool sees a generic `AbortError`, not the caller's reason; `toolcancel` fires |
| `getTools()` / `registerTool()` / `waitForToolsUntil()` with `Permissions-Policy: tools=()` | `NotAllowedError` "Access to the feature "tools" is disallowed by permissions policy." |

An input rejected with `TypeError` never starts the tool (no `toolactivated`). One rejected with `DataError` (added on
2026-12-12, same Chrome versions) does fire `toolactivated`, but Chrome checks every value first: no field is filled and
there is no `submit` event (all). So `invalid-input` is safe to report as "did not run". After a failed form validation
the fields stay filled, also without a `submit`; that stays `tool-failed`.

#### Proposals from the spikes (need the owner's OK before step 3)

Decided on 2026-12-11: A → P31, B → P32, C → P33, D → P34. **E is not accepted** for now (stays open).

- **A — navigation of imperative tools.** An `AbortError` that we did not cause means the tool's document navigated or
  unloaded mid-call. Today docs/06 maps it to the error `aborted`. Proposal: report it as
  `{ status: 'navigated' }` like `null` (the tool may have run; refresh the list), and keep `aborted` only for
  157's `UnknownError` when the document is gone. Alternative: keep `aborted` and document that imperative tools
  never yield `navigated`.
- **B — drop `kind`** from `ToolDescriptor`: nothing on the `Tool` object distinguishes declarative tools.
- **C — 157 compat for errors.** On 157, `UnknownError` covers a throwing tool, an unregistered tool and a navigation.
  Proposal: map `UnknownError` to `tool-failed` with the original `cause`, and rely on our own version check (S10)
  instead of `NotFoundError`.
- **D — `invalid-input` also accepts arrays** (Chrome does); docs/01 and docs/06 say "not a JSON object". Proposal:
  pass arrays through as Chrome does and fix the docs.
- **E — synchronous `permissions-policy`** from `document.featurePolicy.allowsFeature('tools')` (S7), and accept the
  `Chromium` brand in `browser-unsupported`. Only in part since P43 (2026-12-28): when the API exists, a Chrome or
  Chromium known to be older than 157 is unsupported (#28). Without the API, only the `Google Chrome` brand counts.

#### S1 origin-trial token (P24)

The Origin Trials developer guide describes requesting a token for `localhost`
([developer guide](https://github.com/GoogleChrome/OriginTrials/blob/gh-pages/developer-guide.md), "How can I
experiment with the new feature locally?"). Tokens match the origin exactly (scheme, host **and port**), so register
the WebMCP origin trial ([registration](https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241))
for **`http://localhost:4317`** (the e2e server, `E2E_PORT`). Then run
`WEBMCP_OT_TOKEN=<token> pnpm test:e2e e2e/spikes/s01` (PowerShell: `$env:WEBMCP_OT_TOKEN='<token>'`); `ot.html` puts
the token in a `<meta http-equiv="origin-trial">`. If the console refuses `localhost`, fall back to the GitHub Pages
origin (P24). Until then S1c is skipped as pending.

Purely extension-side questions (activeTab with the side panel, `registerContentScripts` with optional permissions,
service-worker suspension) are **not our spikes** — they go into the integration guide (docs/02).

### S14 — Chrome 162 and the new WebMCP API (2026-12-29)

Chrome 162 gets a new API, `window.toolManager`, `ToolSource` and `tool.execute()`, behind the feature `WebMCPv2`. According to
[Chromium](https://github.com/chromium/chromium/commit/ca2a7079c) it will replace `document.modelContext`, which stays
experimental or in the origin trial. Seen in Chrome for Testing 162.0.8246.0; 160 behaves as before, 161 was not tested.

With only the old API on (`--enable-features=WebMCP`):
- `registerTool()` ignores `annotations`, and `tool.annotations` is `null`
  ([commit](https://github.com/chromium/chromium/commit/434ba6240)). Hence P47.
- The `tools` permissions policy is gone ([commit](https://github.com/chromium/chromium/commit/1212e880b)). `tools=()` blocks
  nothing, a cross-origin frame needs no `allow="tools"`, and there is no `NotAllowedError`. Its successor,
  `tool-composition`, does not block `document.modelContext`. `exposedTo` and `fromOrigins` still count.
- `undefined` and `NaN` returned by a tool arrive as `"null"`
  ([commit](https://github.com/chromium/chromium/commit/b20b2584c)). Returned strings still arrive verbatim.

With both on (`--enable-features=WebMCP,WebMCPv2`):
- `getTools()` also lists the tools of `toolManager`. Their annotations are strings: `effectHint` (`none`, `modifies`,
  `consequential`), `outputTrustHint` (`trusted`, `untrusted`) and `audienceHint` (`user`, `developer`), each also `unknown`.
- A tool that throws rejects with `ToolExecutionError`.
- A tool without `naturalLanguageProperties` is listed with an empty description, and `executeTool()` rejects it with
  `InvalidStateError`. The library hides it (P51).

With only the new one on, there is no `document.modelContext` and the library uses `ToolSource` (S15, P48).

## Roadmap

- **M0 — spikes** S0–S13.
- **M1 — core:** `createWebMCP()` (support, list, changes, execute/cancel/timeout, compat) + `WebMCPIssue` and core codes + IIFE + unit and e2e tests.
- **M2 — add-ons:** `/rpc` (with `no-receiver` / `channel-timeout` / `channel-closed`; `exposeWebMCP` joins the IIFE), `/extension` (`diagnoseTab`, `explainChromeError`); deferred repo tooling (P19).
- **M3 — examples and 0.1.0:** minimal extension in `examples/` (vanilla, no UI framework), README with integration recipes, npm release.
- **M4 — 0.2.0:** `/validate` (P18, done). `/utils` is done and ships in 0.1.0 (P35).
- **0.3.0:** tool IDs scoped to one consumer, `onStateChange()`, `error.execution` (done).
- **0.4.0:** no global types; `webmcp-types` is no longer a dependency (done).
- **0.5.0:** the new WebMCP API of Chrome 162 (P48–P53), `annotationsUnknown`, `checkInput()` (done).
- **Later:** MCP-B polyfill (MAIN-world bridge), cross-origin `fromOrigins` in examples, a CJS build if users ask for it.

## Risks
- The spec changes every few Chrome versions → isolated compat layer + CI on Chrome for Testing beta and nightly canary.
- Chrome 160 reaches stable only on 2027-01-05 → until then most users have the pre-160 API shape; the compat layer is
  the main path, not an edge case.
- TypeScript 7 is npm `latest`, but our docs and API tooling support TS ≤ 6 → development pinned to 6.0.x, upgrade via Renovate.
- Chrome only → small market at first.
- MCP-B may move in this direction → differentiators: native API, simplicity, zero dependencies, no `chrome.*`.

## Consumer reliability (0.3.0)

- Scope opaque IDs to the page-side consumer in addition to the frame, name and definition version. The
  navigation regression in `e2e/core-tools.spec.ts` rejected an ID from the previous page on Chrome for Testing
  157, 159 and 160. Reconnecting to a surviving instance preserves its IDs. Identical definitions in a surviving
  frame can still represent different page code.
- Keep RPC protocol v1. A v1 result without execution certainty is treated as unknown. Use marker v2 for the
  shared local instance because older instances lack the state listener and ID guarantees.
- Extend P20 to the RPC result timeout. Only a handshake timeout before dispatch can suggest retry.
- Keep validation synchronous. On Node 24 the repeated-reference experiment in `scripts/validation-cost.ts`
  completed depth 16 in about 41 ms and hit the parent worker deadline at depth 20 (500 ms). This is one
  local observation, not a portable threshold. Use isolation for untrusted schemas.
