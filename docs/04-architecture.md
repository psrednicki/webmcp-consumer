# 04 — Architecture

## Scope (decided 2026-12-10, extended by P39)

The core **only handles WebMCP on the page**. The optional `/tabs` also brings it into the tabs of a Chrome extension. The client is an extension author (or any other agent author)
who decides everything extension-related.

| The library does | The client (extension author) does |
|---|---|
| detect WebMCP support and the reason when missing | manifest, permissions, `activeTab` / host permissions |
| read tools and serialize them to plain objects | inject the script and pass messages, or call `/tabs`, which does both |
| track changes (`toolchange`, debounce, diff) | choose the tabs, keep their state |
| execute a tool with timeout and cancellation | service worker, storage |
| normalize results, navigations and errors | UI, confirmations, LLM loop |
| compat across Chrome versions | choice of framework |
| pure helpers: annotations, spotlighting, validation, schema formats | |

Principles:
- **Read and execute only.** The library never registers tools (`registerTool`); it uses those the page already has.
- **Actionable errors.** Every problem (missing API, manifest, permissions, missing content script, page policy) is a
  `WebMCPIssue` with a code and a hint. Details: [06-errors-and-diagnostics.md](06-errors-and-diagnostics.md).
- **No `chrome.*` in the core** — runs in any context with a `document` (content script, page, iframe, Playwright).
  Exceptions, both optional: `/extension`, which only **reads** extension state to diagnose the integration, and `/tabs`,
  which injects the library and talks to it (P39).
- **No UI, no framework**, zero runtime dependencies in the core.
- Everything the library returns is **serializable** as plain JSON (can be sent via `postMessage` / `chrome.runtime`).
- The demo extension lives next to it in the repo (`examples/`) and is not part of the package.

## Package layout

Package name: **`webmcp-consumer`** (decided 2026-12-11).

```
webmcp-consumer             core: createWebMCP() — runs in the page context
webmcp-consumer/rpc         optional: expose / call remotely over any message channel (no chrome.*)
webmcp-consumer/utils       optional: pure helpers (annotations, spotlighting, truncation, schema formats)
webmcp-consumer/validate    0.2.0, optional: inputSchema validation (peer: @cfworker/json-schema — Ajv does not work in MV3)
webmcp-consumer/extension   optional: integration diagnostics — diagnoseTab(tabId), explainChromeError(err); read-only chrome.*
webmcp-consumer/tabs        optional: reach any tab of a Chrome extension by its id, see docs/09; uses chrome.*
webmcp-consumer/tabs/*      the same, one approach each: one-shot, connect, watch, sites, background, debug
webmcp-consumer/content     dist/webmcp-consumer.content.js — ready-made content script for /tabs
webmcp-consumer/iife        dist/webmcp-consumer.iife.js — core + exposeWebMCP, sets globalThis.WebMCPConsumer;
                            for executeScript({ files }) and page.addScriptTag
```
Formats: ESM with `.d.ts` for every subpath, plus the IIFE file and the content script. No CJS (decided 2026-12-11; adding it later would
not break anyone, removing it would).

## Core API

```ts
import { createWebMCP, type WebMCPConsumer } from 'webmcp-consumer';

const webmcp: WebMCPConsumer = createWebMCP({
  scope: 'all',           // 'all' (default): every tool getTools() returns; 'local': only tools of this frame
  fromOrigins: [],        // optional cross-origin tools
  debounceMs: 100,        // coalesce toolchange bursts
  debug: false,           // true = log each issue once to the console, with its hint
});

webmcp.support;           // { supported: true } | { supported: false, issue: WebMCPIssue }
webmcp.issues;            // WebMCPIssue[] — current problems and info (e.g. no-tools, cross-origin-hidden)
webmcp.onIssue(issue => {});

await webmcp.ready;       // first tool list loaded; never rejects (check support)

webmcp.tools;             // ToolDescriptor[] — plain objects, ready to send

const off = webmcp.onToolsChange(({ tools, added, removed, changed }) => { /* client forwards them */ });

const call = webmcp.execute('search_products', { query: 'shoes' }, { timeoutMs: 30_000 });
call.cancel();
const result = await call.result;
// { status: 'success', data, raw }
// { status: 'navigated' }        — the tool's document navigated (null, an AbortError we did not cause, or pagehide)
// { status: 'error', error: WebMCPIssue & { retriable: boolean } }

webmcp.onActivity(e => {});  // { type: 'activated' | 'cancelled', toolName } — tools of this document, any caller
webmcp.getNativeTool(id);    // escape hatch: WebMCP.Tool | undefined (the newest native object for that id)
webmcp.destroy();            // removes listeners, cancels in-flight calls
```

Semantics:
- `support` holds the synchronous checks made at creation. Problems that only `getTools()` reveals
  (`permissions-policy`, `invalid-option`) update it later and are also emitted through `onIssue`.
- `ready` resolves after the first list read plus one debounce window, or at once when WebMCP is unsupported.
  It never rejects.
- `issues` holds current issues only: `no-tools` disappears when tools appear. Consumers cannot see
  `waitForToolsUntil` (docs/01), so `no-tools` right after `ready` may be transient (spike S4).
- `onToolsChange` fires on changes only; read `tools` after `ready` for the initial list.
- `execute()` waits for `ready` before resolving the id or name, so a call made right after `createWebMCP()` does not
  fail with `not-found`. The timeout counts from the call (P22).
- `timeoutMs` defaults to 60 000; `Infinity` disables it (P21). A `timeout` is not retriable: the tool may have run (P20).

### `ToolDescriptor`
```ts
type ToolDescriptor = {
  id: string;             // frame + name + definition version, e.g. "0:search:1" — opaque, do not parse
  name: string;
  title?: string;         // omitted when the page gave none
  description: string;
  inputSchema?: JsonObject;   // parsed JSON Schema, plain JSON
  outputSchema?: JsonObject;
  annotations: {          // spec names: hints from the page, not guarantees
    readOnlyHint: boolean;
    untrustedContentHint: boolean;
    consequentialHint: boolean;
    debugging: boolean;
  };
  origin: string;
  local: boolean;         // registered by this frame (source === window)
};
```

### Ids, changes and name resolution (decided 2026-12-11)
`getTools()` returns new `Tool` objects on every call and keeps the registration id internal (docs/01), so object
identity cannot track a registration. Instead:
- **Slot** = frame + name. Frames are numbered per instance: `0` is this frame; other frames are numbered in order of
  discovery, keyed by `source ?? window` (spike S10 confirms that this object is stable across calls).
- **Version** = a counter per slot that goes up when the definition changes (title, description, schemas,
  annotations, origin). A re-registration with an identical definition keeps its version.
- **`id`** = slot + version. `onToolsChange` reports new slots in `added`, vanished slots in `removed`
  and new versions of a slot in `changed` as `{ before, after }` pairs.
- **`execute(id)`** runs exactly that definition; a stale version gives `not-found` ("refresh the list").
  An agent that planned a call with the old schema does not silently call the new one.
- **`execute(name)`** runs the current definition: the local tool with that name, else the only tool with that name,
  else `ambiguous-name` (the error lists the candidate ids).
- **`scope: 'local'`** lists only this frame's tools. Use it when the client injects the library into every frame:
  each instance then reports its own tools and nothing is duplicated. Otherwise inject into the top frame only and
  keep `'all'`. Spike S2 confirms that the top frame can execute tools of same-origin iframes.

### Errors
Full catalog of codes and hints: [06-errors-and-diagnostics.md](06-errors-and-diagnostics.md).

### Internals
- Each list read maps native `Tool` objects to slots and keeps the **newest** native object per slot in page memory:
  `executeTool` needs it and `JSON.stringify(tool)` yields `{}`. `getNativeTool(id)` returns it.
- `toolchange` → debounce (a burst is read at the latest after 10 windows) → full `getTools()` → diff by slot and
  definition fingerprint. Descriptors are frozen: the registry resolves names with the same objects clients get.
- If `executeTool` rejects with `NotFoundError` while the definition is unchanged (a re-registration raced the call),
  the library re-reads the list once and retries. `NotFoundError` means the tool did not run, so this is safe.
- Timeout and cancel abort the `signal` passed to `executeTool` with reasons the library recognizes, so `timeout` and
  `cancelled` are told apart from a navigation of the tool's document (`navigated`, P31). `result` settles on timeout even if the page
  ignores the signal.
- On `pagehide` the library settles calls still in flight as `{ status: 'navigated' }`, so `/rpc` can deliver them
  before the content script goes away (spike S12), and aborts them, so a tool does not finish unobserved when the
  page returns from the bfcache.
- Compat layer (Chrome ≥ 157): `source ?? window`; `== null` checks, because 157–159 return `undefined` where 160+
  returns `null`; an empty `title` is omitted; the result string goes through `JSON.parse` with a fallback to the raw string (tools may return plain strings, S6);
  `null` and an `AbortError` we did not cause → `navigated` (P31); 157's `UnknownError` → `tool-failed` (P33).
- Listeners use `addEventListener` only — never `ontoolchange = …`, which would replace the page's or another
  consumer's handler.
- Idempotent under repeated injection: one shared instance per frame (global marker). A second `createWebMCP()` returns
  it and reports `multiple-instances`, naming any options that were ignored. `destroy()` ends the shared instance for
  every holder; the next `createWebMCP()` creates a fresh one.
- In the MAIN world a page polyfill could define `document.modelContext`; v1 neither detects nor supports that case.
  Page polyfills are invisible from the ISOLATED world.

## `/extension` — integration diagnostics (optional)

```ts
// client's service worker / side panel / popup
import { diagnoseTab, explainChromeError } from 'webmcp-consumer/extension';

const report = await diagnoseTab(tabId);
// { ok: false, issues: [{ code: 'missing-host-permission', hint: 'Add to manifest: "host_permissions": ["https://shop.example/*"] or use activeTab' }] }

try { await chrome.tabs.sendMessage(tabId, msg); }
catch (e) { console.warn(explainChromeError(e).hint); }   // e.g. "no content script in this tab"
```
Checks (read-only): tab URL (unavailable without `tabs`, a host permission or `activeTab`), restricted URL,
`file://` access, manifest (`scripting`, host permissions, `content_scripts.matches`, `minimum_chrome_version`),
granted permissions, and finally a probe in the tab: is the library loaded and what is its `support`.
`DiagnoseReport` is `{ ok, issues, url?, chromeVersion }`: `ok` is `false` when any issue is an error. The probe
(`scripting.executeScript({ func })`, ISOLATED world) reads the frame's global marker
`Symbol.for('webmcp-consumer.instance')`, which holds a marker version (`v: 1`, a mismatch is `protocol-mismatch`)
and the instance's `support`. The marker exists only while an instance does, so a client's content script should
create its instance when it loads. `explainChromeError` returns `no-receiver` and `protocol-mismatch` with the
`/rpc` hints and `unknown-error` with the core hint, so `/extension` imports those tables (the core never imports
`/extension`). Its unit and type tests use `tsconfig.extension.json` (a separate vitest project), so the core
tsconfig never sees chrome types.

## `/rpc` — optional, transport-agnostic

Every extension author ends up writing "send the tool list to the panel and execute from the panel". We provide it in a form
that **does not know `chrome.*`** — the client supplies the channel:

```ts
type Channel = {
  send(msg: unknown): void;
  onMessage(cb: (msg: unknown) => void): () => void;
  onClose?(cb: () => void): () => void;   // optional, e.g. chrome.runtime.Port.onDisconnect
};

// content script
import { exposeWebMCP } from 'webmcp-consumer/rpc';
const stop = exposeWebMCP(webmcp, channel);  // e.g. a channel built on chrome.runtime.Port

// side panel / background
import { createRemoteWebMCP, type RemoteWebMCPConsumer } from 'webmcp-consumer/rpc';
const remote: RemoteWebMCPConsumer = createRemoteWebMCP(channel, { channelTimeoutMs: 5_000 });
```
`RemoteWebMCPConsumer` is the core API without `getNativeTool`. `support`, `issues` and `tools` are snapshots sent by
the other side and are filled once `ready` resolves; `execute`, `cancel`, `onToolsChange`, `onIssue` and `onActivity`
go over the channel. If the channel closes while calls are in flight, they settle with `channel-closed`
(calls settled as `navigated` on `pagehide` arrive before the close).
Versioned protocol (`v: 1`), messages are plain JSON objects. A `chrome.runtime.Port` channel example lives only in docs/demo.

Protocol (type `RpcMessage`): every message carries `ns: 'webmcp-consumer'` (so a channel may carry other traffic)
and `v: 1`, and is discriminated by `type`.
- Remote → page: `connect`, `execute` (`callId`, `idOrName`, `input`, `timeoutMs`: what is left of the caller's
  timeout, `null` for none), `cancel`, `disconnect` (the remote was destroyed).
- Page → remote: `connected` (at once), `ready` (snapshots, after the core's `ready`; also sent unasked when
  `exposeWebMCP` starts, for a remote that connected first), `tools`, `issue`, `activity`, `result`, `result-failed` (the
  channel refused the result), `disconnect`
  (`stop()` was called), `mismatch`.
- Timing (`channelTimeoutMs`, default 5 000): no `connected` → `no-receiver`; `connected` but no `ready` →
  `channel-timeout`; both resolve `ready` with `support.supported === false`, and a late `ready` still fills the
  snapshots. A channel that closes before any answer (a Port to a tab without the content script) is
  `no-receiver` at once. A call with a finite timeout that gets no result within `timeoutMs + channelTimeoutMs`
  ends with `channel-timeout`.
- A message with our `ns` and another `v` ends the remote with `protocol-mismatch`; the page side answers it
  with `mismatch`.
- `exposeWebMCP` raises no issues itself, so the IIFE carries no `/rpc` hints; it reports calls in flight as
  `navigated` from its own `pagehide` listener, whatever the order of listeners.

## `/tabs` — ways to reach a tab (P39)

[docs/09](09-injection-approaches.md) is the guide. How it is built:

```
one-shot.ts         listTabTools, executeTabTool — executeScript calls; results come back through its promise
follow.ts           one session for connectTab and debugTab: follows reloads, new tab ids and closing
├─ session.ts       transport of connectTab: executeScript + a Port
└─ debugger.ts      transport of debugTab: an isolated world, Runtime.evaluate + a binding
sites.ts            enableSite, syncSites — registered content scripts
watch.ts            watchTab, keepWatching — the same script, injected into single tabs again after every navigation
report.ts           onTabTools — what pages of both report, and why a watched tab has no usable page
content.ts          the ready-made content script (its own build)
background-tab.ts   withBackgroundTab
entries/            one package entry per approach; index.ts is made of them
```

- Every approach runs the same library in the page, and sessions speak `/rpc`, so tools, results and issues are the same.
- A function that runs in the page is sent as source: no imports, no closures. It takes and returns JSON text.
- It raises the issues of the core, `/rpc` and `/extension`, plus `library-file-missing` and `debugger-busy`.
- Hint tables are split by who raises the issue, because a bundler keeps or drops a table as a whole. `/tabs` and the remote
  side of `/rpc` use only `CALL_ISSUES` and `ACCESS_ISSUES` (`createCallIssue`, `callError`, `createAccessIssue`): issues
  raised in the page arrive ready-made. `.size-limit.json` has a limit per approach, so a wrong import shows up.
- The granted permissions are the list of enabled sites. The only thing stored is which tabs are watched, in
  `chrome.storage.session`, one key per tab so that two contexts never overwrite each other.

## `/utils` — pure functions (in the first release, P35)

```ts
import { needsConfirmation, spotlight, toToolDefinitions, truncate } from 'webmcp-consumer/utils';

const { definitions, idByName } = toToolDefinitions(webmcp.tools, 'anthropic');
needsConfirmation(tool, { allow: (t) => allowedOrigins.has(t.origin) });   // boolean
const { text, instruction } = spotlight(truncate(result), { mode: 'marker' });
```
No SDKs, no `chrome.*`, no state. The core never imports `/utils` (a Biome rule), and it is not in the IIFE.

**`toToolDefinitions(tools, format)`** → `{ definitions, idByName }`. Data only, one definition per tool, in order.

| Format | Shape | Names | Root of the schema |
|---|---|---|---|
| `'json-schema'` | `{ name, description, inputSchema }` | WebMCP's own: `^[a-zA-Z0-9_.-]{1,128}$` | object |
| `'anthropic'` | `{ name, description, input_schema }` | `^[a-zA-Z0-9_-]{1,128}$` | object, no combinators |
| `'openai'` | Responses API: `{ type: 'function', name, description, parameters, strict: false }` (P36) | letters, digits, `_`, `-`; at most 64 | object, no combinators |
| `'mcp'` | `{ name, title?, description, inputSchema, annotations: { readOnlyHint } }` | letters, digits, `_`, `-`, `.`; at most 128 (a SHOULD) | object |

Checked on 2026-12-12: [Anthropic, define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools),
[OpenAI, function calling](https://developers.openai.com/api/docs/guides/function-calling) and the `openai` SDK types,
[MCP 2026-07-28, tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).
- Characters that are not allowed become `_` and long names are cut. Repeated names get `_2`, `_3`…; a suffixed or
  rewritten name never takes the name of another tool, and a local tool keeps the plain name, like `execute(name)`.
- `idByName` has no prototype, so a made-up name such as `constructor` finds nothing.
- A missing `inputSchema`, or one whose root is not an object schema, becomes `{ type: 'object', properties: {} }`.
  Malformed `properties` and `required` are dropped. One bad schema would otherwise fail the whole request.
- "No combinators": the Anthropic API answers `oneOf`, `anyOf` or `allOf` at the root with a 400, which its docs do not
  mention (seen in public bug reports). For `'anthropic'` and `'openai'`, these, `not` and `enum` move from the root to
  the description as text. Not tested against the live APIs; nested ones stay.
- `strict: false` is explicit: the Responses API otherwise tries to turn the page's schema into a strict one.
- `'mcp'` leaves `outputSchema` out: a server that declares one must return matching `structuredContent`.

**`needsConfirmation(tool, { allow }?)`** → boolean (P37): `consequentialHint` → always `true`; `readOnlyHint` → `false`;
otherwise `true` unless `allow(tool)` returns `true`.

**`truncate(result, maxChars = 8000)`** → string, **`spotlight(result, { mode: 'marker' | 'base64' })`** →
`{ text, instruction }` (P38). Both take a `ToolResult` or a string. The text is `raw` for a success and a short English
sentence for `navigated` and `error`.
- A cut text ends with `[truncated: N characters in total]`, which counts towards `maxChars`.
- `marker` puts the text between markers with a random id per call; `base64` encodes it as UTF-8 Base64.
- `instruction` is constant per mode, so it can sit in the system prompt without breaking a prompt cache. It is
  separate from `text` because models are taught to distrust instructions inside tool results
  ([Anthropic, prompt injections](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks)).

## Tests
- Unit (vitest + a fake `document.modelContext`): diff, debounce, compat, error mapping, rpc.
- E2E (Playwright + Chrome for Testing stable and beta, with WebMCP enabled): test pages — imperative, declarative,
  same/cross-origin iframes, navigation, registration bursts. The core is testable **without an extension**
  (`page.addScriptTag` with the IIFE).
- The demo extension in `examples/` serves as an integration test, not a product.
