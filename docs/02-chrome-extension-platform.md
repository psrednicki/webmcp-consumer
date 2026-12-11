# 02 — Chrome extension platform (MV3): notes for integrators

> **Scope:** the library does not touch `chrome.*` (decision P5), except read-only diagnostics in `/extension`.
> This file is source material for the **integration guide** in the README and for the demo extension: what an
> extension author using the library has to handle. What matters for the library itself: CSP (validation without `eval`),
> serializable data, and idempotency under repeated injection.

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
- ⚠️ `args` must be JSON-serializable.
- 🧪 Serialization rules for `result` are undocumented — assume JSON-safe.
- 🧪 Whether repeated injections share isolated-world globals is undocumented (spike S9; the runtime is idempotent anyway).

## `chrome.scripting.registerContentScripts` (Chrome 96+)
- ✅ Options: `id, matches, excludeMatches, js, css, runAt, allFrames, world (102+), persistAcrossSessions (default true), matchOriginAsFallback (119+)`.
- ✅ On error or duplicate id nothing is registered (atomic).
- 🧪 Works with `optional_host_permissions` granted at runtime — logically yes, not stated in the docs.

## Content script timing and origin trials
- ⚠️ On a page with an origin-trial token in `<meta>`, a content script that touches `document` at `document_start`
  (even `document.readyState`) leaves the ISOLATED world without `document.modelContext` until the page reloads, also for
  scripts that run later. Scripts that only use `window` or `chrome.*` that early do no harm. The MAIN world is not
  affected, and neither is Chrome with the WebMCP flag. Use `document_end` or `document_idle` (S1, 2026-12-12).

## `activeTab`
- ✅ Granted by: action click, context menu item, keyboard shortcut, omnibox.
- 🧪 **Opening the side panel via `openPanelOnActionClick` — the docs do not say whether it grants activeTab.**
- ✅ Revoked on navigation to **another origin** or tab close; same-origin navigation keeps it.
- ✅ No access to `chrome://` and other restricted pages.

## Tabs
- ✅ `chrome.tabs.get(tabId)` needs no permission, but `url` is only set with the `tabs` permission, a host permission
  for the tab, or `activeTab`. Code that needs the URL (e.g. `diagnoseTab`) must handle its absence.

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
