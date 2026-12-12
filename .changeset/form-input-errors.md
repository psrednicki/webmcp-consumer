---
'webmcp-consumer': patch
---

`execute()` reports `invalid-input` instead of `unknown-error` when a form tool refuses a value, e.g. `14:30:00Z` for a
time field (Chrome 159 and newer; Chrome 157 still reports `tool-failed`). The `invalid-input` hint now points to the
tool's `inputSchema`.
