---
'webmcp-consumer': minor
---

`diagnoseTab()` reports `content-script-too-early` when the page has WebMCP through an origin trial, but a content
script that ran at `document_start` hid it from the extension. Over `/rpc`, a result too large for the channel now fails
at once with `result-not-sent` instead of a late `channel-timeout`. Option types accept an explicit `undefined`, so
optional values can be passed through under `exactOptionalPropertyTypes`.
