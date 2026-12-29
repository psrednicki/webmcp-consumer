# webmcp-consumer

[![npm](https://img.shields.io/npm/v/webmcp-consumer)](https://www.npmjs.com/package/webmcp-consumer)
[![CI](https://github.com/psrednicki/webmcp-consumer/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/psrednicki/webmcp-consumer/actions/workflows/ci.yml)
[![core size](https://img.shields.io/bundlejs/size/webmcp-consumer?label=core%20min%2Bgzip)](https://bundlejs.com/?q=webmcp-consumer)
[![license](https://img.shields.io/npm/l/webmcp-consumer)](LICENSE)

Use the [WebMCP](https://github.com/webmachinelearning/webmcp) tools a web page already exposes: detect support,
list the tools, follow changes, and run them with a timeout and cancellation. Every result is plain JSON, and every
problem comes back as an issue with a code and a hint that says what to fix.

Made for browser-extension authors. You inject the library into the page however you like; the manifest,
permissions, messaging, UI and the model loop stay yours.

- Never registers tools: it only reads and runs the ones the page exposes.
- No UI, no framework, no runtime dependencies in the core.
- The core never touches `chrome.*`: it runs in a content script, the page itself, an iframe or Playwright.
- Optional subpaths: `webmcp-consumer/rpc` (use the tools from a side panel or service worker over a channel you
  provide), `webmcp-consumer/extension` (read-only diagnostics for your manifest and the tab),
  `webmcp-consumer/utils` (tool definitions for model APIs, confirmation rule, safe result text) and
  `webmcp-consumer/validate` (input checks against `inputSchema`).

> **Status:** 0.x. WebMCP is still experimental in Chrome, and the API of this library can change until WebMCP ships
> without a flag or origin trial.

## Requirements

- Chrome 157 or newer, with WebMCP turned on: `chrome://flags/#enable-webmcp-testing` (command line:
  `--enable-features=WebMCP`), or a page with an origin-trial token: your users then need no flag. Read
  [when your content script may run](#when-your-content-script-may-run) first.
- Chrome 162 and newer also have [a new WebMCP API](#the-new-api-of-chrome-162), which Google plans to turn on for
  everyone. The library uses it when `document.modelContext` is missing.
- A secure context: `https://` or `localhost`.
- TypeScript 5.0 or newer if you use the types. They do not type `document.modelContext`: install `webmcp-types` for
  that. The package is ESM only, plus an IIFE build for `executeScript`.

## Install

```sh
npm install webmcp-consumer
```

## Quick start

In a content script (or any page script):

```ts
import { createWebMCP } from 'webmcp-consumer';

const webmcp = createWebMCP();
await webmcp.ready;

if (!webmcp.support.supported) console.warn(webmcp.support.issue.hint);

console.log(webmcp.tools.map((tool) => tool.name));
webmcp.onToolsChange(({ tools, added, removed }) => console.log(tools.length, added, removed));

const { result } = webmcp.execute('search', { query: 'shoes' }, { timeoutMs: 30_000 });
const outcome = await result;
if (outcome.status === 'success') console.log(outcome.data);
else if (outcome.status === 'navigated') console.log('The page navigated; refresh the list.');
else console.warn(outcome.error.code, outcome.error.hint);
```

- `tools` are frozen plain objects (`ToolDescriptor`): `id`, `name`, `title`, `description`, `inputSchema`,
  `annotations` (`readOnlyHint`, `untrustedContentHint`, `consequentialHint`, `debugging`), `origin`, `local`.
- Chrome 162 and newer drop the annotations of tools registered with `document.modelContext`. Such a tool has
  `annotationsUnknown: true` and all its hints are `false`, also for a tool the page marked as consequential. Ask the
  user before running it; `needsConfirmation()` always does.
- `execute(idOrName, input, options)` returns `{ result, cancel }`. `result` never rejects: it resolves to
  `success` (`data` is the parsed result, `raw` the string the browser returned), `navigated`, or `error`
  (an issue plus `execution` and `retriable`).
- `success` means that the call completed, not that the tool did what you asked. A tool can report its own failure in
  the result. WebMCP defines no field for it: common shapes are `{ error: '…' }` and the MCP style
  `{ content: […], isError: true }`. Check `outcome.data?.isError === true` if your tools use that one.
- A tool `id` includes a random consumer namespace, the frame, the name and a definition version. Running a stale `id` gives `not-found` instead of
  silently running a tool whose definition changed. Running by `name` uses the current definition.
- Treat what the page returns as untrusted input, especially when `untrustedContentHint` is set, and ask the user
  before running tools with `consequentialHint`.

## Upgrading from 0.2 to 0.3

1. Update both the page script and the RPC client. Reload open pages and discard saved IDs.
   A 0.2 page still generates the old IDs. A 0.3 remote treats errors from older peers without execution
   information as `unknown` and sets `retriable` to false.
2. Update typed consumer mocks with `onStateChange(listener)` and error fixtures with `error.execution`.
   If you display the last tool list after disconnect, save it separately and disable its actions.
3. Handle `tab-url-unavailable` in extension diagnostics. A hidden URL alone cannot establish missing permissions.
4. Review automatic retries. A `channel-timeout` after dispatch now has `retriable: false`.

Try the [two-shop checkout example](https://github.com/psrednicki/webmcp-consumer/blob/master/examples/minimal-extension/README.md#try-a-checkout-in-two-local-shops)
to check cancellation and navigation locally without placing real orders.

## Approvals and consecutive calls

Keep the original consumer, tool ID and input together while waiting for approval. Cancel pending approvals on
disconnect. Recheck the ID before a dependent call and execute by ID. Falling back to a name can select a different tool.

IDs are opaque strings. A new page-side instance gets fresh IDs, even on the same URL. Reconnecting to the same
instance preserves IDs, including when a cached document survives. The same definition in a surviving frame can
keep its ID across identical re-registrations. An ID cannot attest to the page's code or detect every iframe navigation.

A successful result tells you what the tool returned. The page can navigate or change its tools later.
After `navigated`, pause dependent calls and check the target again. A child frame may have navigated while the
parent remains available. Rebuild model definitions from the current list after changes. A quiet interval cannot
guarantee that a page is finished updating.

On errors, `error.execution === 'not-started'` rules out execution. With `'unknown'` or `navigated`, check the
actual outcome before retrying. Cancellation cannot undo side effects. See the [retry table](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/06-errors-and-diagnostics.md#execution-certainty).

## Integration recipes

### Static content script

Load the IIFE build (global `WebMCPConsumer`) before your script, and create the instance when the page loads:

```json
{
  "minimum_chrome_version": "157",
  "content_scripts": [
    {
      "matches": ["https://shop.example/*"],
      "js": ["webmcp-consumer.iife.js", "content.js"]
    }
  ]
}
```

```js
// content.js
const webmcp = WebMCPConsumer.createWebMCP();
```

Copy `node_modules/webmcp-consumer/dist/webmcp-consumer.iife.js` into your extension, or bundle the ESM entry into
your content script instead.

### When your content script may run

Keep `run_at` at its default, `document_idle`, or use `document_end`. This goes for **every** content script your
extension runs on the page, not just the one with this library.

Pages usually carry their origin-trial token in a `<meta>` tag. If one of your scripts touches `document` at
`document_start`, before Chrome has read that tag, WebMCP stays hidden from all your content scripts until the page
reloads. With the Chrome flag on, everything looks fine, so you may see this only when users report it. `diagnoseTab()`
reports it as `content-script-too-early`.

### On demand with `chrome.scripting.executeScript`

Needs `"permissions": ["scripting"]` and host access (`host_permissions` or `activeTab`):

```js
await chrome.scripting.executeScript({ target: { tabId }, files: ['webmcp-consumer.iife.js'] });
const [{ result }] = await chrome.scripting.executeScript({
  target: { tabId },
  func: async () => {
    const webmcp = WebMCPConsumer.createWebMCP();
    await webmcp.ready;
    return webmcp.tools;
  },
});
```

A second `createWebMCP()` in the same frame reuses a compatible instance and reports a `multiple-instances`
warning. With an incompatible marker, the new consumer reports the same code as an error and
`support.supported` is false. Reload the page with one library version.
Guard your own listeners against repeated injection. See [on demand with `/rpc`](#on-demand-with-rpc).

### Registered at runtime with `chrome.scripting.registerContentScripts`

```js
await chrome.scripting.registerContentScripts([
  { id: 'webmcp', matches: ['https://shop.example/*'], js: ['webmcp-consumer.iife.js', 'content.js'] },
]);
```

Content scripts, static or registered, do not run in tabs that were already open: those need a reload or
`executeScript`. `diagnoseTab()` reports this as `library-not-loaded`.

### Frames: `scope: 'all'` or `scope: 'local'`

- **Top frame only, `scope: 'all'` (default):** one instance in the top frame sees the tools of every same-origin
  frame and can run them. Tools from other frames have `local: false`.
- **Every frame, `scope: 'local'`:** with `"all_frames": true`, each frame lists only its own tools. Use this when you
  address frames yourself (for example by `frameId`).

Cross-origin frames stay hidden unless the page lists your origin in `exposedTo` (`exposedToOrigins` in the new API)
and you pass `fromOrigins`. Before Chrome 162 the iframe also needs `allow="tools"`:

```js
const webmcp = createWebMCP({ fromOrigins: ['https://widget.example'] });
```

### The new API of Chrome 162

Pages register tools with `window.toolManager`, and the library lists them with `ToolSource`. Your code stays the same.
When a page has both APIs, the library uses `document.modelContext`, which lists the tools of both. With the new API
alone, Chrome limits what the library can do:

- Form tools are not listed.
- Tools in iframes inside a shadow root are not listed. Inject the library into those frames.
- `onActivity` never fires. It is deprecated.
- `getNativeTool(id)` returns a tool you run with `tool.execute(input)`.
- The `cause.message` of a `tool-failed` error is text written by the page. Treat it as untrusted.

Tools that a page registers without `naturalLanguageProperties` are meant for its own code, so they are not listed.

### From a side panel, popup or service worker (`/rpc`)

WebMCP only exists in pages. Serve the instance from the content script and use it elsewhere through any channel
with `send`, `onMessage` and optionally `onClose`, for example a `chrome.runtime.Port`:

```js
const portChannel = (port) => ({
  send: (msg) => port.postMessage(msg),
  onMessage(cb) {
    port.onMessage.addListener(cb);
    return () => port.onMessage.removeListener(cb);
  },
  onClose(cb) {
    port.onDisconnect.addListener(cb);
    return () => port.onDisconnect.removeListener(cb);
  },
});

// content script (IIFE): the build includes exposeWebMCP
const webmcp = WebMCPConsumer.createWebMCP();
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'webmcp') WebMCPConsumer.exposeWebMCP(webmcp, portChannel(port));
});
```

```js
// side panel
import { createRemoteWebMCP } from 'webmcp-consumer/rpc';

const port = chrome.tabs.connect(tabId, { name: 'webmcp', frameId: 0 });
const remote = createRemoteWebMCP(portChannel(port));
await remote.ready;
const outcome = await remote.execute('search', { query: 'shoes' }).result;
```

The remote instance has the same API as `createWebMCP()` except `getNativeTool()`. If nothing answers, it reports
`no-receiver`; if the port closes, `channel-closed`, and clears the tool list.

Subscribe before awaiting readiness to catch late recovery, including recovery with an empty list.

```js
const update = () => render(remote.support, remote.tools, remote.issues);
const unsubscribe = remote.onStateChange(update);
await remote.ready;
// Call unsubscribe() when the view goes away.
```

`ready` resolves once, even on handshake timeout. The listener runs on initial readiness and subsequent changes to
support, tools or issues. It also runs on shutdown. Subscribing to an existing instance has no immediate replay,
so call `update()` once yourself in that case. Destroying a consumer clears tools and sets support to false with
`cancelled`. A timeout can recover on the same open channel. Calls already settled stay settled.

A remote does not reconnect by itself. When the page reloads or navigates, or goes into the back/forward cache, Chrome
closes the port. Let the content script announce itself, and create a new port and remote each time it does:

```js
// content script
const announce = () => chrome.runtime.sendMessage({ type: 'webmcp-ready' }).catch(() => {});
announce();
// A page restored by back or forward does not run the content script again.
addEventListener('pageshow', (event) => {
  if (event.persisted) announce();
});
```

```js
// side panel
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === 'webmcp-ready' && sender.tab?.id === tabId && sender.frameId === 0) connect(tabId);
});
```

Here `connect(tabId)` is your function with the side-panel code above. The [example](https://github.com/psrednicki/webmcp-consumer/blob/master/examples/minimal-extension/README.md) does
all of this.

### On demand with `/rpc`

The library never injects itself, so nothing has to run on a page until you need it. Leave `content_scripts` out of the
manifest, and inject just before you connect, from a service worker, side panel or popup. The permissions are the same as
for [`executeScript`](#on-demand-with-chromescriptingexecutescript).

```js
// content.js
if (!globalThis.webmcpServed) {
  globalThis.webmcpServed = true;
  const webmcp = WebMCPConsumer.createWebMCP();
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'webmcp') WebMCPConsumer.exposeWebMCP(webmcp, portChannel(port)); // portChannel: see above
  });
}
```

```js
// service worker, side panel or popup
import { createRemoteWebMCP } from 'webmcp-consumer/rpc';

async function connect(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['webmcp-consumer.iife.js', 'content.js'],
  });
  const port = chrome.tabs.connect(tabId, { name: 'webmcp', frameId: 0 });
  const remote = createRemoteWebMCP(portChannel(port));
  await remote.ready;
  return remote;
}
```

- **Keep the guard.** Every injection runs `content.js` again. Without the guard, each run adds another `onConnect`
  listener, all of them serve the same port, and one `execute()` runs the tool several times. Put `portChannel` inside
  the guard too: a top-level `const` cannot be declared twice.
- **Connect again after a reload or navigation.** The injected script is gone with the old page, so call
  `connect(tabId)` again. With the guard, calling it on a page that already has the script is safe.
- **Prefer a side panel for long calls.** Chrome stops a service worker after 30 seconds without events, even with an
  open port. The port then closes and calls in flight are cancelled.
- Before the first injection, `diagnoseTab()` reports `library-not-loaded`. That is expected here.

### Diagnostics (`/extension`)

```js
import { diagnoseTab, explainChromeError } from 'webmcp-consumer/extension';

const report = await diagnoseTab(tabId); // { ok, issues, url, chromeVersion }
for (const issue of report.issues) console.warn(issue.code, issue.hint);

try {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['webmcp-consumer.iife.js'] });
} catch (error) {
  console.warn(explainChromeError(error).hint);
}
```

`diagnoseTab()` reads your manifest, the tab and your permissions, and probes the tab for the library. It only reads:
it never changes permissions or injects your scripts. The hints quote the manifest entry to add.

## Use the tools with a model (`/utils`)

`webmcp-consumer/utils` has pure helpers for your own model loop. It has no SDK inside and runs anywhere, also in a
side panel with the tools of a remote instance. A loop with the Anthropic SDK:

```js
import { needsConfirmation, spotlight, toToolDefinitions, truncate } from 'webmcp-consumer/utils';

// `webmcp` comes from createWebMCP() or createRemoteWebMCP(); `anthropic` and `askUser` are yours.
async function ask(question) {
  const tools = webmcp.tools;
  const { definitions, idByName } = toToolDefinitions(tools, 'anthropic');
  const { instruction } = spotlight('', { mode: 'marker' }); // the same for every result
  const messages = [{ role: 'user', content: question }];

  async function run({ name, input }) {
    const tool = tools.find((t) => t.id === idByName[name]);
    if (!tool) return { content: `There is no tool named ${name}.`, is_error: true };
    if (needsConfirmation(tool) && !(await askUser(tool, input))) {
      return { content: 'The user declined this call.' };
    }
    const result = await webmcp.execute(tool.id, input).result;
    // `success` only means that the call completed: a tool can still report a failure in its result.
    const failed = result.status === 'error' || (result.status === 'success' && result.data?.isError === true);
    return { content: spotlight(truncate(result), { mode: 'marker' }).text, is_error: failed };
  }

  for (let round = 0; round < 20; round++) {
    const response = await anthropic.messages.create({
      model: 'claude-opus-5-6',
      max_tokens: 16_000,
      system: instruction,
      tools: definitions,
      messages,
    });
    if (response.stop_reason !== 'tool_use') return response;
    messages.push({ role: 'assistant', content: response.content });
    const results = [];
    for (const block of response.content) {
      if (block.type !== 'tool_use') continue;
      results.push({ type: 'tool_result', tool_use_id: block.id, ...(await run(block)) });
    }
    messages.push({ role: 'user', content: results });
  }
  throw new Error('Too many rounds.');
}
```

- `toToolDefinitions(tools, format)` supports `'anthropic'`, `'openai'` (Responses API), `'mcp'` and a neutral
  `'json-schema'`. It rewrites names the format does not allow (`shop.search` → `shop_search`), gives a repeated name a
  suffix (`search_2`) and fills a missing `inputSchema`. Always run a call by `idByName[name]`: by name, a tool of
  another frame would lose to the local one.
- To offer the tools of several tabs in one request, prefix the names before the call, not after, and convert all tools
  together. The length limit and the suffixes then apply to the final names, and `idByName` has them:

  ```js
  // `tabs` is yours: [{ prefix: 't1_', webmcp }, { prefix: 't2_', webmcp: otherWebmcp }]
  const tools = tabs.flatMap(({ prefix, webmcp }) => webmcp.tools.map((t) => ({ ...t, name: prefix + t.name })));
  const { definitions, idByName } = toToolDefinitions(tools, 'openai');
  ```

  Use these copies only for the definitions. Run a call by its id, on the instance of the tab that has the tool.
- Keep the mapping that accompanied the model request. Refresh definitions for subsequent requests.
- Conversion does not resolve references or guarantee provider acceptance. A missing `$ref` target can invalidate
  a whole request. Inspect the final schema before submitting it, especially when root keywords moved into the
  description. Exclude incompatible tools and their mappings. Keep the original schema for input validation.
- `needsConfirmation(tool, { allow })` is `false` for `readOnlyHint` tools and for those your `allow(tool)` accepts
  (for example "always allow on this site"). Tools with `consequentialHint` always need a confirmation. So do tools
  with `annotationsUnknown`. The hints come from the page, so a hostile page can lie.
- `truncate(result, maxChars = 8000)` and `spotlight(result, { mode })` take a result or a string. Truncate first.
  When `truncate` cuts a result with `isError: true`, the text starts with `The tool reported an error.`, because the cut
  can remove the flag. Other failure shapes, such as `{ error }`, are not recognized.
  `spotlight` returns the marked `text` for the tool result and an `instruction` for the system prompt. It lowers the
  risk of prompt injection; it does not remove it.

### Use only the text of an MCP-style result

Some tools return the same answer twice, as text in `content` and as data in `structuredContent`. `truncate()` works on
the raw JSON, so the copy uses up the limit. If you know that the text of a tool is complete, pass only the text:

```js
/** The text of an MCP-style result, or the result itself when its content is not only text. */
function onlyText(result) {
  const content = result.status === 'success' ? result.data?.content : undefined;
  if (!Array.isArray(content)) return result;
  if (!content.every((block) => block?.type === 'text' && typeof block.text === 'string')) return result;
  const text = content.map((block) => block.text).join('\n');
  if (!text.trim()) return result;
  return result.data.isError === true ? `The tool reported an error.\n${text}` : text;
}

const text = truncate(onlyText(result));
```

Do not use it for every tool. In many results `content` is only a summary, and the model needs the IDs and other fields
that are only in `structuredContent`.

## Check input before a call (`/validate`)

The browser does not check input against the tool's `inputSchema`. `validateInput()` does, and tells the model what to
fix. It needs one more package, an optional peer dependency that works under the MV3 content security policy:

```sh
npm install @cfworker/json-schema
```

```js
import { validateInput } from 'webmcp-consumer/validate';

// in run() of the loop above, before execute()
const issue = validateInput(tool, input);
if (issue) return issue.message;
// The input does not match the tool's `inputSchema`.
// - /query: Instance type "number" is invalid. Expected "string".
```

- It returns an `invalid-input` issue, or `null` when the input matches.
- It also returns `null` when there is nothing to check against: the tool has no `inputSchema`, or the page's schema is
  broken. The page can still refuse the input.
- `checkInput(tool, input)` tells these cases apart. It returns `{ status }`: `valid`, `invalid` with the `issue`, or
  `unchecked` with a `reason`: `no-schema` or `broken-schema` (with the validator's error as `cause`). An unchecked
  input is not a wrong one: let the call through, and log it or ask the user if you need to.
- A broken part of a schema matters only when the input reaches it. Problems in the other parts are then not reported.
- The message and the `cause` can quote the page's schema, so treat them as untrusted text.
- Validation runs synchronously. Repeated references under `allOf` can multiply work even in small schemas.
  Slow patterns and large inputs can also block the caller. For untrusted pages, use a
  [disposable worker](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/04-architecture.md#isolating-validation).

## Example

[`examples/minimal-extension`](https://github.com/psrednicki/webmcp-consumer/blob/master/examples/minimal-extension/README.md): a content script with `createWebMCP()` and
`exposeWebMCP()`, and a side panel that lists the tools, runs them and calls `diagnoseTab()`. Its README gets it
running in a few minutes.

## Issue codes

Every issue is `{ code, severity, message, hint, docs?, cause? }`. The full catalog with hints is in
[docs/06-errors-and-diagnostics.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/06-errors-and-diagnostics.md).

| Code | Raised by | Means |
|---|---|---|
| `wrong-context` | core | No page here (service worker, side panel, popup). Use a content script or `/rpc`. |
| `insecure-context` | core | The page is not `https` or `localhost`. |
| `legacy-api` | core | Only the old `navigator.modelContext` (or a page polyfill) exists. |
| `browser-unsupported` | core | Not Chrome 157 or newer, even if the browser has an older WebMCP API. |
| `api-disabled` | core | WebMCP is off: flag or origin trial missing. |
| `permissions-policy` | core, execute | The page or frame blocks WebMCP (`Permissions-Policy: tools`). |
| `invalid-option` | core | A `createWebMCP()` option is invalid, e.g. a non-https `fromOrigins` entry. |
| `no-tools` | core | The page exposes no tools (yet). Info. |
| `cross-origin-hidden` | core | Cross-origin frames exist and their tools are hidden. Info. |
| `multiple-instances` | core | A warning means reuse. An error means incompatible instances. Reload the page. |
| `not-found` | execute | The tool is gone, changed or belongs to a different consumer. Refresh the list. |
| `ambiguous-name` | execute | Several frames have a tool with this name. Run it by `id`. |
| `invalid-input` | execute, `/validate` | The input is not a plain JSON object or array, a form tool refused a value, or `validateInput()` found a mismatch. The tool did not run. |
| `tool-failed` | execute | The page's tool threw. Chrome logs its error in the page's console. |
| `timeout` | execute | No answer within `timeoutMs`. The tool may still have run. |
| `cancelled` | core, execute, `/rpc` | The caller cancelled the call or destroyed the consumer. |
| `invalid-state` | execute | The document is not active (e.g. in the back/forward cache). Retriable. |
| `opaque-origin` | execute | Tools of a sandboxed frame cannot run. |
| `unknown-error` | execute | Anything else. See `cause`. |
| `no-receiver` | `/rpc` | No handshake response. Check whether the content script is running. |
| `channel-timeout` | `/rpc` | The initial tool list or a call result did not arrive in time. Check `error.execution` before retrying a call. |
| `channel-closed` | `/rpc` | The channel closed (navigation, tab closed, extension reloaded). |
| `result-not-sent` | `/rpc` | The channel refused the result. The tool may have run. |
| `protocol-mismatch` | `/rpc` | Different library versions on the two sides. Rebuild. |
| `tab-url-unavailable` | `/extension` | Chrome hid the URL or the page is still loading. Check site access on a regular web page. |
| `missing-host-permission` | `/extension` | No host permission for the tab's URL. |
| `restricted-url` | `/extension` | Extensions cannot access this page (`chrome://`, the Web Store, the PDF viewer…). |
| `file-access-disabled` | `/extension` | A `file://` tab without "Allow access to file URLs". |
| `missing-permission` | `/extension` | `scripting` is missing from `permissions`. |
| `content-script-not-matching` | `/extension` | No content script matches the tab's URL. |
| `min-chrome-version` | `/extension` | `minimum_chrome_version` is missing or below 157. |
| `host-permission-not-granted` | `/extension` | An optional host permission the user has not granted. |
| `library-not-loaded` | `/extension` | The library is not running in the tab (e.g. the tab was open before install). |
| `content-script-too-early` | `/extension` | The page has WebMCP, but a content script at `document_start` hid it from the extension. |
| `extension-reloaded` | `/extension` | The extension was reloaded; refresh the tab. |
| `tab-closed` | `/extension` | The tab is gone. |

## FAQ

**Does it work under the MV3 content security policy?** Yes. The library uses no `eval` or `new Function`.

**Can I validate input with Ajv?** Not in an MV3 extension: Ajv compiles schemas with `new Function`, which the CSP
blocks. Use [`webmcp-consumer/validate`](#check-input-before-a-call-validate), which has a CSP-safe validator.

**Why does a tool name appear twice?** Names are unique only within one document. With `scope: 'all'` you also see
the tools of same-origin frames; run such tools by `id`, or use `scope: 'local'`. For a model, `toToolDefinitions()`
gives each one its own name.

**What happens when a tool navigates the page?** The call resolves with `status: 'navigated'`. The tool may have
run; the page's tools are gone with the old document, so refresh the list (a new content script runs on the new
page). Over `/rpc`, the port closes too.

**Why are cross-origin iframe tools missing?** The page must list your origin in `exposedTo`
(`exposedToOrigins` in the new API), and you must pass `fromOrigins`. Before Chrome 162 the frame also needs
`allow="tools"`. Otherwise Chrome hides them silently; the library reports `cross-origin-hidden`.

**Does it support MCP-B or other polyfills?** No. It uses only Chrome's native APIs, `document.modelContext` and `ToolSource`.

## Documentation

| Document | Contents |
|---|---|
| [API reference](https://psrednicki.github.io/webmcp-consumer/) | Every export with examples, generated from `master` |
| [docs/01-webmcp-api.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/01-webmcp-api.md) | WebMCP: page and consumer API, events, errors, Chrome version matrix |
| [docs/02-chrome-extension-platform.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/02-chrome-extension-platform.md) | Notes for integrators (MV3: scripting, activeTab, tabs, CSP, service worker, testing) |
| [docs/03-landscape.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/03-landscape.md) | Existing solutions and the niche |
| [docs/04-architecture.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/04-architecture.md) | Scope, API, tool ids, the optional subpaths |
| [docs/05-decisions-and-questions.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/05-decisions-and-questions.md) | Decisions, spikes, roadmap |
| [docs/06-errors-and-diagnostics.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/06-errors-and-diagnostics.md) | Issue catalog with hints, `diagnoseTab`, `explainChromeError` |
| [docs/07-types.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/07-types.md) | Public types and how they relate to `webmcp-types` |
| [docs/08-implementation-plan.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/08-implementation-plan.md) | Implementation plan |
| [docs/09-tool-source-plan.md](https://github.com/psrednicki/webmcp-consumer/blob/master/docs/09-tool-source-plan.md) | The new API of Chrome 162 (`ToolSource`): test results and design |

## Contributing

See [CONTRIBUTING.md](https://github.com/psrednicki/webmcp-consumer/blob/master/CONTRIBUTING.md). Security reports: [SECURITY.md](https://github.com/psrednicki/webmcp-consumer/blob/master/SECURITY.md).

## License

[MIT](LICENSE)
