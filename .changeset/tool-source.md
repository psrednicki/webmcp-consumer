---
"webmcp-consumer": minor
---

Support the new WebMCP API of Chrome 162 (`window.toolManager`, `ToolSource`). The library uses it when a page has no
`document.modelContext`; your code stays the same. With the new API alone, Chrome lists no form tools and no tools in
iframes inside shadow roots, and `onActivity` never fires, so it is now deprecated. `NativeTool` has an optional
`execute()`. Tools registered without `naturalLanguageProperties` are not listed.
