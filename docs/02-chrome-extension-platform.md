# 02 — Chrome extension platform (MV3): notes for integrators

> **Scope:** the core does not touch `chrome.*` (decision P5). `/extension` only reads it, and `/tabs` (P39) uses it.
> This file is source material for the **integration guide** in the README and for the demo extension: what an
> extension author using the library has to handle. What matters for the library itself: CSP (validation without `eval`),
> serializable data, and idempotency under repeated injection. How to choose between the ways to inject:
> [09-injection-approaches.md](09-injection-approaches.md).

Sources: [scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting),
[activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab),
[tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs),
[sidePanel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel),
[content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts),
[CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy),
[SW lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle),
[messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging).

Legend: ✅ confirmed in docs · 🧪 to verify with a spike · ⚠️ pitfall

## `chrome.scripting.executeScript`
- ✅ Awaits a Promise returned from `func` and returns the settled value.
- ✅ Returns `InjectionResult[]` with `frameId`, `documentId`, `result`; the main frame is always first.
- ✅ `world: 'ISOLATED' | 'MAIN'` (Chrome 95+).
- ⚠️ `func` is serialized — **no closures, no imports**. Library code must be shipped as a built file (`files: [...]`).
- ⚠️ `args` must be JSON-serializable, and **object properties that are `null` disappear** (S21): pass JSON text.
- 🧪 Serialization rules for `result` are undocumented — assume JSON-safe. 200 MB of text passes (2026-12-12). An
  `undefined` in `args` is refused ("Value is unserializable").
- ✅ Repeated injections share the isolated world's globals (S9), until the extension reloads: then it gets a new world (S20).
- ⚠️ Resolves with `result: null`, without a rejection, when the page navigates before `func` is done **and** when `func`
  throws (S17).
- ✅ `documentIds` pins a call to one document. After a navigation: "No document with id … in tab with id …" (S17).
- ⚠️ Discarded tab: "Cannot access contents of the page. Extension manifest must request permission…", whatever the
  permissions (S15). Frozen tab: pending until the tab wakes up, then it runs (S16).

## `chrome.scripting.registerContentScripts` (Chrome 96+)
- ✅ Options: `id, matches, excludeMatches, js, css, runAt, allFrames, world (102+), persistAcrossSessions (default true), matchOriginAsFallback (119+)`.
- ✅ On error or duplicate id nothing is registered (atomic).
- 🧪 Works with `optional_host_permissions` granted at runtime — logically yes, not stated in the docs.
- ⚠️ **An extension update or reload removes them**, while optional host permissions stay (S22). Register again on
  `runtime.onInstalled`.
- ⚠️ A missing file rejects with a message in the browser's language (S22). Check with `fetch(chrome.runtime.getURL(file))`.

## Content script timing and origin trials
- ⚠️ On a page with an origin-trial token in `<meta>`, a content script that touches `document` at `document_start`
  (even `document.readyState`) leaves the ISOLATED world without `document.modelContext` until the page reloads, also for
  scripts that run later. Scripts that only use `window` or `chrome.*` that early do no harm. The MAIN world is not
  affected, and neither is Chrome with the WebMCP flag. Use `document_end` or `document_idle` (S1, 2026-12-12).

## `activeTab`
- ✅ Granted by: action click, context menu item, keyboard shortcut, omnibox.
- ⚠️ **Opening the side panel via `openPanelOnActionClick` does not grant `activeTab`** (S18). Use `action.onClicked` and
  `sidePanel.open()`.
- ✅ The grant stays when the tab goes to the background. It is lost when the tab is discarded (S18).
- ✅ Revoked on navigation to **another origin** or tab close; same-origin navigation keeps it.
- ✅ No access to `chrome://` and other restricted pages.

## Tabs
- ✅ `chrome.tabs.get(tabId)` needs no permission, but `url` is only set with the `tabs` permission, a host permission
  for the tab, or `activeTab`. Code that needs the URL (e.g. `diagnoseTab`) must handle its absence.

- ⚠️ `chrome.tabs.discard` and Memory Saver give the tab a **new id** (`tabs.onReplaced`) on 157–160.
  `chrome.tabs.reload` loads a discarded tab again without activating it (S15), and also wakes a frozen one (S16).
- ✅ `tab.frozen` (Chrome 132+) is `true` for a few milliseconds when a page returns from the back/forward cache.

## `chrome.debugger`
- ✅ Needs only the `debugger` permission: no host permission, no `scripting` (S21). It cannot be an optional permission, and
  Chrome shows a bar while a session is open, and for about 5 s after the last one closed.
- ⚠️ When the tab goes to a protected page (`chrome://`) Chrome detaches with `target_closed`, although the tab is open.
- ✅ One session per tab: "Another debugger is already attached to the tab with id: …" (S21).
- ✅ `Page.createIsolatedWorld`, `Runtime.evaluate` and `Runtime.addBinding` are enough to run the library and `/rpc`.
  ⚠️ Binding calls made in `pagehide` never arrive, so watch `Page.frameNavigated`.
- ⚠️ `sendCommand` drops object properties that are `null`, like `args` above: send JSON text.
- ✅ `Emulation.setFocusEmulationEnabled` gives a hidden page full-speed timers and **unfreezes a frozen tab** without
  activating it.
- ⚠️ The protocol's `WebMCP` domain works on 157–160, but it is experimental and has gaps (S21).

## CSP (blocks Ajv!)
- ✅ Extension pages + service worker: minimum `script-src 'self' 'wasm-unsafe-eval'` — **no `unsafe-eval`, cannot be relaxed**.
- ✅ Content scripts (ISOLATED): `eval` is blocked as well.
- ⚠️ `ajv.compile` (uses `new Function`) **will not work**. Options: an interpreting validator (e.g. `@cfworker/json-schema`),
  Ajv standalone (precompilation — impossible, schemas arrive at runtime), or a sandbox page (no extension APIs, message relay).
  Decision: eval-free validator.

## Service worker
- ✅ Terminated after **30 s** of inactivity; a single event/call > 5 min → killed.
- ✅ Since Chrome 114 an **open port does not keep the SW alive**; only messages reset the timer.
- ✅ When a page enters the **back/forward cache**, Chrome closes its ports. On back or forward the page returns without
  running its content scripts again, so announce it on `pageshow` with `event.persisted` and reconnect (e2e, 2026-12-11).
- ✅ A pending `executeScript` kept the worker alive for all of the 330 s we measured, with nothing else running (S19).
- ⚠️ Globals are lost → any state must be rebuilt (`chrome.storage.session` + re-query tabs).
- ⚠️ Long `executeTool` calls (> 5 min) should not be driven from the SW; call from the side panel straight to the frame.

## Messaging
- ✅ A content script can `chrome.runtime.connect()` / `sendMessage` to the extension.
- ✅ The page (MAIN world) has no `chrome.runtime` without `externally_connectable` → MAIN↔ISOLATED bridge via `postMessage`/`CustomEvent`.
- ✅ Target a specific frame: `chrome.tabs.sendMessage(tabId, msg, { frameId })`.

## Automated testing
- ⚠️ Branded Chrome ignores `--load-extension` since Chrome 137. Tests that load an unpacked extension need
  Chrome for Testing or Chromium (Playwright: `launchPersistentContext` with `--load-extension`).
- ✅ Chrome for Testing ships stable, beta, dev and canary builds for Linux, macOS and Windows.
