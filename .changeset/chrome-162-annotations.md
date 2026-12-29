---
"webmcp-consumer": minor
---

Support the WebMCP changes of Chrome 162, which drops the annotations of tools registered with `document.modelContext`.
Such tools now have `annotationsUnknown: true`, and `needsConfirmation()` always asks about them, even when your `allow`
accepts the tool. Check the new field if you read `consequentialHint` yourself. The library also reads the new annotations
of tools registered with `window.toolManager`, and reports their failures as `tool-failed`.
