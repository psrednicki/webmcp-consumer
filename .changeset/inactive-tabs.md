---
'webmcp-consumer': minor
---

`diagnoseTab()` understands inactive tabs: it reports `tab-discarded` for a tab Chrome unloaded (before: a misleading
`missing-host-permission`) and `tab-frozen` for one it froze (before: the promise stayed pending). `explainChromeError()`
reports `page-changed` when the `documentId` you target is gone.
