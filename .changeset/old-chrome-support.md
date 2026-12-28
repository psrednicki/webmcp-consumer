---
"webmcp-consumer": patch
---

Report `browser-unsupported` on Chrome and Chromium older than 157 even when `document.modelContext` exists. Such
versions were reported as supported, and every `execute()` failed with a misleading `tool-failed`.
