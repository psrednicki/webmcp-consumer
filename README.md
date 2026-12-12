# webmcp-consumer

Use the [WebMCP](https://github.com/webmachinelearning/webmcp) tools a web page already exposes: detect support,
list the tools, follow changes, and run them with a timeout and cancellation. Every result is plain JSON, and every
problem comes back as an issue with a code and a hint that says what to fix.

Made for browser-extension authors. Inject the library into the page however you like, or let `/tabs` do it; the manifest,
UI and the model loop stay yours.

- Never registers tools: it only reads and runs the ones the page exposes.
- No UI, no framework, no runtime dependencies in the core.
- The core never touches `chrome.*`: it runs in a content script, the page itself, an iframe or Playwright.
- Optional subpaths: `webmcp-consumer/tabs` (for Chrome extensions: list and run the tools of any tab by its id, also an
  inactive one), `webmcp-consumer/rpc` (use the tools over a channel you provide), `webmcp-consumer/extension` (read-only
  diagnostics for your manifest and the tab) and `webmcp-consumer/utils` (tool definitions for model APIs, confirmation
  rule, safe result text).

> **Status:** 0.x, not yet published to npm. WebMCP is still experimental in Chrome, and the API can change until it
> ships without a flag or origin trial.

## Requirements

- Chrome 157 or newer, with WebMCP turned on: `chrome://flags/#enable-webmcp-testing` (command line:
  `--enable-features=WebMCP`), or a page with an origin-trial token: your users then need no flag. Read
  [when your content script may run](#when-your-content-script-may-run) first.
- A secure context: `https://` or `localhost`.
- TypeScript 5.0 or newer if you use the types. The package is ESM only, plus an IIFE build for `executeScript`.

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
- `execute(idOrName, input, options)` returns `{ result, cancel }`. `result` never rejects: it resolves to
  `success` (`data` is the parsed result, `raw` the string the browser returned), `navigated`, or `error`
  (an issue plus `retriable`).
- A tool `id` includes the frame, the name and a definition version. Running a stale `id` gives `not-found` instead of
  silently running a tool whose definition changed. Running by `name` uses the current definition.
- Treat what the page returns as untrusted input, especially when `untrustedContentHint` is set, and ask the user
  before running tools with `consequentialHint`.

## Integration recipes

For a Chrome extension, start with [`webmcp-consumer/tabs`](#any-tab-by-its-id-tabs): it injects the library, talks to it
and handles inactive tabs for you. The other recipes show the parts, for when you want your own injection or messaging, or
do not build an extension.

### Any tab, by its id (`/tabs`)

Copy `node_modules/webmcp-consumer/dist/webmcp-consumer.iife.js` into the root of your extension and request `scripting` and
`activeTab`. Then, in the service worker or side panel:

```js
import { executeTabTool, listTabTools } from 'webmcp-consumer/tabs';

const { target, support, tools } = await listTabTools(tabId); // active or not, also a tab opened before the install
if (!support.supported) console.warn(support.issue.hint);
const outcome = await executeTabTool(target, 'search', { query: 'shoes' }).result;
```

This is the approach to start with. The others, for other needs:

| You want to… | Use | Trade-off |
|---|---|---|
| run one tool or read the list now; go through many tabs | `listTabTools()`, `executeTabTool()` | no updates: list again |
| keep a panel in sync with a tab, through reloads | `connectTab()` | needs a page of yours that stays open |
| keep a service worker up to date about some tabs: a badge, an agent | `watchTab()`, `keepWatching()`, `onTabTools()` | `storage` permission; ends when the tab closes |
| know about tools without a click; "always on this site" | `enableSite()`, `onTabTools()` | the user allows each site |
| use a page that is not open | `withBackgroundTab()` | a host permission; a tab opens and closes |
| run on sites you know in advance | the ready-made `webmcp-consumer.content.js` in the manifest | an install warning for those sites |
| run tools that need a visible page, or wake a frozen tab | `debugTab()` | the `debugger` permission, its warning and a bar on screen |

You pay only for what you use: each approach also has its own entry, from 1 kB to 8 kB, e.g. `webmcp-consumer/tabs/one-shot`
(4 kB). [docs/09](docs/09-injection-approaches.md#only-what-you-use) lists them.

[docs/09](docs/09-injection-approaches.md) compares them in detail, with permissions and what happens in inactive tabs, and
[`examples/on-demand-extension`](examples/on-demand-extension/README.md) shows all of them at work.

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

Needs `"permissions": ["scripting"]` and host access (`host_permissions` or `activeTab`). The tab does not have to be
active:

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

Injecting twice is safe: a second `createWebMCP()` in the same frame returns the existing instance and reports
`multiple-instances`.

`result` is `null` when the page navigated before the function was done. Check `tab.frozen` and `tab.discarded` before you
inject into an inactive tab: in a frozen one the call stays pending and runs later, when the user opens the tab. Chrome
also drops object properties that are `null` from `args`: pass JSON text. [`/tabs`](#any-tab-by-its-id-tabs) handles all
of this.

### Registered at runtime with `chrome.scripting.registerContentScripts`

```js
await chrome.scripting.registerContentScripts([
  { id: 'webmcp', matches: ['https://shop.example/*'], js: ['webmcp-consumer.iife.js', 'content.js'] },
]);
```

Content scripts, static or registered, do not run in tabs that were already open: those need a reload or
`executeScript`. `diagnoseTab()` reports this as `library-not-loaded`. Chrome removes registered scripts when your extension
updates: register them again on `chrome.runtime.onInstalled`.

### Frames: `scope: 'all'` or `scope: 'local'`

- **Top frame only, `scope: 'all'` (default):** one instance in the top frame sees the tools of every same-origin
  frame and can run them. Tools from other frames have `local: false`.
- **Every frame, `scope: 'local'`:** with `"all_frames": true`, each frame lists only its own tools. Use this when you
  address frames yourself (for example by `frameId`).

Cross-origin frames stay hidden unless the frame allows it (`allow="tools"`), the page lists your origin in
`exposedTo`, and you pass `fromOrigins`:

```js
const webmcp = createWebMCP({ fromOrigins: ['https://widget.example'] });
```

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
`no-receiver`; if the port closes, `channel-closed`, and `tools` keeps the last list it got.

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

Here `connect(tabId)` is your function with the side-panel code above. The [example](examples/minimal-extension/README.md) does
all of this.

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
    if (!tool) return `There is no tool named ${name}.`;
    if (needsConfirmation(tool) && !(await askUser(tool, input))) return 'The user declined this call.';
    const result = await webmcp.execute(tool.id, input).result;
    return spotlight(truncate(result), { mode: 'marker' }).text;
  }

  for (let round = 0; round < 20; round++) {
    const response = await anthropic.messages.create({
      model: 'claude-opus-5-5',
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
      results.push({ type: 'tool_result', tool_use_id: block.id, content: await run(block) });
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
- Names and ids belong to one list. After a navigation or a tool change, old ids give `not-found`; build new
  definitions for the next conversation.
- `needsConfirmation(tool, { allow })` is `false` for `readOnlyHint` tools and for those your `allow(tool)` accepts
  (for example "always allow on this site"). Tools with `consequentialHint` always need a confirmation. These hints come
  from the page, so a hostile page can lie.
- `truncate(result, maxChars = 8000)` and `spotlight(result, { mode })` take a result or a string. Truncate first.
  `spotlight` returns the marked `text` for the tool result and an `instruction` for the system prompt. It lowers the
  risk of prompt injection; it does not remove it.

## Examples

[`examples/minimal-extension`](examples/minimal-extension/README.md): a content script with `createWebMCP()` and
`exposeWebMCP()`, and a side panel that lists the tools, runs them and calls `diagnoseTab()`. Its README gets it
running in a few minutes.

[`examples/on-demand-extension`](examples/on-demand-extension/README.md): no content script in the manifest. Uses `/tabs` to
run tools in any tab by its id, also inactive ones, with every approach side by side.

## Issue codes

Every issue is `{ code, severity, message, hint, docs?, cause? }`. The full catalog with hints is in
[docs/06-errors-and-diagnostics.md](docs/06-errors-and-diagnostics.md).

| Code | Raised by | Means |
|---|---|---|
| `wrong-context` | core | No page here (service worker, side panel, popup). Use a content script or `/rpc`. |
| `insecure-context` | core | The page is not `https` or `localhost`. |
| `legacy-api` | core | Only the old `navigator.modelContext` (or a page polyfill) exists. |
| `browser-unsupported` | core | Not Chrome 157 or newer. |
| `api-disabled` | core | WebMCP is off: flag or origin trial missing. |
| `permissions-policy` | core, execute | The page or frame blocks WebMCP (`Permissions-Policy: tools`). |
| `invalid-option` | core | A `createWebMCP()` option is invalid, e.g. a non-https `fromOrigins` entry. |
| `no-tools` | core | The page exposes no tools (yet). Info. |
| `cross-origin-hidden` | core | Cross-origin frames exist and their tools are hidden. Info. |
| `multiple-instances` | core | `createWebMCP()` ran twice in one frame; the first instance is reused. |
| `not-found` | execute | The tool is gone or its definition changed. Refresh the list. |
| `ambiguous-name` | execute | Several frames have a tool with this name. Run it by `id`. |
| `invalid-input` | execute | The input is not a plain JSON object or array, or a form tool refused a value. The tool did not run. |
| `tool-failed` | execute | The page's tool threw. Chrome logs its error in the page's console. |
| `timeout` | execute | No answer within `timeoutMs`. The tool may still have run. |
| `cancelled` | execute | `cancel()` or your `signal`. |
| `invalid-state` | execute | The document is not active (e.g. in the back/forward cache). Retriable. |
| `opaque-origin` | execute | Tools of a sandboxed frame cannot run. |
| `unknown-error` | execute | Anything else. See `cause`. |
| `no-receiver` | `/rpc` | Nothing serves the instance on the other side: no content script in the tab. |
| `channel-timeout` | `/rpc` | The other side stopped answering. |
| `channel-closed` | `/rpc` | The channel closed (navigation, tab closed, extension reloaded). |
| `result-not-sent` | `/rpc` | The tool ran, but its result is too large for the channel (64 MiB for a `Port`). |
| `protocol-mismatch` | `/rpc` | Different library versions on the two sides. Rebuild. |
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
| `tab-discarded` | `/extension` | Chrome unloaded the tab. Reload it first. |
| `tab-frozen` | `/extension` | Chrome froze the background tab. Nothing runs until it wakes up. |
| `page-changed` | `/extension` | The document you target was replaced by a navigation. |
| `library-file-missing` | `/tabs` | The file to inject is not in your extension. |
| `debugger-busy` | `/tabs` | The tab already has a `chrome.debugger` session. |

## FAQ

**Does it work under the MV3 content security policy?** Yes. The library uses no `eval` or `new Function`.

**Can I validate input with Ajv?** Not in an MV3 extension: Ajv compiles schemas with `new Function`, which the CSP
blocks. The browser does not validate input against `inputSchema` either. Input validation with a CSP-safe validator
is planned for 0.2.0 (`webmcp-consumer/validate`).

**Why does a tool name appear twice?** Names are unique only within one document. With `scope: 'all'` you also see
the tools of same-origin frames; run such tools by `id`, or use `scope: 'local'`. For a model, `toToolDefinitions()`
gives each one its own name.

**What happens when a tool navigates the page?** The call resolves with `status: 'navigated'`. The tool may have
run; the page's tools are gone with the old document, so refresh the list (a new content script runs on the new
page). Over `/rpc`, the port closes too.

**Why are cross-origin iframe tools missing?** The frame needs `allow="tools"`, the page must list your origin in
`exposedTo`, and you must pass `fromOrigins`. Without all three, Chrome hides them silently; the library reports
`cross-origin-hidden`.

**Does it support MCP-B or other polyfills?** No. It uses only the native `document.modelContext` API.

## Documentation

| Document | Contents |
|---|---|
| [docs/01-webmcp-api.md](docs/01-webmcp-api.md) | WebMCP: page and consumer API, events, errors, Chrome version matrix |
| [docs/02-chrome-extension-platform.md](docs/02-chrome-extension-platform.md) | Notes for integrators (MV3: scripting, activeTab, tabs, CSP, service worker, testing) |
| [docs/03-landscape.md](docs/03-landscape.md) | Existing solutions and the niche |
| [docs/04-architecture.md](docs/04-architecture.md) | Scope, API, tool ids, the optional subpaths |
| [docs/05-decisions-and-questions.md](docs/05-decisions-and-questions.md) | Decisions, spikes, roadmap |
| [docs/06-errors-and-diagnostics.md](docs/06-errors-and-diagnostics.md) | Issue catalog with hints, `diagnoseTab`, `explainChromeError` |
| [docs/07-types.md](docs/07-types.md) | Public types and how they relate to `webmcp-types` |
| [docs/08-implementation-plan.md](docs/08-implementation-plan.md) | Implementation plan |
| [docs/09-injection-approaches.md](docs/09-injection-approaches.md) | Choose how to reach a tab: the approaches of `/tabs`, their trade-offs and permissions |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
