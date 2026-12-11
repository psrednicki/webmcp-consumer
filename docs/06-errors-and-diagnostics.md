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
| `api-disabled` | no `document.modelContext` on Chromium ≥ 157 | "Enable `chrome://flags/#enable-webmcp-testing` (command line: `--enable-features=WebMCP`), or the page needs an origin-trial token." (details after spikes S0 and S7) |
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
| `invalid-input` | `TypeError` from `executeTool` (the input is not a JSON object or array, P34), or `/validate` | no | the validation message, or "Pass a plain JSON object or array as input." |
| `tool-failed` | `OperationError`; on Chrome 157 `UnknownError` (P33) | no | "The page's tool threw or returned a non-serializable result." |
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
| `protocol-mismatch` | a message with another protocol version (`v`) arrived | no | "Different library versions in the content script and the panel. Rebuild the extension." |

## Catalog — `/extension` (`diagnoseTab(tabId)`)

Checks run cheapest first. Each adds a `WebMCPIssue`:

1. **Tab URL** (`chrome.tabs.get`): `url` is set only with the `tabs` permission, a host permission for the tab, or
   `activeTab`. No URL → `missing-host-permission` ("Cannot read this tab's URL: the extension has no host permission
   for it. Add a matching `host_permissions` entry or use `activeTab`."); the URL-based checks below are skipped.
2. **Restricted URL**: `chrome://`, `edge://`, Chrome Web Store, `view-source:`, PDF viewer → `restricted-url`: "Extensions cannot access this page."
3. **`file://`**: `chrome.extension.isAllowedFileSchemeAccess()` is false → `file-access-disabled`: "Enable 'Allow access to file URLs' in the extension details."
4. **Manifest** (`chrome.runtime.getManifest()`):
   - no `scripting` in `permissions` → warning `missing-permission` with a manifest snippet (needed for programmatic
     injection and for the probe in step 6);
   - no `host_permissions` / `optional_host_permissions` / `activeTab` matching the URL → `missing-host-permission`;
   - `content_scripts` do not match the URL (`matches`/`exclude_matches` patterns) → `content-script-not-matching`;
   - `minimum_chrome_version` < 157 → warning `min-chrome-version`.
5. **Granted permissions**: `chrome.permissions.contains({ origins: [origin + '/*'] })` is false → `host-permission-not-granted`
   ("The permission is optional and the user has not granted it. Call `chrome.permissions.request` in response to a user gesture.").
6. **Probe in the tab** (needs `scripting` and the permissions from 4–5): `scripting.executeScript({ func })` that checks:
   - whether the library is loaded (global marker) → `library-not-loaded`
     ("The content script is not running in this tab. Tabs opened before installation need a reload or manual injection.");
   - the core `support` result (codes from the first table);
   - the library version → `protocol-mismatch`.
7. Result: `{ ok: boolean, issues: WebMCPIssue[], url?: string, chromeVersion }`.

## `explainChromeError(err)`

Translates common `chrome.runtime.lastError` messages into a `WebMCPIssue` (exact wording to be confirmed by spike S8):

| Chrome message (fragment) | Code |
|---|---|
| `Receiving end does not exist` | `no-receiver` |
| `Cannot access contents of url` / `must request permission to access` | `missing-host-permission` |
| `Cannot access a chrome:// URL` / `The extensions gallery cannot be scripted` | `restricted-url` |
| `Missing host permission for the tab` | `missing-host-permission` |
| `Extension context invalidated` | `extension-reloaded` ("The extension was reloaded. Refresh the tab.") |
| `No tab with id` | `tab-closed` |

## Debug mode

`createWebMCP({ debug: true })` logs each issue once to the console (`console.warn` with the hint and link).
Off by default. Issues are always available programmatically: `webmcp.issues`, `webmcp.onIssue(cb)`.
