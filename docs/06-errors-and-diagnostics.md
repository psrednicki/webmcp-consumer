# 06 — Errors and diagnostics

Goal: an integrator **immediately knows what is missing**: in the manifest, in permissions, in the content script,
in the browser, or on the page. Every error has a code, a description, a concrete hint and a docs link.

```ts
type WebMCPIssue = {
  code: IssueCode;              // stable, for handling in code
  severity: 'error' | 'warning' | 'info';
  message: string;              // what happened
  hint: string;                 // exactly what to do (e.g. a manifest snippet)
  docs?: string;                // link to the README section
  cause?: { name: string; message: string };  // the original error (DOMException / chrome.runtime.lastError) as plain JSON
};
```

Rule: the library **never registers tools** (`registerTool` is never called); it only reads and executes them.

Codes form **one `IssueCode` union** for every layer. Hint texts live with the subpath that raises them
(core, `/rpc`, `/extension`), so the core bundle carries only core hints (decision P16). A unit test checks that
every code has exactly one entry and appears in this document.

## Layers

| Layer | Runs in | Checks | Uses `chrome.*`? |
|---|---|---|---|
| **Core** (`createWebMCP().support`, `execute` errors) | page / content script | page environment and WebMCP itself | no |
| **`/extension`** (optional): `diagnoseTab(tabId)`, `explainChromeError(err)` | service worker / side panel / popup | manifest, permissions, presence of the script in the tab | **read-only** (`tabs.get`, `runtime.getManifest`, `permissions.contains`, `extension.isAllowedFileSchemeAccess`, `scripting.executeScript` probe) |

`/extension` configures nothing, owns no messaging and never injects the library. It checks and explains.
The core stays free of `chrome.*`.

## Catalog — core (detected in the page)

Checked in this order. Feature detection comes first: when `document.modelContext` exists, the user agent is not
consulted; it only picks the hint when the API is missing.

| Code | When | Hint |
|---|---|---|
| `wrong-context` | no `document` (service worker) or `location.protocol === 'chrome-extension:'` (side panel, popup) | "WebMCP only works in a page context. Run the library in a content script or use `/rpc`." |
| `insecure-context` | `!isSecureContext` (http) | "WebMCP requires HTTPS or localhost." |
| `legacy-api` | `navigator.modelContext` exists, `document.modelContext` does not | "Found `navigator.modelContext`: an old Chrome API or a page polyfill (e.g. MCP-B in the main world). This library uses only the native `document.modelContext` (Chrome ≥ 157)." |
| `browser-unsupported` | no `document.modelContext`, and not Chromium ≥ 157 (`navigator.userAgentData`) | "Chrome ≥ 157 is required." |
| `api-disabled` | no `document.modelContext` on Chromium ≥ 157 | "Enable `chrome://flags/#enable-webmcp-testing` (command line: `--enable-features=WebMCP`), or the page needs an origin-trial token. With a token, run content scripts at `document_end` or later." |
| `permissions-policy` | `getTools` / `executeTool` reject with `NotAllowedError`, or the `tools` policy is disabled | "The page or frame blocks WebMCP (`Permissions-Policy: tools`). Iframes need `allow=\"tools\"`." |
| `invalid-option` | `getTools` rejects with `SecurityError` (an origin in `fromOrigins` is not potentially trustworthy), or another option is invalid | "Check the `createWebMCP()` options: `fromOrigins` must list https (or localhost) origins." |
| `no-tools` (info) | API works, list empty after `ready`; removed when tools appear | "The page exposes no tools, or is still registering them." |
| `cross-origin-hidden` (info) | the page has cross-origin iframes and `fromOrigins` is empty | "Cross-origin tools need `fromOrigins`, `exposedTo` on the page and `allow=\"tools\"`." |
| `multiple-instances` (warning) | `createWebMCP()` called a second time in the same frame | "The library was injected more than once. Reusing the existing instance; options of the second call were ignored: …" |

## Catalog — execution (`execute`)

`retriable` tells the client whether the same call may succeed if repeated as is.

| Code | Source | Retriable | Hint |
|---|---|---|---|
| `not-found` | `NotFoundError`, unknown name, or a stale `id` (the definition changed) | no | "The tool is gone or its definition changed (unregistered, re-registered or the page reloaded). Refresh the list." |
| `ambiguous-name` | several tools share the name and none of them is local | no | "Several frames expose a tool with this name. Call it by id: …" |
| `invalid-input` | `TypeError` from `executeTool` (the input is not a JSON object or array, P34), `DataError` (a form tool refused the input, e.g. `14:30:00Z` for a time field; on Chrome 157 `UnknownError` → `tool-failed`, P33), or `/validate`. The tool did not run | no | the validation message, or "Pass a plain JSON object or array that matches the tool's `inputSchema`. For a form tool, `format` can be a regular expression the value must match (e.g. `14:30` for a time field)." |
| `tool-failed` | `OperationError`; on Chrome 157 `UnknownError` (P33) | no | "The page's tool threw or returned a non-serializable result. Check the input against the tool's `inputSchema`. Chrome logs the tool's own error in the page's console." |
| `timeout` | our timeout (`timeoutMs`, default 60 000) | no (it may have run, P20) | "The tool did not respond within `timeoutMs`. It may still have run; check before retrying." |
| `cancelled` | `call.cancel()` or the caller's `signal` | no | "The call was cancelled by the caller." |
| `invalid-state` | `InvalidStateError` | yes | "The document is not active (e.g. in the bfcache). Retry when the page is active again." |
| `permissions-policy` | `NotAllowedError` | no | same as in the core table |
| `opaque-origin` | `NotSupportedError` | no | "Tools from an opaque origin (sandboxed iframe) cannot be executed." |
| `unknown-error` | any other rejection | no | "Unexpected error from WebMCP. See `cause` and report it with your Chrome version." |

`navigated` is not an error but a result status: `executeTool` returned `null`, rejected with an `AbortError` we did
not cause (the tool's document navigated or reloaded, spike S3, P31), or this document unloaded (`pagehide`) while the
call was in flight (spike S12). The tool may have run; the client should refresh the list.

## Catalog — `/rpc` (channel supplied by the client)

| Code | When | Retriable | Hint |
|---|---|---|---|
| `no-receiver` | no reply to `connect` within `channelTimeoutMs`, or the channel closed before any reply / Chrome: *"Receiving end does not exist"* | no | "`exposeWebMCP()` is not running on the other side. Usually: no content script in this tab (tab opened before the extension was installed, `matches` does not cover the URL, `run_at` too late)." |
| `channel-timeout` | the other side answered `connect` but sent no tool list in time, or no result arrived within `timeoutMs + channelTimeoutMs` | yes | "The channel is not responding. Check whether the port was closed (navigation, service worker suspended)." |
| `channel-closed` | the channel closed (`Channel.onClose`) while calls were in flight | no | "The other side went away (navigation, tab closed, extension reloaded). The tool may have run; refresh the list before retrying." |
| `result-not-sent` | the channel refused the result of a call (e.g. a `chrome.runtime.Port` message over 64 MiB); the channel stays usable | no | "The result is probably too large: Chrome limits an extension message to 64 MiB. The tool has run, so check before retrying. Ask it for less data, or use the result in the content script." |
| `protocol-mismatch` | a message with another protocol version (`v`) arrived | no | "Different library versions in the content script and the panel. Rebuild the extension." |

## Catalog — `/extension` (`diagnoseTab(tabId)`, `explainChromeError(err)`)

`/extension` runs in the service worker, side panel or popup. It only reads (`tabs.get`, `runtime.getManifest`,
`extension.isAllowedFileSchemeAccess`, `permissions.contains`, and a probe with `scripting.executeScript({ func })`
that reads the library's global marker and whether the page has WebMCP). It never injects the library, requests permissions or sends messages.

`/tabs` reports the same codes for what goes wrong in a tab, plus the last two of this table.

| Code | Severity | When | Hint |
|---|---|---|---|
| `missing-host-permission` | error (warning when only a content script covers the page) | the tab's URL cannot be read, no `host_permissions` / `optional_host_permissions` / `activeTab` covers it, or Chrome says so | "Add a matching `host_permissions` entry to the manifest or use `activeTab`." plus the entry for the tab's origin, e.g. `"host_permissions": ["https://shop.example/*"]` |
| `restricted-url` | error | `chrome://` and other browser schemes, other extensions, the Chrome Web Store, `view-source:`, a path ending in `.pdf` | "Extensions cannot access this page (`chrome://` and other browser pages, other extensions, the Chrome Web Store, `view-source:`, the PDF viewer). Use a regular web page." |
| `file-access-disabled` | error | a `file://` tab and `isAllowedFileSchemeAccess()` is false | "Enable 'Allow access to file URLs' in the extension details (`chrome://extensions`)." |
| `missing-permission` | warning | no `scripting` in `permissions` | "Add to manifest: `"permissions": ["scripting"]` (needed for programmatic injection and for the `diagnoseTab()` probe)." |
| `content-script-not-matching` | warning | the manifest has `content_scripts`, and none matches the URL (`matches` minus `exclude_matches`) | "Add the URL to `content_scripts[].matches` (and check `exclude_matches`), or inject the library with `chrome.scripting.executeScript`." |
| `min-chrome-version` | warning | `minimum_chrome_version` missing or < 157 | "Add to manifest: `"minimum_chrome_version": "157"` (WebMCP needs Chrome ≥ 157)." |
| `host-permission-not-granted` | error | the host is declared, but `permissions.contains` is false | "The permission is optional and the user has not granted it. Call `chrome.permissions.request` in response to a user gesture." |
| `library-not-loaded` | error | the probe finds no global marker (`Symbol.for('webmcp-consumer.instance')`) in the tab | "The content script is not running in this tab, or it has not called `createWebMCP()`. Tabs opened before installation need a reload or manual injection." |
| `content-script-too-early` | error | the library found no WebMCP in the tab (`api-disabled`, `browser-unsupported`), but the page itself has the native API | "A content script of this extension ran before Chrome read the page's origin-trial token. If any of them touches `document` that early, WebMCP stays hidden from the whole extension until the page reloads. Use `"run_at": "document_idle"` (or `document_end`) for every content script on this page, then reload the tab." |
| `extension-reloaded` | error | Chrome: *"Extension context invalidated"* | "The extension was reloaded. Refresh the tab." |
| `tab-closed` | error | Chrome: *"No tab with id"* | "The tab was closed (or the id is wrong). Stop using this tab id." |
| `tab-discarded` | error | `tab.discarded`: Chrome unloaded the tab (Memory Saver, or a restored session) | "There is no page to run in. Load it with `chrome.tabs.reload(tabId)`, which keeps the tab in the background, and wait for `status: "complete"`. Discarding gives the tab a new id: follow `chrome.tabs.onReplaced`." |
| `tab-frozen` | error | `tab.frozen`: Chrome suspended the background tab (Energy Saver) | "Nothing runs in a frozen tab: `executeScript` stays pending and runs later, when the tab wakes up. Check `tab.frozen` before you inject, and activate the tab with `chrome.tabs.update(tabId, { active: true })`, or reload it if you can lose its state." |
| `page-changed` | error | Chrome: *"No document with id"*: the `documentId` you target was replaced by a navigation | "The page navigated or reloaded, so this `documentId` is gone and nothing ran. Inject the library again and refresh the list." |
| `library-file-missing` | error | `/tabs`: the file to inject is not in the extension (Chrome: *"Could not load file"*) | "Copy the library build into your extension (`webmcp-consumer.iife.js` or `webmcp-consumer.content.js` from `node_modules/webmcp-consumer/dist/`), and give its path from the root of the extension if it is elsewhere." |
| `debugger-busy` | error | `debugTab()`: the tab already has a debugger (Chrome: *"Another debugger is already attached"*) | "A tab takes one `chrome.debugger` session. If it is yours, reuse it or `destroy()` it first. If it belongs to another extension, use an approach without the debugger." |

### `diagnoseTab(tabId)`

Checks run cheapest first. Each adds a `WebMCPIssue`:

1. **Tab URL** (`chrome.tabs.get`, `url` or `pendingUrl`): set only with the `tabs` permission, a host permission
   for the tab, or `activeTab`. No URL → `missing-host-permission` ("Cannot read this tab's URL: the extension has no
   host permission for it."); the URL-based checks below and the probe are skipped. A closed tab → `tab-closed`.
2. **Restricted URL** → `restricted-url`; the remaining URL checks and the probe are skipped.
3. **No running page**: `tab.discarded` → `tab-discarded`, `tab.frozen` → `tab-frozen`. There is no probe: in a
   discarded tab `executeScript` fails with a misleading permission error, and in a frozen one it never settles while the
   tab sleeps (S15, S16).
4. **`file://`**: `chrome.extension.isAllowedFileSchemeAccess()` is false → `file-access-disabled`.
5. **Manifest** (`chrome.runtime.getManifest()`):
   - no `scripting` in `permissions` → warning `missing-permission` (needed for programmatic injection and for the
     probe in step 7);
   - no `host_permissions` / `optional_host_permissions` / `activeTab` matching the URL → `missing-host-permission`
     with the manifest entry for the tab's origin, and no probe. When a content script covers the URL it is a
     **warning**: the content script runs, but `scripting.executeScript` does not (content script hosts make
     `permissions.contains` true, yet `executeScript` fails with "Cannot access contents of url"; seen in e2e on
     157/159/160), so the library cannot be checked;
   - the manifest declares `content_scripts` and none matches the URL → warning `content-script-not-matching`
     (no `content_scripts` at all means the client injects programmatically: no issue);
   - `minimum_chrome_version` missing or < 157 → warning `min-chrome-version`.
6. **Granted permissions**: the host is declared and `chrome.permissions.contains({ origins: ['<origin>/*'] })` is
   false → `host-permission-not-granted`. The origin keeps its port: a granted `http://localhost:4317/*` does not
   contain `http://localhost/*`; paths are ignored. With `activeTab` only, the grant is not visible here; the probe tells.
7. **Probe in the tab** (only when the extension has `scripting`, a host permission or `activeTab`, and nothing
   above is an error):
   `scripting.executeScript({ target: { tabId, frameIds: [0] }, func })` in the ISOLATED world, where content
   scripts run (spike S9). It reads the global marker of the shared instance:
   - no marker → `library-not-loaded`;
   - another marker version → `protocol-mismatch` (from the `/rpc` table);
   - the core `support` is unsupported → its issue (codes from the first table), as is. For `api-disabled` and
     `browser-unsupported`, a second read-only probe in the MAIN world checks whether the page has the native
     `document.modelContext`; if so → `content-script-too-early` instead (S1);
   - `executeScript` rejects → `explainChromeError(err)`.
8. Result: `{ ok, issues, url?, chromeVersion }`. `ok` is `false` when any issue has severity `error`;
   `chromeVersion` is the browser's major version (`0` when unknown).

### `explainChromeError(err)`

Translates `chrome.*` errors and `chrome.runtime.lastError` into a `WebMCPIssue` (`cause` keeps the original).
Message fragments as recorded by spike S8 on Chrome 157, 159 and 160:

| Chrome message (fragment) | Code |
|---|---|
| `Receiving end does not exist` (also for a tab id that does not exist) | `no-receiver` (hint from the `/rpc` table) |
| `Cannot access a chrome:// URL` / `The extensions gallery cannot be scripted` / `Cannot access contents of url "chrome://…"` | `restricted-url` |
| `Cannot access contents of url "<url>". Extension manifest must request permission to access this host.` | `missing-host-permission` (the hint names the entry for `<url>`) |
| `Missing host permission for the tab` | `missing-host-permission` |
| `Frame with ID 0 is showing error page` | `restricted-url` (the hint says that the site did not load) |
| `Cannot access contents of the page` (no URL in the message; also what Chrome says for a discarded tab, S15) | `missing-host-permission` (the hint also points at `tab.discarded`) |
| `Extension context invalidated` | `extension-reloaded` |
| `No tab with id` | `tab-closed` |
| `No document with id` | `page-changed` |
| `Could not load file` | `library-file-missing` |
| `Another debugger is already attached` | `debugger-busy` |
| anything else | `unknown-error` (hint from the core table) |

## Debug mode

`createWebMCP({ debug: true })` logs each issue once to the console (`console.warn` with the hint and link).
Off by default. Issues are always available programmatically: `webmcp.issues`, `webmcp.onIssue(cb)`.
