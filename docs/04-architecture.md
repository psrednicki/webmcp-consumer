# 04 — Architecture

## Scope (decided 2026-12-10)

The library **only handles WebMCP on the page**. The client is an extension author (or any other agent author)
who decides everything extension-related.

| The library does | The client (extension author) does |
|---|---|
| detect WebMCP support and the reason when missing | manifest, permissions, `activeTab` / host permissions |
| read tools and serialize them to plain objects | inject the script (content script, `executeScript`, `registerContentScripts`) |
| track changes (`toolchange`, debounce, diff) | messaging with side panel / background (ports, messages) |
| execute a tool with timeout and cancellation | multi-tab state, service worker, storage |
| normalize results, navigations and errors | UI, confirmations, LLM loop |
| compat across Chrome versions | choice of framework |
| pure helpers: annotations, spotlighting, validation, schema formats | |

Principles:
- **Read and execute only.** The library never registers tools (`registerTool`); it uses those the page already has.
- **Actionable errors.** Every problem (missing API, manifest, permissions, missing content script, page policy) is a
  `WebMCPIssue` with a code and a hint. Details: [06-errors-and-diagnostics.md](06-errors-and-diagnostics.md).
- **No `chrome.*` in the core** — runs in any context with a `document` (content script, page, iframe, Playwright).
  Exception: the optional `/extension` subpath, which only **reads** extension state to diagnose the integration.
- **No UI, no framework**, zero runtime dependencies in the core.
- Everything the library returns is **serializable** as plain JSON (can be sent via `postMessage` / `chrome.runtime`).
- The demo extension lives next to it in the repo (`examples/`) and is not part of the package.

## Package layout

Package name: **`webmcp-consumer`** (decided 2026-12-11).

```
webmcp-consumer             core: createWebMCP() — runs in the page context
webmcp-consumer/rpc         optional: expose / call remotely over any message channel (no chrome.*)
webmcp-consumer/utils       optional: pure helpers (annotations, spotlighting, truncation, schema formats)
webmcp-consumer/validate    optional: inputSchema validation (peer: @cfworker/json-schema — Ajv does not work in MV3)
webmcp-consumer/extension   optional: integration diagnostics — diagnoseTab(tabId), explainChromeError(err); read-only chrome.*
webmcp-consumer/iife        dist/webmcp-consumer.iife.js — core + exposeWebMCP, sets globalThis.WebMCPConsumer;
                            for executeScript({ files }) and page.addScriptTag
```
Formats: ESM with `.d.ts` for every subpath, plus the IIFE file. No CJS (decided 2026-12-11; adding it later would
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
// { status: 'error', error: WebMCPIssue & { retriable: boolean; execution: 'not-started' | 'unknown' } }

webmcp.onActivity(e => {});  // { type: 'activated' | 'cancelled', toolName } — tools of this document, any caller; deprecated (P52)
webmcp.getNativeTool(id);    // escape hatch: NativeTool | undefined (the newest native object for that id)
webmcp.destroy();            // removes listeners, cancels in-flight calls
```

Semantics:
- `support` holds the synchronous checks made at creation. Problems that only `getTools()` reveals
  (`permissions-policy`, `invalid-option`) update it later and are also emitted through `onIssue`.
- `ready` resolves after the first list read plus one debounce window, or at once when WebMCP is unsupported.
  It never rejects.
- `issues` holds current issues only: `no-tools` disappears when tools appear. Consumers cannot see
  `waitForToolsUntil` (docs/01), so `no-tools` right after `ready` may be transient (spike S4).
- `onStateChange(listener)` returns an unsubscribe function. Read support, tools and issues in the callback.
  It fires on readiness, changes and shutdown without immediate replay. Equivalent snapshots are deduplicated
  by support, issues and ordered IDs. Destruction clears tools and sets support to false with `cancelled`.
  Reusing a local consumer with an incompatible marker reports a blocking `multiple-instances` issue. Reload the page.
- `onToolsChange` fires on changes only; read `tools` after `ready` for the initial list.
- `success` means that the call completed. A failure the tool reports in its own result (`{ error }`, MCP-style
  `isError`) stays in `data`, because WebMCP defines no field for it (P44).
- `execute()` waits for `ready` before resolving the id or name, so a call made right after `createWebMCP()` does not
  fail with `not-found`. The timeout counts from the call (P22).
- `timeoutMs` defaults to 60 000; `Infinity` disables it (P21). Finite values are capped at
  2^31 - 1 ms, the longest delay a timer holds; so are `debounceMs` and `channelTimeoutMs` (there also `Infinity`). A `timeout` is not retriable: the tool may have run (P20).

### `ToolDescriptor`
```ts
type ToolDescriptor = {
  id: string;             // instance + frame + name + definition version — opaque, do not parse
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
  annotationsUnknown?: true;  // the browser gave none and may have dropped the page's (Chrome 162+, P47)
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
- **`id`** = random 128-bit instance namespace + slot + version. A fresh consumer rejects earlier IDs. `onToolsChange` reports new slots in `added`, vanished slots in `removed`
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
- `src/core/native.ts` hides which native API is in use (P48, P49). Below, `getTools()`, `executeTool()` and `toolchange`
  stand for either. With `ToolSource` there is one source per window; the frame tree is walked at every read, on `load`
  and once a second while the page has frames, because a frame nested in another document appears without an event.
  A source without tools never fires, so the first read waits up to 100 ms for each.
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
  the string annotations of Chrome 162+ map to our boolean hints (S14);
  `null` and an `AbortError` we did not cause → `navigated` (P31); 157's `UnknownError` → `tool-failed` (P33).
- Listeners use `addEventListener` only — never `ontoolchange = …`, which would replace the page's or another
  consumer's handler.
- Idempotent under repeated injection: one shared instance per frame (global marker). A compatible second `createWebMCP()`
  reuses it and reports `multiple-instances`, naming any options that were ignored. `destroy()` ends the shared instance for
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
`Symbol.for('webmcp-consumer.instance')`, which holds a marker version (`v: 2`, a mismatch is `protocol-mismatch`)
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
  snapshots and triggers `onStateChange`. Issue-only removals also use a `ready` snapshot. Closure clears tools. A channel that closes before any answer (a Port to a tab without the content script) is
  `no-receiver` at once. A call with a finite timeout that gets no result within `timeoutMs + channelTimeoutMs`
  ends with `channel-timeout`.
- A message with our `ns` and another `v` ends the remote with `protocol-mismatch`; the page side answers it
  with `mismatch`.
- `exposeWebMCP` raises no issues itself, so the IIFE carries no `/rpc` hints; it reports calls in flight as
  `navigated` from its own `pagehide` listener, whatever the order of listeners.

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
- There is no prefix option (#39). Clients prefix `name` in copies of the descriptors and convert all tools in one call:
  the result is the same, and names stay unique whatever the prefixes. With one call per list, prefixes such as `t1` and
  `t10` could still give equal names.
- `idByName` has no prototype, so a made-up name such as `constructor` finds nothing.
- A missing `inputSchema`, or one whose root is not an object schema, becomes `{ type: 'object', properties: {} }`.
  Malformed `properties` and `required` are dropped. One bad schema would otherwise fail the whole request.
- "No combinators": the Anthropic API answers `oneOf`, `anyOf` or `allOf` at the root with a 400, which its docs do not
  mention (seen in public bug reports). For `'anthropic'` and `'openai'`, these, `not` and `enum` move from the root to
  the description as text. Not tested against the live APIs; nested ones stay.
- `strict: false` is explicit: the Responses API otherwise tries to turn the page's schema into a strict one.
- `'mcp'` leaves `outputSchema` out: a server that declares one must return matching `structuredContent`.

**`needsConfirmation(tool, { allow }?)`** → boolean (P37): `consequentialHint` or `annotationsUnknown` (P47) → always `true`; `readOnlyHint` → `false`;
otherwise `true` unless `allow(tool)` returns `true`.

**`truncate(result, maxChars = 8000)`** → string, **`spotlight(result, { mode: 'marker' | 'base64' })`** →
`{ text, instruction }` (P38). Both take a `ToolResult` or a string. The text is `raw` for a success and a short English
sentence for `navigated` and `error`.
- A cut text ends with `[truncated: N characters in total]`, which counts towards `maxChars`.
- A cut text of a success with `data.isError === true` starts with `The tool reported an error.`, which also counts
  (P45). A cut would otherwise remove the flag, usually the last field. Short texts still have it and stay as they are.
- `marker` puts the text between markers with a random id per call; `base64` encodes it as UTF-8 Base64.
- `instruction` is constant per mode, so it can sit in the system prompt without breaking a prompt cache. It is
  separate from `text` because models are taught to distrust instructions inside tool results
  ([Anthropic, prompt injections](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks)).
- There is no option for only the text of an MCP-style result (#40), just a README recipe. `content` is often a summary
  of `structuredContent`, so whether the text is enough depends on the tool, which the client knows and we do not.

## `/validate` — input against `inputSchema` (since 0.2.0)

```ts
import { checkInput, validateInput } from 'webmcp-consumer/validate';

const issue = validateInput(tool, input);   // WebMCPIssue | null
const check = checkInput(tool, input);      // InputCheck: valid | invalid + issue | unchecked + reason
```
The browser does not do this check (S13). Optional peer dependency: `@cfworker/json-schema`, an interpreting validator
without `eval` or `new Function` (D6). The core never imports `/validate` (a Biome rule), and it is not in the IIFE.

- One `invalid-input` issue whose `message` lists every problem, one per line, as `- <JSON pointer>: <problem>` (P40). It
  is capped at 10 problems of 300 characters: it usually goes back to a model, and an `enum` can be huge.
- `null` also means "nothing to check against": no `inputSchema`, or a schema the validator cannot process (an unresolved
  or endless `$ref`, an invalid `pattern`). That is the page's mistake, not the input's (P41).
- `checkInput()` shows that case as `unchecked`, with the reason `no-schema` or `broken-schema` and the validator's error
  as a short `cause` (P46). `validateInput()` is the same check without that information.
- Nothing is reported from the working parts of a broken schema. Replacing the broken part with `true` rejects right
  input when it sits under `not`, `oneOf`, `if` or next to `unevaluatedProperties: false`.
- A malformed schema that the validator can still read, e.g. `type: 'strin'`, counts as a schema: it rejects the input.
- The check runs on the JSON the tool would get: `undefined` values are dropped, a `Date` becomes a string, and a missing
  input is `{}`. Primitives and values that are not JSON give `invalid-input`, also without a schema.
- The draft comes from `$schema` (4, 6 and 7, 2019-09, 2020-12); 2020-12 without one.
- Known `format` values are checked. Others are ignored, also the regular expressions Chrome writes there for some form
  fields: such a value can still end in `invalid-input` from `execute()`.
- `pattern` comes from the page and runs where `validateInput()` is called, so a hostile page can slow that context down.

### Isolating validation

A small schema can repeat the same reference under each branch of `allOf`. The amount of validation work can
double at each level even when the schema grows linearly. A depth or byte limit alone cannot bound the runtime.
The optional validator runs synchronously. A timer on its own thread cannot interrupt a slow pattern or traversal.

For a side panel, bundle the worker as a local module with the optional peer included. Use a separate worker per
check when a hard stop matters. Limit the amount of data sent to it because cloning also takes time.

```js
// validation-worker.js
import { validateInput } from 'webmcp-consumer/validate';

self.onmessage = ({ data }) => {
  self.postMessage(validateInput(data.tool, data.input));
};
```

```js
// In the extension page. Adjust the URL for your bundler.
async function validateInWorker(tool, input, timeoutMs = 2000) {
  const worker = new Worker(new URL('./validation-worker.js', import.meta.url), { type: 'module' });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Validation timed out')), timeoutMs);
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = () => reject(new Error('Worker failed'));
      worker.onmessageerror = () => reject(new Error('Unreadable worker response'));
      worker.postMessage({ tool, input });
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
```

Treat rejection as an incomplete check. Even a resolved `null` can mean a missing or unusable schema;
post the result of `checkInput()` instead to see that.
Do not use it as authorization. The application decides whether to proceed.
Run `node scripts/validation-cost.ts` after building to measure repeated references in a disposable Node worker.
The parent stops the experiment after 500 ms per fixture or at depth 24.

## Tests
- Unit (vitest + a fake `document.modelContext` and a fake `ToolSource`): diff, debounce, compat, error mapping, rpc.
- E2E (Playwright + Chrome for Testing stable and beta, with WebMCP enabled): test pages — imperative, declarative,
  same/cross-origin iframes, navigation, registration bursts. The core is testable **without an extension**
  (`page.addScriptTag` with the IIFE).
- The demo extension in `examples/` serves as an integration test, not a product.
