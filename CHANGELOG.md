# webmcp-consumer

## 0.5.0

### Minor Changes

- 329a0d1: Add `checkInput()` to `/validate`. Unlike `validateInput()`, it tells input that matches from input that could not be
  checked, because the tool has no `inputSchema` or the page's schema is broken. `validateInput()` is unchanged.
- e76e18d: Support the WebMCP changes of Chrome 162, which drops the annotations of tools registered with `document.modelContext`.
  Such tools now have `annotationsUnknown: true`, and `needsConfirmation()` always asks about them, even when your `allow`
  accepts the tool. Check the new field if you read `consequentialHint` yourself. The library also reads the new annotations
  of tools registered with `window.toolManager`, and reports their failures as `tool-failed`.
- f74a004: Support the new WebMCP API of Chrome 162 (`window.toolManager`, `ToolSource`). The library uses it when a page has no
  `document.modelContext`; your code stays the same. With the new API alone, Chrome lists no form tools and no tools in
  iframes inside shadow roots, and `onActivity` never fires, so it is now deprecated. `NativeTool` has an optional
  `execute()`. Tools registered without `naturalLanguageProperties` are not listed.

### Patch Changes

- e95bed5: `truncate()` no longer hides that a tool failed. When it cuts a result with `isError: true`, the text now starts with
  `The tool reported an error.` Results that fit are unchanged.
- c819b01: Document how to pass only the text of an MCP-style result to a model, and when that loses data.
- 2f9a94e: Document how to prefix tool names, e.g. to offer the tools of several tabs in one model request.

## 0.4.0

### Minor Changes

- 8436421: Importing the library no longer changes the global type of `document.modelContext`. `getNativeTool()` returns the new
  type `NativeTool`, which is interchangeable with `WebMCP.Tool`, and `webmcp-types` is no longer a dependency. If your
  code relied on the global type, install `webmcp-types` and add it to `types` in your `tsconfig.json`. The subpaths now
  also compile without the DOM types, e.g. in a service worker.

## 0.3.1

### Patch Changes

- a74315c: Report `browser-unsupported` on Chrome and Chromium older than 157 even when `document.modelContext` exists. Such
  versions were reported as supported, and every `execute()` failed with a misleading `tool-failed`.
- 8133913: Cap `timeoutMs`, `debounceMs` and `channelTimeoutMs` at the longest delay a timer holds (2^31 - 1 ms). Larger values,
  and `channelTimeoutMs: Infinity`, fired at once and reported a `timeout`, `no-receiver` or `channel-timeout` for calls
  that could still run.
- df7ed29: Document that `success` means the call completed, and that a tool can still report its own failure in `data`, e.g. with
  `isError: true`. The model loop in the README now passes failures on as `is_error`.

## 0.3.0

### Minor Changes

- 9a9348e: Scope opaque tool IDs to each page-side consumer. Refresh saved IDs, upgrade both RPC peers and reload existing
  pages. Reconnecting to the same consumer preserves IDs.
  
  Observe readiness, late recovery and shutdown with `onStateChange()`. Closed remotes clear their tool lists.
  Execution errors now include `execution` (`not-started` or `unknown`). Result timeouts after dispatch no longer
  suggest retry. Update typed mocks to include the new method and error field.
  
  Report hidden tab URLs as `tab-url-unavailable` and clarify navigation, validation limits and retry guidance.

## 0.2.0

### Minor Changes

- 707a2e5: Add `/validate`: `validateInput(tool, input)` checks input against the tool's `inputSchema` before a call, which the
  browser does not do. It returns an `invalid-input` issue whose message lists every problem with its path, ready to send
  back to a model, or `null`. It needs the optional peer dependency `@cfworker/json-schema`, which works under the MV3
  content security policy.

### Patch Changes

- 072c0b6: The README shows how to inject the content script on demand and use it over `/rpc`, and how to keep a repeated injection
  from running a tool twice.

## 0.1.0

### Minor Changes

- b4b7691: Add the core `createWebMCP()`: support detection with actionable issues, the tool list with frame-scoped ids and
  change tracking, and `execute()` with timeout, cancellation, navigation handling and normalized results. The IIFE
  build exposes it as the `WebMCPConsumer` global.
- 36547c6: `diagnoseTab()` reports `content-script-too-early` when the page has WebMCP through an origin trial, but a content
  script that ran at `document_start` hid it from the extension. Over `/rpc`, a result too large for the channel now fails
  at once with `result-not-sent` instead of a late `channel-timeout`. Option types accept an explicit `undefined`, so
  optional values can be passed through under `exactOptionalPropertyTypes`.
- 31af5f3: Add `/extension`: `diagnoseTab(tabId)` checks, read-only, why the library may not work in a tab (tab URL,
  restricted pages, `file://` access, manifest, granted host permissions, and a probe for the library and its
  `support`) and returns a plain `DiagnoseReport`. `explainChromeError(err)` turns `chrome.*` errors such as
  "Receiving end does not exist" or "Extension context invalidated" into issues with hints. New issue codes:
  `missing-host-permission`, `restricted-url`, `file-access-disabled`, `missing-permission`,
  `content-script-not-matching`, `min-chrome-version`, `host-permission-not-granted`, `library-not-loaded`,
  `extension-reloaded` and `tab-closed`.
- dfcaec8: Add `/rpc`: `exposeWebMCP(webmcp, channel)` serves the consumer over any client-supplied channel (e.g. a
  `chrome.runtime.Port`), and `createRemoteWebMCP(channel)` gives the same API on the other side, without
  `getNativeTool`. Versioned plain-JSON protocol, with the issues `no-receiver`, `channel-timeout`, `channel-closed`
  and `protocol-mismatch`. The IIFE build now also exposes `exposeWebMCP`.
- 38cf455: Add `/utils`, pure helpers for a model loop. `toToolDefinitions(tools, format)` turns the tool list into definitions
  for `'anthropic'`, `'openai'` (Responses API), `'mcp'` or neutral `'json-schema'`, with allowed and unique names, and
  returns `idByName` to run a call by tool id. `needsConfirmation(tool, policy?)` says when to ask the user,
  `truncate(result, maxChars)` gives the result as text of a limited length, and `spotlight(result, { mode })` marks it
  as untrusted data.

### Patch Changes

- c6f0f1e: `execute()` reports `invalid-input` instead of `unknown-error` when a form tool refuses a value, e.g. `14:30:00Z` for a
  time field (Chrome 159 and newer; Chrome 157 still reports `tool-failed`). The `invalid-input` hint now points to the
  tool's `inputSchema`.
- fa4ee96: Add the package README: quick start, integration recipes, issue codes and FAQ.
- bcb1267: The `tool-failed` hint now says what to check: the input against `inputSchema`, and the page's console, where Chrome
  logs the tool's own error. The README explains how to reconnect after a reload or the back/forward cache.
