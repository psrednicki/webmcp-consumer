---
"webmcp-consumer": patch
---

`truncate()` no longer hides that a tool failed. When it cuts a result with `isError: true`, the text now starts with
`The tool reported an error.` Results that fit are unchanged.
