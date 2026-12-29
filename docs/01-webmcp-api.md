# 01 — WebMCP API (as of 2026-12-11)

Chrome versions and the notes on Chrome 162 were updated on 2026-12-29. This document describes `document.modelContext`;
the API that replaces it is in [09-tool-source-plan.md](09-tool-source-plan.md).

Sources: [W3C CG spec](https://webmachinelearning.github.io/webmcp/) (Draft Community Group Report, 2026-12-10 —
not a W3C Standard), [Chrome: WebMCP](https://developer.chrome.com/docs/ai/webmcp),
[imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api.md.txt),
[declarative API](https://developer.chrome.com/docs/ai/webmcp/declarative-api.md.txt),
[updates](https://developer.chrome.com/docs/ai/webmcp/updates.md.txt).

## Availability

- Origin trial from **Chrome 149** (the page must carry a token). Locally: `chrome://flags/#enable-webmcp-testing`,
  or `--enable-features=WebMCP` on the command line (named in the Chrome DevTools MCP docs; on 2026-12-11 it exposed
  `document.modelContext` in Chrome 158 headless, which has none without it). Spike S0 confirms it for Chrome for
  Testing under Playwright.
- Google's example extension requires **Chrome 157+**.
- Channels on 2026-12-29 (Chrome for Testing): stable **159**, beta **161**, dev and canary **162**. Planned stable dates:
  160 on 2027-01-05, 161 on 2027-01-19, 162 on 2027-02-02.
  Until 160 ships, most users get the pre-160 shape of the API (see the version matrix).
- Chrome/Chromium only. Edge/Firefox/Safari: no information in the docs (unverified).
- Permissions Policy feature `tools`, default allowlist `self`. A site can disable it: `Permissions-Policy: tools=()`.

## IDL (spec)

```webidl
partial interface Document { [SecureContext, SameObject] readonly attribute ModelContext modelContext; };

interface ModelContext : EventTarget {
  Promise<undefined> registerTool(ModelContextTool tool, optional ModelContextRegisterToolOptions options = {});
  undefined waitForToolsUntil(Promise<any> promise);
  Promise<sequence<Tool>> getTools(optional ModelContextGetToolOptions options = {});
  Promise<DOMString> executeTool(Tool tool, optional object inputObject, optional ModelContextExecuteToolOptions options = {});
  attribute EventHandler ontoolchange, ontoolactivated, ontoolcancel;
};
```

### Page (provider) — context only, the library never registers tools
- `registerTool({ name, title?, description, inputSchema?, outputSchema?, annotations?, execute(input, { signal }) }, { signal?, exposedTo? })`
- Unregistration **only** by aborting the signal (no `unregisterTool`).
- Name: 1–128 chars, `[A-Za-z0-9_.-]`. Duplicate name **in the same document** → `InvalidStateError`.
- `annotations`: `readOnlyHint`, `untrustedContentHint`, `consequentialHint`, `debugging` (all default to false).
- `waitForToolsUntil(promise)` — tools are "not ready" until it settles or a timeout passes (Chrome 160; 10 s in Chrome).

### Consumer (us)
- `getTools({ fromOrigins? })` → `Tool[]` sorted by name (the order of equal names is not specified).
  - Fields: `name, title, description, origin, inputSchema, outputSchema, annotations, source`
    (`source` is a WindowProxy; called `window` before Chrome 160).
  - `inputSchema` and `outputSchema` are parsed objects (a deep copy, since Chrome 155). They and `annotations` are
    `null` when absent (Chrome 159+) or `undefined` (157–158, spike S11). `title` is the empty string when absent.
    When `annotations` are given, all four flags are filled in (default `false`).
  - Chrome 157 returns a **plain object** (own enumerable fields, `JSON.stringify` throws on the circular `window`);
    159+ return a `Tool` interface object with getters (spike S11).
  - **Every call creates new `Tool` objects.** A registration is identified by an internal id that is not exposed,
    so comparing objects from different calls with `===` says nothing about the registration (spike S10).
  - Scope: by default the calling document **and every other same-origin document in the frame tree**.
    Names are unique only within one document, so the same name can appear once per frame.
- **`JSON.stringify(tool)` yields `{}`**, `{ ...tool }` copies nothing and `structuredClone(tool)` throws (Chrome 159+) —
  fields must be read explicitly.
- `executeTool(toolObj, inputObject?, { signal? })`:
  - the first argument is the `Tool` object from `getTools()` (not a name);
  - input is an object or an array (since 155; JSON string input is deprecated). The browser serializes it and
    rejects with `TypeError` if it is a primitive or `null` or not JSON-serializable (BigInt, cycles); `undefined`
    becomes `{}`. It does **not** validate the input against `inputSchema` (spike S13);
  - result is a string: a string returned by the tool comes back **verbatim**, any other value is `JSON.stringify`-ed
    (`undefined` → `"undefined"`, spike S6). It is `null` only when a **declarative** form's submit navigated. An
    imperative tool whose document navigates or reloads mid-call rejects with `AbortError` (157: `UnknownError`,
    spike S3). A caller in the navigating document itself never sees a result: its context goes away (spike S12);
  - a `Tool` identifies **one specific registration** — after re-registration under the same name the old object
    rejects with `NotFoundError` (159+; Chrome 157 runs the new registration, spike S10);
  - aborting `signal` rejects with `signal.reason` (the same object); the page's tool sees a generic `AbortError`.
- `waitForToolsUntil` does **not** delay `getTools()`. Chrome's own agent waits for it; the spec gives other consumers
  no readiness signal (spike S4).
- Events on `document.modelContext` (since 156; on `window` before):
  - `toolchange` — fired separately for every (un)registration, on every document in the frame tree that can see
    the tool; must be debounced (spec issue #374 proposes coalescing);
  - `toolactivated` / `toolcancel` — both carry `toolName`; fired on the document that owns the tool.

### `executeTool` errors
| Error | When |
|---|---|
| `NotFoundError` | the tool no longer exists (unregistered or re-registered); 157: `UnknownError` |
| `OperationError` | `execute` threw or rejected / the result is not serializable; 157: `UnknownError` |
| `AbortError` | the target document navigated or unloaded mid-call; 157: `UnknownError` |
| `signal.reason` | the caller aborted its `signal` (whatever value was passed to `abort()`) |
| `TypeError` | the input is a primitive, `null` or not JSON-serializable; or the first argument is not a `Tool` |
| `DataError` | a declarative (form) tool refused the input: a value its field cannot hold, an unknown parameter or an array; 157: `UnknownError` |
| `NotSupportedError` | opaque origin |
| `InvalidStateError` | the caller's or the target's document is not fully active |
| `NotAllowedError` | the `tools` permission is not granted |

Exact names and messages per Chrome version: spike S13.

### Cross-origin (iframes)
Requires `exposedTo: [callerOrigin]` on the provider and `fromOrigins: [providerOrigin]` on the consumer. Before Chrome 162
the iframe also needs `allow="tools"` (spike S14).
Origins in `exposedTo` / `fromOrigins` must be potentially trustworthy (https or localhost); otherwise `SecurityError`.

### Declarative forms
- `<form toolname tooldescription [toolautosubmit]>`, `toolparamdescription` on fields.
- They show up in `getTools()` and are executed with `executeTool` (evidence: Google's example).
- Result: the value passed to `SubmitEvent.respondWith()` (when `e.agentInvoked`); otherwise a normal submit → navigation → `null`.

## Version matrix (drives the compat layer)

| Chrome | Change |
|---|---|
| 147 | removed `provideContext` / `clearContext` |
| 148 | removed `unregisterTool` (abort the signal instead); removed `toolparamtitle` |
| 149 | origin trial; `untrustedContentHint` |
| 150 / 152 | `navigator.modelContext` deprecated / removed → `document.modelContext` |
| 151 | `registerTool` returns a Promise |
| 153 | `execute` always receives `signal`; unregistering no longer breaks in-flight calls |
| 154 | `consequentialHint` |
| 155 | `executeTool` input as an object (string deprecated); `inputSchema` is an object |
| 156 | events on `document.modelContext` instead of `window`; `debugging` |
| 157 | minimum version of Google's example |
| 159 | `outputSchema` — current stable (2026-12-29) |
| 160 | `waitForToolsUntil`; `RegisteredTool` → `Tool`; `Tool.window` → `Tool.source`; `null` instead of `undefined` for `inputSchema` / `outputSchema` / `annotations`; `JSON.stringify(tool)` = `{}`, `structuredClone(tool)` throws. Stable on 2027-01-05 |
| 162 | annotations of `document.modelContext` tools dropped; the new API behind `WebMCPv2`: `window.toolManager`, `ToolSource`, `Tool.execute()`, `ToolExecutionError` ([09-tool-source-plan.md](09-tool-source-plan.md)) |

**Decision:** officially support **Chrome ≥ 157**, with `ToolSource` as the fallback on 162+ (P48); the compat layer covers the differences between 157–159 and 160+
(`window` / `source`, `undefined` / `null`). Events need no compat: they moved to `document.modelContext` in 156.

## Security guidance from Chrome docs
([secure-tools](https://developer.chrome.com/docs/ai/webmcp/secure-tools.md.txt),
[agents/security](https://developer.chrome.com/docs/agents/security.md.txt),
[best-practices](https://developer.chrome.com/docs/ai/webmcp/best-practices.md.txt))
- Assume a tool **mutates state** unless `readOnlyHint` says otherwise.
- Ask the user before acting; `consequentialHint` → always ask.
- `untrustedContentHint` → spotlighting (random-marker delimiter or Base64).
- Limit tokens/result size; restrict cross-origin interactions.
- Annotations are **hints from the page, not guarantees**.
- Budgets for tool authors: description ≤ 500 chars, parameter ≤ 150, output ≤ 1.5K.
